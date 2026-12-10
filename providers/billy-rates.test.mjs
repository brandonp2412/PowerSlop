import assert from "node:assert/strict";
import test from "node:test";
import { billyIntroCredit, billyRatesSnapshot } from "./billy-browser.mjs";

const overview = [
  "Billing period",
  "22 Sep 26 - 24 Oct 26",
  "ICP",
  "0000000000XX000",
  "Usage",
  "5245 kWh",
  "Total including discounts",
  "$1805.67",
].join("\n");

const card = (name, text, detail) => ({
  name,
  retailer: "Test Energy",
  price: "$4,600",
  period: "Next 12 months",
  text: name + "\nIncludes GST\n" + text,
  detail,
});

const detail = [
  "Daily fixed charge",
  "365 days × $3.00",
  "$1,095.00",
  "Anytime",
  "10,000 kWh × $0.35",
  "$3,500.00",
  "Estimated cost (inc. GST)",
  "$4,595.00",
].join("\n");

test("Billy plan rates and credits are read without a saved comparison", () => {
  const snapshot = billyRatesSnapshot(
    {
      overview,
      plans: [
        {
          ...card("Flat", "$150 credit for new customers", detail),
          price: "$4,595",
        },
      ],
    },
    "2026-12-10",
  );
  assert.equal(snapshot.ICP, "0000000000XX000");
  assert.equal(snapshot.Plans[0].IntroCredit, 150);
  assert.equal(snapshot.Plans[0].Charges.length, 2);
  assert.equal(snapshot.ForecastKWh, 10000);
});

test("only credits Billy states for the plan itself are counted", () => {
  assert.equal(billyIntroCredit("$25 monthly credit for 12 months"), 300);
  assert.equal(billyIntroCredit("Get $50 off every month with broadband"), 0);
});
