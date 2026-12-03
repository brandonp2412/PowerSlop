import test from "node:test";
import assert from "node:assert/strict";
import {
  freedomRates,
  wiseLookupStatus,
  adonisExtras,
  flatAddress,
  exactHanergyConnection,
} from "./seven-followup.mjs";

const base = {
  fixed: 2.68,
  anytime: 0.2588,
  controlled: 0.1788,
  levy: 0,
  solarBuyBack: 0.18,
};

const low = { ...base, fixed: 1.68, anytime: 0.2988 };

const vector = {
  networkName: "Vector Limited",
  networkId: "VECT",
  standard: { anytime: 0.2538, levy: null },
  low: { levy: null },
};

const plans = [
  {
    utilityType: "Electricity",
    subscriptionType: "Residential",
    planType: "Freedom",
    gstInclusive: false,
    priceUnit: "kWh",
    standard: base,
    low,
    networkRates: [vector, { ...vector, networkId: "UNET" }],
  },
];

test("Freedom uses live network overrides, tax and fallback numeric levy", () => {
  const r = freedomRates(plans, "Vector");
  assert.deepEqual(
    r.map((x) => [x.Daily, x.Peak]),
    [
      [3.082, 0.29187],
      [1.932, 0.34362],
    ],
  );
  assert.match(r[0].Note, /Controlled \$0.2056\/kWh/);
  assert.match(r[0].Note, /not ICP-confirmed/);
  assert.throws(() => freedomRates(plans, "Other"));
  const bad = structuredClone(plans);
  bad[0].networkRates[1].standard = { anytime: 0.5, levy: null };
  assert.throws(() => freedomRates(bad, "Vector"), /Ambiguous/);
});

test("Wise blank response is not rejection or tariff", () => {
  assert.match(
    wiseLookupStatus({ status: 200, empty: true }, "x"),
    /empty body; eligibility unknown/,
  );
  assert.match(
    wiseLookupStatus({ status: 200, rows: [{ icp: "other" }] }, "x"),
    /no exact/,
  );
  assert.match(
    wiseLookupStatus({ status: 200, rows: [{ icp: "x" }] }, "x"),
    /still unverified/,
  );
});

test("Adonis extracts bundled broadband without treating it as electricity", () => {
  const t =
    "Prices include GST. Broadband bundle plan is not available without electricity. Basic Fibre + Power\n$ 59.95 / month\nFast Fibre + Power\n$ 75 / month\nMax Fibre + Power\n$ 105 / month\nMax Speed + Power\n$ 70 / month";
  assert.match(adonisExtras(t), /Basic Fibre \$59.95\/month/);
  assert.match(adonisExtras(t), /Electricity bundle tariff not quoted/);
  assert.throws(() => adonisExtras(t.replace("Basic Fibre", "Other")));
});

test("flat address qualification preserves unit and postcode", () => {
  assert.deepEqual(flatAddress("F 2 26 Example Rd Hauraki Auckland 0622"), {
    search: "26 Example Road",
    unit: "2/26 Example Road",
    suburb: "Hauraki",
    postcode: "0622",
  });
  assert.equal(flatAddress("unknown"), null);
});

test("Hanergy exact ICP and network participant resolve duplicate Vector entries", () => {
  const h = { ICP: "test", Network: "Vector" };
  const x = {
    icp: "test",
    isResidential: true,
    isStandardUsage: true,
    network: { participantId: "UNET", participantName: "Vector Limited" },
  };
  assert.equal(exactHanergyConnection({ electricity: x }, h), x);
  assert.equal(
    exactHanergyConnection({ electricity: { ...x, icp: "other" } }, h),
    null,
  );
  assert.throws(() =>
    exactHanergyConnection({ electricity: { ...x, isResidential: false } }, h),
  );
  const data = structuredClone(plans);
  data[0].networkRates[1].standard = { anytime: 0.25 };
  const rates = freedomRates(data, "Vector", x);
  assert.equal(rates[0].Peak, 0.2875);
  assert.match(rates[0].Note, /exact residential ICP/);
});
