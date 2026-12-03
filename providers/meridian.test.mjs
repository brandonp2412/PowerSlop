import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { meridianRates } from "./meridian.mjs";

const fixture = JSON.parse(
  readFileSync(
    new URL(
      "./assigned-auckland-fixtures/meridian-rates.json",
      import.meta.url,
    ),
  ),
);

test("Meridian parses four GST-inclusive plans and keeps introductory credits conditional", () => {
  const [freedom, night] = meridianRates(fixture.std, "Standard");
  assert.deepEqual([freedom.Daily, freedom.Peak], [2.881095, 0.268295]);
  assert.deepEqual([night.Peak, night.OffPeak], [0.326945, 0.246215]);
  assert.deepEqual(
    night.Bands.map((b) => [b.Start, b.End]),
    [
      [0, 420],
      [420, 1260],
      [1260, 1440],
    ],
  );
  assert.deepEqual(
    [freedom.IntroCreditMonthly, freedom.IntroCreditMonths],
    [10, 12],
  );
  assert.match(
    freedom.Note,
    /\$10 credit every month for 12 months for eligible new customers/,
  );
  assert.ok(
    meridianRates(fixture.low, "Low").every(
      (row) => row.Daily === 2.07 && row.Restriction,
    ),
  );
});

test("Meridian refuses an extra import charge or missing included levy", () => {
  assert.throws(
    () =>
      meridianRates(
        fixture.std.replace(
          "Economy 24",
          "Controlled\n$0.04 / kWh\nEconomy 24",
        ),
        "Standard",
      ),
    /import charges/,
  );
  assert.throws(
    () =>
      meridianRates(
        fixture.std.replaceAll("Rates include GST and EA levy *", ""),
        "Standard",
      ),
    /price card/,
  );
});
