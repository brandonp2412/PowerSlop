import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { contactRate } from "./contact.mjs";

const fixture = JSON.parse(
  readFileSync(
    new URL("./assigned-auckland-fixtures/contact-rates.json", import.meta.url),
  ),
);

const icp = "0000000000XX000";

const date = "2026-12-02";

const parse = ({ planId, offer, request, quote }, day = date) =>
  contactRate(planId, offer, request, quote, icp, day);

test("Contact keeps each campaign rate and separately itemized Basic levy", () => {
  const rows = fixture.map((r) => [
    r.planId,
    r.request.electricityUserType,
    parse(r),
  ]);
  assert.equal(rows.length, 8);
  const standard = Object.fromEntries(
    rows.filter(([, user]) => user === "S").map(([id, , r]) => [id, r]),
  );
  assert.equal(standard.BASIC.Daily, 3.22);
  assert.ok(Math.abs(standard.BASIC.Peak - 0.2829) < 1e-12);
  assert.match(standard.BASIC.Note, /Effective 2026-10-01/);
  assert.equal(standard.FREEWEEKEND.OffPeak, 0);
  assert.equal(standard.FREEWEEKEND.FreeUsageWeeklyLimitKWh, 150);
  assert.equal(standard.FREENIGHTS.FreeUsageWeeklyLimitKWh, 200);
  assert.equal(standard.GOODCHARGE.OffPeak, 0.16215);
  for (const row of Object.values(standard).filter((r) => r.Bands)) {
    for (let day = 0; day < 7; day++) {
      for (let minute = 0; minute < 1440; minute += 30) {
        assert.equal(
          row.Bands.filter(
            (b) =>
              (!b.Days.length || b.Days.includes(day)) &&
              minute >= b.Start &&
              minute < b.End,
          ).length,
          1,
        );
      }
    }
  }
});

test("Contact fails closed for foreign ICP, unknown charge, stale quote and incompatible meter", () => {
  const example = fixture.find(
    (r) => r.planId === "FREENIGHTS" && r.request.electricityUserType === "S",
  );
  assert.throws(
    () =>
      parse({
        ...example,
        request: { ...example.request, icpNumber: "other" },
      }),
    /qualification/,
  );
  assert.throws(
    () =>
      parse({
        ...example,
        request: { ...example.request, isDistributedGeneration: true },
      }),
    /qualification/,
  );
  const changed = structuredClone(example);
  changed.quote.priceList[0].PriceKeyDesc = "unknown";
  assert.throws(() => parse(changed), /charge/);
  assert.throws(() => parse(example, "2025-12-02"), /missing/);
});
