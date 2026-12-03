// Historical realised discounts only. Pack face value is in cents; charges in NZD.
export function summarizeStayingPower(vouchers) {
  let purchased = 0,
    redeemed = 0,
    pending = 0,
    excluded = 0,
    paidCents = 0,
    faceCents = 0;

  for (const v of vouchers) {
    if (v.displayName?.trim().toLowerCase() !== "staying power") {
      continue;
    }
    purchased++;
    if (v.refundedAt) {
      excluded++;
      continue;
    }
    const charge = v.charge?.grossAmountDetails?.amountAsISO20022;
    const paid = Number(charge?.amount) * 100,
      face = v.voucherValue;
    if (
      charge?.currency !== "NZD" ||
      charge.amount == null ||
      !Number.isFinite(paid) ||
      Math.abs(paid - Math.round(paid)) > 1e-6 ||
      !Number.isSafeInteger(face) ||
      paid < 0 ||
      face <= 0 ||
      Math.round(paid) > face
    ) {
      throw Error("Invalid Staying Power value or charge");
    }
    const claims = (v.redemptions ?? []).filter((r) => r.isReversed === false);
    if (!claims.length) {
      pending++;
      continue;
    }
    if (
      claims.some(
        (r) =>
          !Number.isSafeInteger(r.credit?.grossAmount) ||
          r.credit.grossAmount < 0,
      )
    ) {
      throw Error("Invalid Staying Power redemption");
    }
    if (claims.reduce((n, r) => n + r.credit.grossAmount, 0) !== face) {
      excluded++;
      continue;
    }
    redeemed++;
    paidCents += Math.round(paid);
    faceCents += face;
  }

  return {
    purchased,
    redeemed,
    pending,
    excluded,
    paidNZD: paidCents / 100,
    faceValueNZD: faceCents / 100,
    realizedDiscountNZD: (faceCents - paidCents) / 100,
  };
}
