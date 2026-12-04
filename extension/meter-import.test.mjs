import test from "node:test";
import assert from "node:assert/strict";
import { PowershopProvider, operations } from "../providers/powershop.mjs";
import { listProperties, readYear } from "./meter-import.mjs";

test("reuses the existing live queries, paginates and exports only actual usage", async () => {
  const icp = "0000000000XX001";
  const calls = [];
  const row = {
    value: "0.5",
    unit: "kWh",
    startAt: "2026-12-01T00:00:00+13:00",
    endAt: "2026-12-01T00:30:00+13:00",
    metaData: { utilityFilters: { readingQuality: "ACTUAL" } },
  };
  const provider = new PowershopProvider(async (query, variables) => {
    calls.push({ query, variables });
    if (query === operations.accounts.query) {
      return {
        viewer: {
          accounts: [
            {
              number: "private",
              properties: [
                { id: "private", meterPoints: [{ marketIdentifier: icp }] },
              ],
            },
          ],
        },
      };
    }
    if (query === operations.frequencies.query) {
      return { __type: { enumValues: [{ name: "THIRTY_MIN_INTERVAL" }] } };
    }
    if (query === operations.agreements.query) {
      return {
        account: {
          property: {
            meterPoints: [
              {
                marketIdentifier: icp,
                networkHistory: {
                  edges: [{ node: { distributor: { code: "UNET" } } }],
                },
              },
            ],
          },
        },
      };
    }
    assert.equal(query, operations.measurements.query);
    const edges =
      variables.endOn === "2026-12-02"
        ? variables.after
          ? [
              {
                node: {
                  ...row,
                  metaData: { utilityFilters: { readingQuality: "ESTIMATED" } },
                },
              },
            ]
          : [{ node: row }]
        : [];
    return {
      account: {
        property: {
          measurements: {
            edges,
            pageInfo: {
              hasNextPage: variables.endOn === "2026-12-02" && !variables.after,
              endCursor: "page2",
            },
          },
        },
      },
    };
  });
  assert.deepEqual(await listProperties(provider), [icp]);
  const result = await readYear(provider, icp, {
    now: new Date("2026-12-04T08:00:00Z"),
  });
  assert.deepEqual(result, {
    version: 1,
    retailer: "Powershop",
    icp,
    network: "UNET",
    readings: [{ timestamp: "2026-11-30T11:00:00.000Z", kwh: 0.5 }],
  });
  const measurementCalls = calls.filter(
    (c) => c.query === operations.measurements.query,
  );
  assert.equal(measurementCalls.length, 54);
  assert.ok(
    measurementCalls.every(
      (c) => c.variables.readingFrequencyType === "THIRTY_MIN_INTERVAL",
    ),
  );
});
