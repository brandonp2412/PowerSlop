import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { octopusRates } from "./octopus.mjs";

const fixture = JSON.parse(
  readFileSync(
    new URL("./assigned-auckland-fixtures/octopus-rates.json", import.meta.url),
  ),
);

const icp = "0000000000XX000";

test("Octopus retains unrounded plan rates, both usage categories and all time bands", () => {
  const standard = octopusRates(fixture.standard, icp, "Standard User");
  const low = octopusRates(fixture.low, icp, "Low User");
  assert.deepEqual(
    standard.map((r) => r.Daily),
    [3.66114, 3.66114],
  );
  assert.deepEqual(
    low.map((r) => r.Daily),
    [1.725, 1.725],
  );
  assert.ok(
    low.every(
      (r) => r.Restriction === "Low-user usage and residence requirements",
    ),
  );
  for (const [plan, expected] of [
    [standard[0], [0.35903, 0, 0.259785]],
    [standard[1], [0.320735, 0.240235, 0.16031]],
  ]) {
    assert.deepEqual(
      [...new Set(plan.Bands.map((b) => b.Rate))].sort(),
      expected.sort(),
    );
    for (let day = 0; day < 7; day++) {
      for (let minute = 0; minute < 1440; minute += 30) {
        assert.equal(
          plan.Bands.filter(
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

test("Octopus rejects changed schedules, wrong ICP and rounded or GST-exclusive pricing", () => {
  assert.throws(
    () => octopusRates(fixture.standard, "wrong", "Standard User"),
    /could not be verified/,
  );
  assert.throws(
    () =>
      octopusRates(
        { ...fixture.standard, rounded: true },
        icp,
        "Standard User",
      ),
    /full-precision/,
  );
  assert.throws(
    () =>
      octopusRates({ ...fixture.standard, gst: false }, icp, "Standard User"),
    /tax/,
  );
  assert.throws(
    () =>
      octopusRates(
        {
          ...fixture.standard,
          text: fixture.standard.text.replace("11am-2pm", "11am-3pm"),
        },
        icp,
        "Standard User",
      ),
    /time bands/,
  );
});
