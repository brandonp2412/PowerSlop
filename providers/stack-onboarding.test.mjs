import test from "node:test";
import assert from "node:assert/strict";
import { onboardingAdapter, onboardingProviders } from "./onboarding.mjs";
import {
  stackOnboarding,
  validateStackApplication,
} from "./stack-onboarding.mjs";

const sample = {
  firstName: "Example",
  lastName: "Customer",
  email: "customer@example.invalid",
  mobile: "0210000000",
  icp: "0000000000UN000",
  streetNumber: "1",
  street: "Example Street",
  suburb: "Example",
  currentRetailer: "Local Energy",
  householdSize: 2,
  hotWater: "Electric cylinder",
  heating: "Heat pump",
};

test("Stack is registered and validates strictly", () => {
  assert.ok(onboardingProviders().includes("stack-energy"));
  assert.equal(onboardingAdapter("stack-energy"), stackOnboarding);
  assert.doesNotThrow(() => validateStackApplication(sample));
  for (const patch of [
    { icp: "" },
    { email: "none" },
    { mobile: "09 000 000" },
    { householdSize: 9 },
    { hotWater: "Coal" },
    { currentRetailer: "" },
  ]) {
    assert.throws(() => validateStackApplication({ ...sample, ...patch }));
  }
});

test("only lookups are allowed while preparing, and receipts stay modest", () => {
  const allowed = (path) => stackOnboarding.lookups.test(path);
  assert.ok(allowed("/rest/v1/rpc/search_addresses"));
  assert.ok(allowed("/api/quote/registry"));
  for (const path of [
    "/rest/v1/rpc/submit_quote_request",
    "/rest/v1/rpc/submit_direct_application",
    "/api/quote/invoice-upload",
  ]) {
    assert.ok(!allowed(path));
  }
  assert.equal(
    stackOnboarding.receipt({ ok: () => true }).state,
    "quote-requested",
  );
  assert.equal(
    stackOnboarding.receipt({ ok: () => false }).state,
    "unconfirmed",
  );
});
