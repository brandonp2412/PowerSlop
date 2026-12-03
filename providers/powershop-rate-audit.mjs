// Compare historical gross invoice charge components with the matching agreement.
// This check neither forecasts prices nor reconstructs seasonal tariffs.
const rate = (s) => {
  if (typeof s !== "string" || !/^\$\d+(?:\.\d+)?$/.test(s)) {
    throw Error("Invalid agreement rate");
  }
  return Number(s.slice(1));
};

const day = (s) => {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw Error("Invalid charge date");
  }
  const x = Date.parse(s + "T00:00:00Z");
  if (!Number.isFinite(x) || new Date(x).toISOString().slice(0, 10) !== s) {
    throw Error("Invalid charge date");
  }
  return x;
};

export function auditAgreementRates(meterPoints, bills) {
  // A multi-meter agreement cannot be assigned to a charge without a meter key.
  if (!Array.isArray(meterPoints) || meterPoints.length !== 1) {
    return {
      matchedSegments: 0,
      unmatchedSegments: 0,
      reason: "Expected one matched meter point",
    };
  }
  const agreements = meterPoints[0].agreements ?? [];
  const result = {
    matchedSegments: 0,
    unmatchedSegments: 0,
    dailyMatches: 0,
    usageMatches: 0,
    minObservedUsageRate: null,
    maxObservedUsageRate: null,
  };

  for (const b of bills) {
    for (const { node } of b.transactions?.edges ?? []) {
      const c = node?.consumption;
      if (!c) {
        continue;
      }
      const start = day(c.startDate),
        end = day(c.endDate);
      if (end < start) {
        throw Error("Reversed charge period");
      }
      const a = agreements.filter(
        (x) =>
          day(x.validFrom) <= start &&
          (x.validTo == null || day(x.validTo) > end),
      );
      if (a.length !== 1) {
        result.unmatchedSegments++;
        continue;
      }
      const fixed = a[0].rates.filter(
        (r) =>
          r.bandCategory === "STANDING_CHARGE" &&
          r.unitType === "Days on supply",
      );
      const variable = a[0].rates.filter(
        (r) =>
          r.bandCategory === "CONSUMPTION_CHARGE" &&
          r.unitType === "Kilowatt-hours consumed",
      );
      if (
        fixed.length !== 1 ||
        !variable.length ||
        a[0].rates.length !== fixed.length + variable.length
      ) {
        result.unmatchedSegments++;
        continue;
      }
      const usageRates = new Set(
        variable.map((r) => rate(r.formattedRateIncludingTax)),
      );
      if (usageRates.size !== 1) {
        result.unmatchedSegments++;
        continue;
      }
      const kwh = Number(c.quantity),
        daily = rate(fixed[0].formattedRateIncludingTax),
        usage = [...usageRates][0],
        days = (end - start) / 86400000 + 1;
      const gross = node.amounts?.grossDetails?.amountAsISO20022;
      if (
        c.unit?.toLowerCase() !== "kwh" ||
        !Number.isFinite(kwh) ||
        kwh <= 0 ||
        !Number.isSafeInteger(c.supplyCharge) ||
        c.supplyCharge < 0 ||
        !Number.isSafeInteger(c.usageCost) ||
        c.usageCost < 0 ||
        gross?.currency !== "NZD"
      ) {
        result.unmatchedSegments++;
        continue;
      }
      result.matchedSegments++;
      if (Math.abs(Math.round(daily * days * 100) - c.supplyCharge) <= 1) {
        result.dailyMatches++;
      }
      if (Math.abs(Math.round(usage * kwh * 100) - c.usageCost) <= 1) {
        result.usageMatches++;
      }
      const effective = c.usageCost / 100 / kwh;
      result.minObservedUsageRate = Math.min(
        result.minObservedUsageRate ?? effective,
        effective,
      );
      result.maxObservedUsageRate = Math.max(
        result.maxObservedUsageRate ?? effective,
        effective,
      );
    }
  }

  return result;
}
