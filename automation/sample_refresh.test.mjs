import test from "node:test";
import assert from "node:assert/strict";
import { projectSample } from "./sample_refresh.mjs";

const fact = (component, unit, amount) => ({
  plan: "Standard User",
  component,
  unit,
  amount,
  gst: "inclusive",
  start: null,
  end: null,
  days: "",
});

const baseline = [
  {
    id: "snapshot-nova",
    facts: [fact("Daily charge", "day", 2), fact("Anytime usage", "kWh", 0.2)],
  },
];

const rate = {
  Name: "Standard User",
  Daily: 3,
  Peak: 0.3,
  OffPeak: 0.3,
  ExactICP: true,
  PublishedComplete: true,
  Note: "Private note should not be copied",
};

test("projection publishes reviewed numeric facts only", () => {
  const r = projectSample("snapshot-nova", [rate], baseline);
  assert.deepEqual(r.facts, [
    fact("Daily charge", "day", 3),
    fact("Anytime usage", "kWh", 0.3),
  ]);
  assert.ok(!JSON.stringify(r).includes("Private"));
});

test("unqualified rates, unexpected labels, charges and missing rows are rejected", () => {
  for (const r of [
    { ...rate, ExactICP: false },
    { ...rate, PublishedComplete: false },
    { ...rate, Name: "Unknown" },
    { ...rate, WeeklyInvoiceFee: 1 },
    { ...rate, OffPeak: 0.4 },
    { ...rate, Daily: NaN },
  ]) {
    assert.throws(() => projectSample("snapshot-nova", [r], baseline));
  }
  assert.throws(() => projectSample("snapshot-nova", [], baseline));
});

test("actual Octopus fixture projects every-day bands against reviewed catalogue", async () => {
  const { readFile } = await import("node:fs/promises");
  const { octopusRates } = await import("../providers/octopus.mjs");
  const fixture = JSON.parse(
    await readFile(
      new URL(
        "../providers/assigned-auckland-fixtures/octopus-rates.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const baseline = JSON.parse(
    await readFile(
      new URL("./reviewed-tariff-backfill.json", import.meta.url),
      "utf8",
    ),
  );
  const icp = "0000000000XX000";
  const rates = [
    ...octopusRates(fixture.standard, icp, "Standard User"),
    ...octopusRates(fixture.low, icp, "Low User"),
  ];
  const result = projectSample("snapshot-octopus", rates, baseline);
  assert.equal(result.facts.length, 46);
  assert.ok(
    result.facts.some(
      (f) => f.component === "Scheduled usage" && f.days === "0123456",
    ),
  );
});
