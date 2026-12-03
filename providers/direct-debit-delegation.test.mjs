import test from "node:test";
import assert from "node:assert/strict";
import {
  authorizeDelegatedDirectDebit,
  validateDelegation,
  readPrivateJSON,
} from "./direct-debit-delegation.mjs";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const now = new Date("2026-12-03T00:00:00Z");

const delegation = {
  agreementVersion: 1,
  accepted: true,
  acceptedAt: "2026-12-01T00:00:00Z",
  expiresAt: "2027-12-01T00:00:00Z",
  accountHolderAuthorized: true,
  scope: "confirmed-authorized-switches",
  allowedProviders: [],
  allowEmail: false,
  bankDetailsFile: "data/bank-details.json",
};

const args = {
  policy: { allowDirectDebit: true },
  delegation,
  now,
  application: {
    providerId: "demo",
    authorization: {
      providerId: "demo",
      switchApproved: true,
      termsAccepted: true,
      applicationId: "a",
    },
  },
  submission: { providerId: "demo", state: "application-received" },
  confirmation: { state: "supply-switched", accountNumber: "TEST" },
  adapter: {
    id: "demo",
    status: "verified",
    channel: "secure-form",
    debitScope: "actual-invoice-due-date",
    termsURL: "https://example.invalid/terms",
  },
};

test("standing delegation is limited to confirmed switches and invoice-only approved methods", () => {
  const a = authorizeDelegatedDirectDebit(args);
  assert.equal(a.state, "authorized");
  assert.equal(
    a.authorization.authorityId,
    authorizeDelegatedDirectDebit(args).authorization.authorityId,
  );
  assert.throws(
    () => authorizeDelegatedDirectDebit({ ...args, policy: {} }),
    /disabled/,
  );
  assert.throws(
    () =>
      authorizeDelegatedDirectDebit({
        ...args,
        confirmation: { state: "application-received" },
      }),
    /Confirmed/,
  );
  assert.throws(
    () =>
      authorizeDelegatedDirectDebit({
        ...args,
        delegation: { ...delegation, allowedProviders: ["other"] },
      }),
    /outside/,
  );
  assert.equal(
    authorizeDelegatedDirectDebit({
      ...args,
      adapter: { ...args.adapter, channel: "approved-email" },
    }).state,
    "email-consent-required",
  );
  assert.equal(
    authorizeDelegatedDirectDebit({
      ...args,
      adapter: { ...args.adapter, debitScope: "any-amount" },
    }).state,
    "manual-secure-setup-required",
  );
  assert.equal(
    authorizeDelegatedDirectDebit({
      ...args,
      adapter: { ...args.adapter, channel: "approved-email" },
      delegation: { ...delegation, allowEmail: true },
    }).state,
    "authorized",
  );
});

test("disabled, expired, unsigned and invalid scopes fail closed", () => {
  for (const patch of [
    { accepted: false },
    { accountHolderAuthorized: false },
    { agreementVersion: 0 },
    { expiresAt: "2026-12-02T00:00:00Z" },
    { allowEmail: "true" },
    { allowedProviders: ["*"] },
  ]) {
    assert.throws(() => validateDelegation({ ...delegation, ...patch }, now));
  }
});

test("private configuration rejects public files and path traversal", async () => {
  const root = await mkdtemp(join(tmpdir(), "powerslop-delegation-"));
  try {
    await mkdir(join(root, "data"), { mode: 0o700 });
    await writeFile(join(root, "data", "test.json"), "{}", { mode: 0o644 });
    await assert.rejects(
      readPrivateJSON(root, "data/test.json"),
      /permissions/,
    );
    await assert.rejects(readPrivateJSON(root, "outside.json"), /inside data/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
