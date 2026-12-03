import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { toastRates, parseToastRegionalTariffs } from "./toast-rates.mjs";

const profile = JSON.parse(
  readFileSync(
    new URL("./assigned-auckland-fixtures/toast-rates.json", import.meta.url),
  ),
);

const icp = "0000000000XX000";

test("Toast parses eligible uncontrolled quotes with GST", () => {
  const rows = toastRates(profile, icp, "2026-12-02");
  assert.deepEqual(
    rows.map((r) => [r.Daily, r.Peak]),
    [
      [1.6675, 0.2881],
      [2.0183, 0.2738],
    ],
  );
  assert.ok(rows[0].Restriction);
  assert.match(rows[1].Note, /including GST/);
});

test("Toast distinguishes exclusion, unknown meter charges and foreign ICP", () => {
  assert.equal(
    toastRates(
      {
        text: "Unfortunately we don’t supply electricity to your address right now.",
      },
      icp,
      "2026-12-02",
    ),
    null,
  );
  assert.throws(
    () => toastRates(profile, "different", "2026-12-02"),
    /did not qualify/,
  );
  const changed = structuredClone(profile);
  changed.tables[1].rows.push(["Controlled", "$0.12", "/kWh"]);
  assert.throws(() => toastRates(changed, icp, "2026-12-02"), /Unsupported/);
});

test("Toast parses all public regional meter components independently of ICP eligibility", () => {
  const row = (name, value) => ({ name, value });
  const tabs = [
    "Wellington Electricity area",
    "Electra area",
    "PowerCo area",
    "Orion area",
  ].map((x) => "Area (" + x + ")");
  const plan = (name, daily) => ({
    name,
    description:
      name === "Low user"
        ? "using less than 8000 kWh/year"
        : "using +8000 kWh/year",
    rows: [
      row("Daily charge", "$" + daily),
      row("Uncontrolled", "$0.3155"),
      row("Controlled", "$0.2918"),
      row("Composite", "$0.2987"),
      row("Day (Day/Night)", "$0.3825"),
      row("Night (Day/Night)", "$0.1912"),
      row("Night Boost", "$0.2634"),
      row("Solar BuyBack*", "$0.1250"),
    ],
  });
  const result = parseToastRegionalTariffs({
    disclosure:
      "All prices include GST and apply to new customers signing up with Toast Electric.",
    tabs,
    panels: tabs.map(() => ({
      plans: [plan("Low user", "1.6675"), plan("Standard user", "2.5300")],
    })),
  });
  assert.equal(result.length, 4);
  assert.equal(result[0].plans[0].controlled, 0.2918);
  assert.equal(result[0].plans[1].annualThresholdKWh, 8000);
  assert.equal(result[0].plans[0].solarBuyback, 0.125);
  assert.equal(
    result[0].dayNightSchedule,
    "Every day: day 07:00–21:00; night 21:00–07:00",
  );
  assert.throws(
    () =>
      parseToastRegionalTariffs({
        disclosure: "prices",
        tabs: tabs.slice(1),
        panels: [],
      }),
    /structure changed/,
  );
});
