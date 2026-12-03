import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizeStayingPower } from "./powershop-discounts.mjs";

const pack = (overrides = {}) => ({
  displayName: "Staying Power",
  voucherValue: 10000,
  charge: {
    grossAmountDetails: {
      amountAsISO20022: { currency: "NZD", amount: "80.00" },
    },
  },
  redemptions: [{ isReversed: false, credit: { grossAmount: 10000 } }],
  ...overrides,
});

test("discount applies to redeemed pack value, not entire bill", () => {
  assert.deepEqual(
    summarizeStayingPower([
      pack(),
      pack({ displayName: "Standard Power" }),
      pack({ redemptions: [] }),
      pack({ refundedAt: "2026-01-01" }),
      pack({
        redemptions: [{ isReversed: true, credit: { grossAmount: 10000 } }],
      }),
      pack({
        redemptions: [{ isReversed: false, credit: { grossAmount: 5000 } }],
      }),
    ]),
    {
      purchased: 5,
      redeemed: 1,
      pending: 2,
      excluded: 2,
      paidNZD: 80,
      faceValueNZD: 100,
      realizedDiscountNZD: 20,
    },
  );
});

test("rejects inconsistent currency, amount and credit", () => {
  assert.throws(() => summarizeStayingPower([pack({ voucherValue: 100.1 })]));
  assert.throws(() =>
    summarizeStayingPower([
      pack({
        redemptions: [{ isReversed: false, credit: { grossAmount: "10000" } }],
      }),
    ]),
  );
  assert.throws(() =>
    summarizeStayingPower([
      pack({
        charge: {
          grossAmountDetails: {
            amountAsISO20022: { currency: "USD", amount: 80 },
          },
        },
      }),
    ]),
  );
});
