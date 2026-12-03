import test from "node:test";
import assert from "node:assert/strict";
import { manualRequest, runManualRequest } from "./direct-debit-manual.mjs";

const delegation = {
  agreementVersion: 1,
  accepted: true,
  acceptedAt: "2020-01-01T00:00:00Z",
  expiresAt: "2099-01-01T00:00:00Z",
  accountHolderAuthorized: true,
  scope: "confirmed-authorized-switches",
  allowedProviders: [],
  allowEmail: true,
  bankDetailsFile: "data/bank-details.json",
};

const config = {
  providerId: "local-energy",
  customerAccount: "DEMO123",
  from: "demo@example.invalid",
  smtpAccount: "demo",
  signoff: "Demo",
};

const args = {
  preflight: async () => {},
  policy: { allowDirectDebit: true },
  delegation,
  config,
  loadBankDetails: async () => ({
    accountHolder: "Example",
    accountNumber: "00-0000-0000000-00",
  }),
};

test("manual dry run does not deliver or reserve; unknown providers and bad headers rejected", async () => {
  const result = await runManualRequest({
    ...args,
    journal: {
      reserve: () => {
        throw Error("unexpected reserve");
      },
    },
    deliver: () => {
      throw Error("unexpected delivery");
    },
  });
  assert.equal(result.state, "dry-run");
  assert.throws(() =>
    manualRequest({ ...args, config: { ...config, providerId: "unknown" } }),
  );
  assert.throws(() =>
    manualRequest({
      ...args,
      config: {
        ...config,
        from: "a@example.invalid\r\nBcc: x@example.invalid",
      },
    }),
  );
  assert.throws(() =>
    manualRequest({
      ...args,
      delegation: { ...delegation, allowEmail: false },
    }),
  );
});

test("send reserves once before delivery and never asserts active mandate", async () => {
  let count = 0,
    reserved = false,
    state;
  const journal = {
    reserve: async () => {
      if (reserved) {
        throw Error("Already attempted");
      }
      reserved = true;
    },
    record: async (_id, value) => {
      state = value;
    },
  };
  const deliver = async (req, message) => {
    assert.equal(reserved, true);
    assert.equal(req.contact.email, "hello@local.energy");
    assert.match(message, /00-0000-0000000-00/);
    count++;
  };
  const result = await runManualRequest({
    ...args,
    journal,
    deliver,
    send: true,
  });
  assert.equal(result.state, "authority-email-sent-unconfirmed");
  assert.equal(state, result.state);
  await assert.rejects(
    runManualRequest({ ...args, journal, deliver, send: true }),
    /Already attempted/,
  );
  assert.equal(count, 1);
});

test("transport failure stays uncertain", async () => {
  let state;
  await assert.rejects(
    runManualRequest({
      ...args,
      send: true,
      journal: {
        reserve: async () => {},
        record: async (_id, value) => {
          state = value;
        },
      },
      deliver: async () => {
        throw Error("failed");
      },
    }),
    /uncertain/,
  );
  assert.equal(state, "authority-uncertain");
});

test("failed offline preflight never loads bank data or reserves an attempt", async () => {
  await assert.rejects(
    runManualRequest({
      ...args,
      send: true,
      preflight: async () => {
        throw Error("SMTP configuration failed");
      },
      loadBankDetails: async () => {
        throw Error("unexpected bank read");
      },
      journal: {
        reserve: async () => {
          throw Error("unexpected reservation");
        },
      },
    }),
    /SMTP configuration failed/,
  );
});
