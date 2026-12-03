import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ecotricityTariff } from "./ecotricity.mjs";

const fixture = JSON.parse(
  readFileSync(
    new URL(
      "./assigned-auckland-fixtures/ecotricity-rates.json",
      import.meta.url,
    ),
  ),
);

const run = ({ plan, charts }, date = "2026-12-03") =>
  ecotricityTariff(plan, charts, date, plan.price_plan.includes("_LOW_"));

function price(row, month, day, hour) {
  const matched = row.Bands.filter(
    (b) =>
      b.Months.includes(month) &&
      b.Days.includes(day) &&
      b.Start <= hour * 60 &&
      b.End > hour * 60,
  );
  assert.equal(matched.length, 1);
  return matched[0].Rate;
}

test("matches full Ecotricity charge combinations to captured seasonal quote graphs", () => {
  const [saver, , anytime] = fixture.map((row) => run(row));
  assert.equal(saver.Daily, 3.2108);
  assert.equal(price(saver, 6, 1, 7), 0.38228875);
  assert.equal(price(saver, 6, 0, 7), 0.37124875);
  assert.equal(price(saver, 5, 1, 7), 0.26188375);
  assert.equal(price(saver, 5, 1, 21), 0.37124875);
  assert.equal(price(anytime, 6, 0, 7), 0.36682125);
  assert.equal(price(anytime, 12, 0, 7), 0.24641625);
});

test("withholds expired quotes and chart or component shifts", () => {
  assert.throws(() => run(fixture[0], "2027-04-01"), /expired/);
  const changed = structuredClone(fixture[0]);
  changed.charts["2026-06-01/wd"][14] -= 20;
  assert.throws(() => run(changed), /disagree/);
  changed.plan.retail_rates.push({
    ...changed.plan.retail_rates[0],
    register_type: "",
    charge_description: "Another charge",
  });
  assert.throws(() => run(changed), /Unexpected/);
});
