import test from "node:test";
import assert from "node:assert/strict";
import {
  switchRates,
  selectSwitchLocation,
  switchBroadband,
  switchPromo,
  switchPowerDiscount,
  nauRates,
  nauFeeGSTExclusive,
  wiseRates,
} from "./seven-exact.mjs";

const icp = "TESTICP";

const charge = (category, type, unit, ex, inc, displayName) => ({
  chargeCategory: category,
  chargeType: type,
  unit,
  chargeExcludingGst: ex,
  chargeIncludingGst: inc,
  displayName,
});

const plan = {
  planKey: "fixture",
  planDisplayName: "Standard User Plan",
  planType: "Standard",
  expiryDate: null,
  isTou: false,
  charges: [
    charge("Fixed", "Daily", "day", 3, 3.45, "Fixed Daily Charge"),
    charge("Variable", null, "kWh", 0.26, 0.299, "All-Inclusive Usage Charge"),
  ],
};

const data = {
  energyProduct: {
    icpNumber: icp,
    coreProducts: [
      {
        coreProductKey: "ELECTRICITY",
        coreProductComponents: [
          {
            coreProductComponentService: "electricity",
            coreProductComponentPlans: [plan],
          },
        ],
      },
    ],
  },
};

test("Switch exact ICP GST-inclusive rates, discount and fail-closed validation", () => {
  const r = switchRates(data, icp, 0.1);
  assert.deepEqual([r[0].Daily, r[0].Peak], [3.105, 0.2691]);
  assert.throws(() => switchRates(data, "other", 0.1), /Wrong/);
  const bad = structuredClone(data);
  bad.energyProduct.coreProducts[0].coreProductComponents[0].coreProductComponentPlans[0].charges[0].chargeIncludingGst = 3;
  assert.throws(() => switchRates(bad, icp, 0.1), /GST/);
});

test("Switch selects exact flat and rejects ambiguity", () => {
  const addr = {
    unit: "2/26 Example Road",
    suburb: "Hauraki",
    postcode: "0622",
  };
  const x = {
    addressText: "2/26 EXAMPLE ROAD, HAURAKI",
    suburb: "HAURAKI",
    postCode: "0622",
    locationId: "exact",
  };
  assert.equal(
    selectSwitchLocation(
      {
        addresses: [
          {
            ...x,
            addressText: "26 EXAMPLE ROAD, HAURAKI",
            locationId: "wrong",
          },
          x,
        ],
      },
      addr,
    ),
    "exact",
  );
  assert.throws(() => selectSwitchLocation({ addresses: [x, x] }, addr));
});

test("Switch qualified broadband includes ongoing discount only", () => {
  const q = {
    coreServices: [
      {
        coreServiceKey: "Naked",
        coreProducts: [
          {
            coreProductBroadbandCategory: "UFB100/20",
            coreProductComponents: [
              {
                coreProductComponentService: "Internet",
                coreProductComponentPlans: [
                  {
                    minimumContractTerm: 0,
                    charges: [
                      {
                        unit: "Month",
                        billFrequency: "Monthly",
                        chargeIncludingGst: 70,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  assert.deepEqual(
    switchBroadband(q, [
      {
        offerKey: "2d_Bundle_Discount_Power_10_Ongoing",
        monthlyAmountIncludingGst: 10,
      },
    ]),
    { monthly: 70, discount: 10, annual: 720 },
  );
  assert.throws(() => switchBroadband(q, []));
});

const nau = {
  type: "ADDRESS_LOOKUP_RESULTS",
  payload: {
    icps: [
      {
        icpNumber: icp,
        retailerName: "Nau Mai Ra - Standard",
        canService: true,
        isBlackListed: false,
        reasons: [],
        hasCN: false,
        hasEG: false,
        hasDailyCharge: true,
        upcomingPriceList: null,
        currentPrices: {
          priceUncontrolled: 0.3126,
          priceFixedDailyCharge: 0.45,
        },
      },
    ],
  },
};

test("Nau exact serviceable ICP uses GST and uses the published consumer invoice fee", () => {
  const terms = "weekly basis; weekly invoice fee of $0.40";
  const r = nauRates(nau, icp, 0.4, terms);
  assert.equal(r[0].Daily, 0.5175);
  assert.equal(r[0].Peak, 0.35949);
  assert.equal(r[0].AnnualFee, undefined);
  assert.match(r[0].Note, /fee uses the amount shown to customers/);
  assert.equal(r.length, 1);
  assert.throws(() => nauRates(nau, icp, 0.5, terms), /mismatch/);
  assert.throws(() => nauRates(nau, "other", 0.4, terms));
  const bad = structuredClone(nau);
  bad.payload.icps[0].canService = false;
  assert.throws(() => nauRates(bad, icp, 0.4, terms));
});

test("Wise confirms exact ICP and parses both GST-inclusive daily and usage rates", () => {
  const t =
    "Your address\nICP TESTICP\nLow User\nPay for what you use - $0.3942 per kWh\nPlus a fixed cost of - $2.07 per day\nInclude GST\nStandard User [Open term]\nPay for what you use - $0.3226 per kWh\nPlus a fixed cost of - $3.6387 per day\nInclude GST";
  const r = wiseRates(t, icp);
  assert.deepEqual(
    r.map((x) => [x.Daily, x.Peak]),
    [
      [2.07, 0.3942],
      [3.6387, 0.3226],
    ],
  );
  assert.throws(() => wiseRates(t, "other"));
  assert.throws(() => wiseRates(t.replace("Include GST", "Exclude GST"), icp));
});

test("2degrees promotion stacks qualified fibre offer with ongoing power discount", () => {
  const q = {
    coreServices: [
      {
        coreServiceKey: "Naked",
        coreProducts: [
          {
            coreProductBroadbandCategory: "UFB100/20",
            coreProductComponents: [
              {
                coreProductComponentService: "Internet",
                coreProductComponentPlans: [
                  {
                    minimumContractTerm: 0,
                    serviceType: "UFB_Naked_100-20",
                    planKey: "x",
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  const o = {
    description: "Half Price Broadband Plan for 6 Months",
    amountType: "Percentage",
    durationType: "Fixed",
    discountPercentage: 0.5,
    durationMonths: 6,
    minimumTerm: 12,
    offerQualifications: [
      {
        serviceGroupServices: [
          { service: "access", serviceType: "UFB_Naked_100-20" },
        ],
      },
    ],
  };
  const terms = "50% off for six months on a 12-month fixed term";
  assert.deepEqual(switchPromo(q, [o], { monthly: 70, discount: 10 }, terms), {
    first: 25,
    after: 60,
    annual: 510,
    months: 6,
    term: 12,
  });
  assert.equal(switchPromo(q, [], { monthly: 70, discount: 10 }, terms), null);
});

test("2degrees current broadband-only offer does not retain withdrawn electricity discount", () => {
  const bundle =
    "Power is only available when bundled with a 2degrees Broadband plan.";
  const text =
    bundle +
    " $10 off your monthly Broadband bill when Power is bundled with Broadband. $10 discount on your 2degrees Broadband Plan monthly charge.";
  assert.equal(switchPowerDiscount(text), 0);
  assert.equal(
    switchPowerDiscount(bundle + " 10% off your monthly Power bill"),
    0.1,
  );
  assert.throws(() => switchPowerDiscount(bundle), /terms missing/);
  assert.deepEqual(
    [switchRates(data, icp, 0)[0].Daily, switchRates(data, icp, 0)[0].Peak],
    [3.45, 0.299],
  );
});

test("Nau GST label applies to the invoice fee on the serviceable price card", () => {
  const source =
    'Fee per invoice: transactionFee; this.props.showGstMessage&&createElement("span",{},"Prices excluding GST."); We can service your whare"),createElement("div",{className:"address-result-cost"},createElement(Wo,{hideUpcoming:!0,showGstMessage:!0})';
  assert.equal(nauFeeGSTExclusive(source), true);
  assert.equal(
    nauFeeGSTExclusive(
      source.replace("showGstMessage:!0", "showGstMessage:!1"),
    ),
    false,
  );
  const r = nauRates(
    nau,
    icp,
    0.4,
    "weekly basis; weekly invoice fee of $0.40",
    true,
  )[0];
  assert.equal(r.WeeklyInvoiceFee, 0.46);
  assert.equal(r.WeeklyInvoiceGSTInclusive, true);
});
