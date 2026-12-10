import assert from "node:assert/strict";
import test from "node:test";
import { powershopJoinRates } from "./powershop-join.mjs";

const icp = "0000000000XX000";

const product = (code, daily, rates) => ({
  name: "Get Shifty",
  productCode: code,
  standingRates: [{ bandCategory: "STANDING_CHARGE", formattedInclTax: daily }],
  consumptionRates: rates.map((r) => ({
    bandCategory: "CONSUMPTION_CHARGE",
    formattedInclTax: r,
  })),
  capacityRates: [],
});

test("flat Powershop prices keep both user classes", () => {
  const rows = powershopJoinRates(
    {
      icpNumber: icp,
      products: [
        product("X-LOW", "$1.955", ["$0.2861", "$0.2861"]),
        product("X-STD", "$3.1303", ["$0.2325", "$0.2325", "$0.2325"]),
      ],
    },
    icp,
  );
  assert.deepEqual(
    rows.map((r) => [r.Daily, r.Peak, r.Restriction === ""]),
    [
      [1.955, 0.2861, false],
      [3.1303, 0.2325, true],
    ],
  );
});

test("other ICPs and unmodelled time-of-use bands are refused", () => {
  assert.throws(() =>
    powershopJoinRates({ icpNumber: "x", products: [] }, icp),
  );
  assert.throws(() =>
    powershopJoinRates(
      {
        icpNumber: icp,
        products: [product("X-STD", "$3.00", ["$0.30", "$0.20"])],
      },
      icp,
    ),
  );
});
