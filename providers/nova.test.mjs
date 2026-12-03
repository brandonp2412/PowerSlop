import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { novaRates } from "./nova.mjs";

const fixture = JSON.parse(
  readFileSync(
    new URL("./assigned-auckland-fixtures/nova-rates.json", import.meta.url),
  ),
);

test("Nova applies GST to composite residential electricity and the separate levy", () => {
  const [standard, low] = novaRates(fixture, "TEST");
  assert.deepEqual(
    [standard.Daily, standard.Peak, standard.OffPeak],
    [3.638761, 0.3131335, 0.3131335],
  );
  assert.equal(low.Daily, 2.07);
  assert.ok(low.Restriction);
});

test("Nova withholds unsupported demand and register components", () => {
  assert.throws(() => novaRates(fixture, "WRONG"), /qualify/);
  const changed = structuredClone(fixture);
  changed.prices[0].quote[0].pbe.Demand_Charge__c = 1;
  assert.throws(() => novaRates(changed, "TEST"), /component/);
});
