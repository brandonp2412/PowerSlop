import { test } from "node:test";
import assert from "node:assert/strict";
import { auditAgreementRates } from "./powershop-rate-audit.mjs";

const agreements = [
  {
    agreements: [
      {
        validFrom: "2026-04-01",
        validTo: null,
        rates: [
          {
            bandCategory: "STANDING_CHARGE",
            unitType: "Days on supply",
            formattedRateIncludingTax: "$3.1303",
          },
          {
            bandCategory: "CONSUMPTION_CHARGE",
            unitType: "Kilowatt-hours consumed",
            formattedRateIncludingTax: "$0.2325",
          },
        ],
      },
    ],
  },
];

const charge = (c = {}) => ({
  node: {
    consumption: {
      startDate: "2026-04-01",
      endDate: "2026-04-10",
      unit: "kWh",
      quantity: "100",
      supplyCharge: 3130,
      usageCost: 3100,
      ...c,
    },
    amounts: { grossDetails: { amountAsISO20022: { currency: "NZD" } } },
  },
});

const bills = (...edges) => [{ transactions: { edges } }];

test("bill daily rate matches but variable seasonal rate cannot be assumed", () => {
  const a = auditAgreementRates(
    agreements,
    bills(charge(), charge({ usageCost: 2325 })),
  );
  assert.equal(a.dailyMatches, 2);
  assert.equal(a.usageMatches, 1);
  assert.equal(a.minObservedUsageRate, 0.2325);
  assert.equal(a.maxObservedUsageRate, 0.31);
});

test("mismatched dates and multiple meters are withheld", () => {
  assert.equal(
    auditAgreementRates(agreements, bills(charge({ startDate: "2026-03-30" })))
      .unmatchedSegments,
    1,
  );
  assert.equal(
    auditAgreementRates([...agreements, ...agreements], bills(charge()))
      .matchedSegments,
    0,
  );
});
