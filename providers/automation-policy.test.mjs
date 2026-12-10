import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultPolicy,
  parsePolicy,
  requireCapability,
} from "./automation-policy.mjs";
import { setupDirectDebit } from "./direct-debit.mjs";

test("missing policy is recommendation email only", () => {
  assert.equal(defaultPolicy.notificationChannel, "email");
  for (const key of [
    "allowSwitch",
    "allowQuoteRequests",
    "allowCreditCheck",
    "allowDirectDebit",
    "allowPurchases",
  ]) {
    assert.throws(() => requireCapability(defaultPolicy, key));
  }
  assert.throws(() => parsePolicy({ allowSwitch: "true" }));
  assert.throws(() => parsePolicy({ unknown: true }));
  assert.equal(parsePolicy({ allowSwitch: true }).allowDirectDebit, false);
});

test("direct debit requires independent authorization and never reads bank data without verified adapter", async () => {
  let reads = 0;
  const args = {
    providerId: "local-energy",
    accountNumber: "DEMO",
    loadBankDetails: async () => {
      reads++;
      throw Error("must not read");
    },
    authorization: {
      providerId: "local-energy",
      customerAccount: "DEMO",
      authorityId: "demo",
      directDebitApproved: true,
      authorityTermsURL: "https://www.local.energy/terms-conditions",
    },
  };
  await assert.rejects(
    setupDirectDebit({ ...args, policy: defaultPolicy }),
    /disabled/,
  );
  await assert.rejects(
    setupDirectDebit({
      ...args,
      policy: { allowDirectDebit: true },
      authorization: {},
    }),
    /authority required/,
  );
  assert.equal(
    (await setupDirectDebit({ ...args, policy: { allowDirectDebit: true } }))
      .state,
    "manual-secure-setup-required",
  );
  assert.equal(reads, 0);
});
