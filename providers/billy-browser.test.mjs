import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseDetail,
  parseOverview,
  importBilly,
  money,
} from "./billy-browser.mjs";

const overview =
  "ICP\nFIXTURE-ICP\nBilling period\n20 Oct 26 - 19 Nov 26\nUsage\n1000 kWh\nTotal including discounts\n$300.00";

const card = (retailer, name, annual) => ({
  retailer,
  name,
  period: "Next 12 months",
  price: "$" + Math.floor(annual),
  text: name + "\nIncludes GST\nNext 12 months\nNo contract",
  detail:
    "Daily fixed charge\n365 days × $2.00\n$730.00\nAnytime\n10000 kWh × $0.20\n$2,000.00\nEstimated cost (inc. GST)\n$" +
    annual.toFixed(2),
});

test("bill identity and date parsing", () => {
  assert.deepEqual(parseOverview(overview), {
    ICP: "FIXTURE-ICP",
    BillStart: "2026-10-20",
    BillEnd: "2026-11-19",
    BillKWh: 1000,
    BillPaid: 300,
  });
  assert.throws(() => parseOverview(""));
  assert.throws(() => money("$foo"));
});

test("flat rate and annual cost parsed only from matching breakdown", () => {
  const r = parseDetail(card("Existing", "Plan", 2730).detail);
  assert.equal(r.annual, 2730);
  assert.equal(r.forecastKWh, 10000);
  assert.equal(r.daily, 2);
  assert.equal(r.flat, 0.2);
  const d = card("Existing", "Plan", 2730)
    .detail.replace("Anytime", "Peak")
    .replace(
      "Estimated cost",
      "Off peak\n100 kWh × $0.20\n$20.00\nEstimated cost",
    );
  assert.equal(parseDetail(d).flat, null);
});

test("import requires matching household, bill, unique plans and exact annual view", () => {
  const bill = parseOverview(overview),
    prior = {
      ...bill,
      CurrentRetailer: "Existing",
      CurrentPlan: "Plan",
      Plans: [],
    },
    h = { ICP: bill.ICP, CurrentRetailer: "Existing" },
    capture = {
      overview,
      plans: [
        card("Existing", "Plan", 2730),
        card("Alternative", "Plan", 2730),
      ],
    };
  const r = importBilly(capture, prior, h, "2026-12-01");
  assert.equal(r.Plans.length, 2);
  assert.equal(r.ForecastKWh, 10000);
  assert.throws(() =>
    importBilly(capture, prior, { ...h, ICP: "wrong" }, "2026-12-01"),
  );
  assert.throws(() =>
    importBilly(
      { ...capture, plans: [capture.plans[0], capture.plans[0]] },
      prior,
      h,
      "2026-12-01",
    ),
  );
  assert.throws(() =>
    importBilly(
      {
        ...capture,
        plans: [{ ...capture.plans[0], period: "Billing period" }],
      },
      prior,
      h,
      "2026-12-01",
    ),
  );
});
