import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PowershopProvider,
  operations,
  selectProperty,
  normalizeMeasurements,
  paginate,
} from "./powershop.mjs";

const prop = { accountNumber: "test-account", propertyId: "test-property" };

const node = (
  start,
  end,
  value = "0.360000000000000000",
  quality = "ACTUAL",
) => ({
  startAt: start,
  endAt: end,
  value,
  unit: "kwh",
  metaData: { utilityFilters: { readingQuality: quality } },
});

const a = node("2026-11-20T00:00:00+13:00", "2026-11-20T00:30:00+13:00");

const b = node("2026-11-20T00:30:00+13:00", "2026-11-20T01:00:00+13:00", "0.4");

const connection = (nodes, hasNextPage = false, endCursor = null) => ({
  edges: nodes.map((node) => ({ node })),
  pageInfo: { hasNextPage, endCursor },
});

test("fixed read-only catalogue", () => {
  for (const x of Object.values(operations)) {
    assert.match(x.query, /^query /);
    assert.doesNotMatch(x.query, /\bmutation\b/i);
  }
});

test("unique ICP identity", () => {
  const d = {
    viewer: {
      accounts: [
        {
          number: "test-account",
          properties: [
            {
              id: "test-property",
              meterPoints: [{ marketIdentifier: "test-icp" }],
            },
          ],
        },
      ],
    },
  };
  assert.deepEqual(selectProperty(d, "test-icp"), prop);
  assert.throws(() => selectProperty(d, "other"));
  d.viewer.accounts.push(d.viewer.accounts[0]);
  assert.throws(() => selectProperty(d, "test-icp"));
});

test("decimal strings, real offsets and ordering", () => {
  assert.deepEqual(normalizeMeasurements([b, a, a], 30), [
    { timestamp: "2026-11-19T11:00:00.000Z", kwh: 0.36 },
    { timestamp: "2026-11-19T11:30:00.000Z", kwh: 0.4 },
  ]);
});

test("scientific notation is normalized without accepting invalid or negative values", () => {
  assert.equal(
    normalizeMeasurements([node(a.startAt, a.endAt, "5e-1")], 30)[0].kwh,
    0.5,
  );
  assert.throws(() =>
    normalizeMeasurements([node(a.startAt, a.endAt, "1e999")], 30),
  );
  assert.throws(() =>
    normalizeMeasurements([node(a.startAt, a.endAt, "-1e-3")], 30),
  );
});

test("wrong units, conflicting duplicate, implicit offsets and invalid values rejected", () => {
  for (const bad of [
    { ...a, unit: "Wh" },
    { ...a, value: "NaN" },
    { ...a, startAt: "2026-11-20T00:00:00" },
    { ...a, value: -1 },
  ]) {
    assert.throws(() => normalizeMeasurements([bad], 30));
  }
  assert.throws(() => normalizeMeasurements([a, { ...a, value: "0.9" }], 30));
  assert.throws(() => normalizeMeasurements([a], 60));
});

test("estimated readings omitted, not fabricated", () => {
  assert.deepEqual(
    normalizeMeasurements([node(a.startAt, a.endAt, "0.36", "ESTIMATED")], 30),
    [],
  );
});

test("fall-back repeated local clock readings remain distinct", () => {
  const x = node("2026-04-05T02:00:00+13:00", "2026-04-05T02:30:00+13:00");
  const y = node("2026-04-05T02:00:00+12:00", "2026-04-05T02:30:00+12:00");
  assert.equal(normalizeMeasurements([x, y], 30).length, 2);
});

test("pagination fails closed on cursor loop and page cap", async () => {
  await assert.rejects(paginate(async () => connection([a], true, "same")));
  await assert.rejects(
    paginate(async () => connection([a], true, "next"), { maxPages: 1 }),
  );
  await assert.rejects(paginate(async () => ({ edges: [] })));
});

test("provider transports known operations and paginates measurements", async () => {
  let calls = 0;
  const provider = new PowershopProvider(async (q, v) => {
    assert.equal(q, operations.measurements.query);
    assert.equal(v.accountNumber, prop.accountNumber);
    calls++;
    return {
      account: {
        property: {
          measurements: v.after
            ? connection([b])
            : connection([a], true, "next"),
        },
      },
    };
  });
  const r = await provider.getMeasurements(prop, {
    startOn: "2026-11-20",
    endOn: "2026-11-20",
    frequency: "THIRTY_MIN_INTERVAL",
    minutes: 30,
  });
  assert.equal(r.length, 2);
  assert.equal(calls, 2);
  await assert.rejects(provider.read("mutation"));
  await assert.rejects(
    provider.getMeasurements(prop, {
      startOn: "2026-11-20",
      endOn: "2026-11-20",
      frequency: "HOUR_INTERVAL",
      minutes: 30,
    }),
  );
});

test("agreement and voucher shapes and bill paging", async () => {
  const provider = new PowershopProvider(async (q, v) => {
    if (q === operations.agreements.query) {
      return {
        account: {
          property: {
            meterPoints: [{ activeAgreement: { displayName: "Fixture" } }],
          },
        },
      };
    }
    if (q === operations.vouchers.query) {
      return { vouchersForAccount: connection([{ id: "voucher" }]) };
    }
    if (q === operations.bills.query) {
      return {
        account: {
          bills: v.cursor
            ? connection([{ id: "bill2" }])
            : connection([{ id: "bill1" }], true, "next"),
        },
      };
    }
    throw Error("Unexpected query");
  });
  assert.equal((await provider.getAgreements(prop)).length, 1);
  assert.equal((await provider.getVouchers(prop)).length, 1);
  assert.deepEqual(
    (await provider.getBills(prop)).map((x) => x.id),
    ["bill1", "bill2"],
  );
});

test("billing periods, raw balance, ledger-bound transaction pagination", async () => {
  const provider = new PowershopProvider(async (q, v) => {
    if (q === operations.billingPeriods.query) {
      return {
        account: {
          agreements: [{ id: "agreement" }],
          billingOptions: { periodLength: "MONTH" },
        },
      };
    }
    if (q === operations.balance.query) {
      return {
        account: {
          balance: "12.34",
          payments: { edges: [{ node: { id: "payment" } }] },
        },
      };
    }
    if (q === operations.transactions.query) {
      assert.equal(v.ledgerNumber, "fixture-ledger");
      return {
        account: {
          transactions: v.cursor
            ? connection([{ id: "two" }])
            : connection([{ id: "one" }], true, "next"),
        },
      };
    }
    throw Error("Unexpected query");
  });
  assert.equal(
    (await provider.getBillingPeriods(prop)).agreements[0].id,
    "agreement",
  );
  assert.equal((await provider.getBalance(prop)).balance, "12.34");
  assert.deepEqual(
    (
      await provider.getTransactions({
        ...prop,
        ledgerNumber: "fixture-ledger",
      })
    ).map((x) => x.id),
    ["one", "two"],
  );
  await assert.rejects(provider.getTransactions(prop));
  await assert.rejects(
    new PowershopProvider(async () => ({ account: {} })).getBalance(prop),
  );
});
