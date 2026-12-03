import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { mercuryAddress, mercuryCredit, mercuryRates } from "./mercury.mjs";

const fixture = JSON.parse(
  readFileSync(
    new URL("./assigned-auckland-fixtures/mercury-rates.json", import.meta.url),
  ),
);

const connection = { isActive: true, amiMeter: true };

test("Mercury preserves quoted Flat, Flex and one-year electricity rates", () => {
  const rows = mercuryRates(fixture.OPEN, connection, "OPEN");
  assert.equal(rows.length, 4);
  assert.deepEqual([rows[0].Daily, rows[0].Peak], [3.3465, 0.2587]);
  assert.deepEqual(
    rows[1].Bands.map((b) => [b.End, b.Rate]),
    [
      [420, 0.2133],
      [660, 0.315],
      [1020, 0.2133],
      [1290, 0.315],
      [1440, 0.2133],
    ],
  );
  assert.ok(
    rows.filter((r) => r.Name.endsWith("Low User")).every((r) => r.Restriction),
  );
  const credit = mercuryCredit(fixture.catalogue);
  assert.equal(credit.amount, 150);
  assert.ok(
    mercuryRates(fixture["1YEAR"], connection, "1YEAR", credit).every(
      (row) => row.IntroCreditOnce === 150,
    ),
  );
});

test("Mercury checks the exact unit and rejects unknown or inapplicable rate shapes", () => {
  const addresses = [
    { dpid: "24", address: "Unit 2, 48 Sample Road, Auckland 0000" },
    { dpid: "25", address: "Unit 1, 48 Sample Road, Auckland 0000" },
  ];
  assert.equal(
    mercuryAddress(addresses, "F 2 48 Sample Rd Auckland 0000"),
    "24",
  );
  assert.throws(
    () => mercuryAddress(addresses, "F 3 48 Sample Rd Auckland 0000"),
    /exact address/,
  );
  assert.throws(
    () =>
      mercuryRates(fixture.OPEN, { ...connection, amiMeter: false }, "OPEN"),
    /schedule/,
  );
  assert.throws(
    () => mercuryRates(fixture["1YEAR"], connection, "1YEAR"),
    /unavailable/,
  );
});
