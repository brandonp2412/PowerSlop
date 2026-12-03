import test from "node:test";
import assert from "node:assert/strict";
import {
  parseTensorServiceCharges,
  parseTensorHome,
  parseTensorHistoricExample,
  tensorHistoricExample,
  parseTensorCostComponents,
  tensorCostComponents,
  retainRecentConfirmedExclusions,
} from "./remaining-nine.mjs";
import {
  captureCatalogue,
  orangeCatalogue,
  sources,
  parsePauaFees,
  parsePauaCustomerCarePolicy,
  pauaCustomerCarePolicy,
  parsePauaPriicer,
  pauaPriicerURL,
  pauaPowerCompareProfile,
  parsePauaPowerCompareResults,
  parseEAICPConnection,
  pauaWholesaleCost,
  orangeCurrentEvidence,
  lodestoneEmbed,
  lodestoneTermsPage,
  vectorTransmissionMethodology,
  vectorTransmissionSchedule,
  eaICPInfo,
  toastQualification,
  lodestoneWidget,
  lodestoneWidgetFailure,
  lodestoneConnection,
  lodestoneQualification,
  parseOrangeGrowth,
  parseLodestoneBillExample,
  parseOrangePlanCatalogueGuidance,
  orangePlanCatalogueGuidance,
} from "./remaining-nine.mjs";

const fixtures = {
  "Power Edge":
    "Ethical Power packages exclusively for owners of solar systems. GET A QUOTE",
  "Aotea Energy":
    "Once we have installed your AE-1, you pay the wholesale price. Lines, metering and levies at cost.",
  "Telnet Energy":
    "Residential and commercial customers. Download application form. We discuss the offer.",
  "Lodestone Energy":
    "Check your address. Daily power allocation. Differences are settled annually.",
  "Paua to the People":
    "Pass through all costs. Every 30 minutes. Metering charges are 30c per day for Standard and 15c per day plus 0.0068c per kWh for Low User Customers. Our administration charges are 37c per day plus 1c per kWh for Standard and 3c per kWh for Low User Customers. Electricity authority levy of $0.0015 per kWh. Contact us to switch.",
  "Tensor NZ": "We supply only smart meter customers. Check our prices now.",
  "Toast Electric":
    "All prices include GST. Wellington Electricity area. Electra area. Powerco area. Orion area.",
};

for (const [name, t] of Object.entries(fixtures)) {
  test(name + " verifies evidence and fails closed", () => {
    const r = captureCatalogue(name, t, { contactOnly: true });
    assert.equal(r.Retailer, name);
    assert.ok(r.Note && r.Source.startsWith("https://"));
    assert.ok(!("Flat" in r));
    assert.throws(() => captureCatalogue(name, "website maintenance"));
  });
}

test("new Auckland Toast tariff triggers review", () =>
  assert.throws(() =>
    captureCatalogue(
      "Toast Electric",
      fixtures["Toast Electric"] + " Vector Auckland",
    ),
  ));

test("Tensor pricing link changes trigger review", () =>
  assert.throws(() =>
    captureCatalogue("Tensor NZ", fixtures["Tensor NZ"], {
      contactOnly: false,
    }),
  ));

test("Tensor numeric blog invoice is preserved as historical evidence, never current rates", () => {
  const example = parseTensorHistoricExample(
    "Tiered Pricing Plans Vs Volume Pricing Posted on May 23, 2021 Electricity charges - installation control point (ICP) 0000000000ABCD1 from 1 Jan 21 to 31 Jan 21 (31 days) Daily charge 31 days @ 33.300 cents per day $10.32 Anytime with Control 157 kWh @ 29.800 cents per kWh $46.79 Anytime with Control 6 kWh @ 30.900 cents per kWh $1.85 163 kWh Electricity Authority Levy 163 kWh @ 0.130 cent per kWh $0.21",
  );
  assert.equal(example.date, "2021-01");
  assert.equal(example.dailyCents, 33.3);
  assert.deepEqual(example.usageTiers, [
    { kWh: 157, centsPerKWh: 29.8 },
    { kWh: 6, centsPerKWh: 30.9 },
  ]);
  assert.equal(example.levyCentsPerKWh, 0.13);
  assert.equal(example.source, tensorHistoricExample);
  assert.match(example.classification, /not a current tariff/);
  assert.throws(() => parseTensorHistoricExample("No rates"));
  const result = captureCatalogue("Tensor NZ", fixtures["Tensor NZ"], {
    contactOnly: true,
    historicalExample:
      "Historical illustrative invoice only; excluded from current comparison.",
  });
  assert.equal(result.Status, "Smart meter; quote required");
  assert.match(result.Note, /Historical illustrative invoice only/);
  assert.equal(result.Rates, undefined);
});

test("Tensor published cost stack is recorded for modeled replay without inventing a retail price", () => {
  const formula = parseTensorCostComponents(
    "How Electricity Prices Work In NZ Posted on Jan. 12, 2022 The wholesale (or spot) price The (distribution) network charge The (transmission) network charge The metering costs Finally, regulatory charges and GST apply. The retailer then gets what's left over as margin.",
  );
  assert.match(formula, /wholesale spot/);
  assert.match(formula, /residual retailer margin/);
  assert.match(formula, /no Tensor-specific amounts/);
  const result = captureCatalogue("Tensor NZ", fixtures["Tensor NZ"], {
    contactOnly: true,
    costFormula: formula,
  });
  assert.equal(result.CostFormulaSource, tensorCostComponents);
  assert.match(result.Note, /no Tensor-specific amounts/);
  assert.equal(result.Rates, undefined);
  assert.throws(() => parseTensorCostComponents("The rate is $0.30/kWh"));
});

test("Ecosmart reads inclusive column, never treats partial costs as all-in", () => {
  const rows = [
    "Low User — service fee",
    "Low User — daily charge",
    "Standard User — service fee",
    "Standard User — daily charge",
    "Metering",
    "Regulatory levies",
    "Network transmission — VECT",
    "Network transmission — UNET",
  ].map((x) => [x, "2c", "2.3c", "per unit imported"]);
  const text =
    "Wholesale spot price, network losses, quote your property. Figures exclude GST.";
  const r = captureCatalogue("Ecosmart", text, { rows, url: sources.Ecosmart });
  assert.match(r.Note, /2.3c/);
  assert.ok(!("Flat" in r));
  assert.throws(() =>
    captureCatalogue("Ecosmart", text, { rows: rows.slice(1) }),
  );
});

test("Orange source evidence requires active registry entry", () => {
  const r = orangeCatalogue({
    traders: [{ name: "Orange Services", connections: 1 }],
  });
  assert.match(r.Status, /could not be verified/);
  assert.match(r.Note, /No application or contact was initiated/);
  assert.throws(() => orangeCatalogue({ traders: [] }));
});

test("EA plan-catalogue rule is retained separately and never mistaken for Orange pricing", () => {
  const rule =
    "5 Retailer to publish plan catalogue. Each retailer must publish and keep updated a plan catalogue containing the name of every generally available retail tariff plan, product identification code, structure of, and prices available under, every plan including goods and services tax (GST), if any. Plans designed for consumers with electric vehicles, solar generation or particular load profiles. A plan will not satisfy this definition if the plan is personalised to a consumer. Prices published in the plan catalogue must include GST.";
  assert.match(
    parseOrangePlanCatalogueGuidance(rule),
    /Current Electricity Authority v3\.0 guidance/,
  );
  assert.match(
    parseOrangePlanCatalogueGuidance(rule),
    /Personalised offers are excluded/,
  );
  assert.match(
    orangePlanCatalogueGuidance,
    /Improving_electricity_billing_-_Retailer_guidance/,
  );
  assert.throws(() =>
    parseOrangePlanCatalogueGuidance("Tariffs are described in the terms."),
  );
  const result = orangeCatalogue(
    { traders: [{ name: "Orange Services", connections: 1 }] },
    true,
    null,
    {
      error: "net::ERR_CERT_DATE_INVALID",
      planCatalogueGuidance: parseOrangePlanCatalogueGuidance(rule),
    },
  );
  assert.match(result.Note, /prices including GST/);
  assert.match(result.Note, /no numeric rates/);
  assert.equal(result.Rates, undefined);
});

test("failed refresh retains only recent same-ICP verified exclusions", () => {
  const prior = {
    VerifiedOn: "2026-12-02",
    Region: "Auckland",
    ICP: "ICP1",
    Catalogues: [
      {
        Retailer: "Lodestone Energy",
        Source: "https://lodestone.co.nz/join-us/",
        Status: "ICP ineligible — supply unavailable",
        Note: "Exact ICP is outside the supply area.",
        Eligibility: "excluded",
      },
    ],
  };
  const failed = {
    VerifiedOn: "2026-12-03",
    Region: "Auckland",
    ICP: "ICP1",
    Catalogues: [
      {
        Retailer: "Lodestone Energy",
        Source: sources["Lodestone Energy"],
        Status: "Refresh failed; pricing unavailable",
        Note: "Refresh failed.",
      },
    ],
  };
  const retained = retainRecentConfirmedExclusions(failed, prior).Catalogues[0];
  assert.equal(retained.Eligibility, "excluded");
  assert.match(retained.Note, /The latest refresh failed/);
  assert.equal(
    retainRecentConfirmedExclusions({ ...failed, ICP: "ICP2" }, prior)
      .Catalogues[0].Status,
    "Refresh failed; pricing unavailable",
  );
  assert.equal(
    retainRecentConfirmedExclusions(
      { ...failed, VerifiedOn: "2027-02-01" },
      prior,
    ).Catalogues[0].Status,
    "Refresh failed; pricing unavailable",
  );
  const current = {
    ...failed,
    Catalogues: [
      {
        Retailer: "Lodestone Energy",
        Source: sources["Lodestone Energy"],
        Status: "Current offer",
        Note: "New live data.",
      },
    ],
  };
  assert.equal(
    retainRecentConfirmedExclusions(current, prior).Catalogues[0].Status,
    "Current offer",
  );
});

test("Paua published fees retain cent units and unknown GST", () => {
  const f = parsePauaFees(fixtures["Paua to the People"]);
  assert.equal(f.standard.daily, 0.67);
  assert.equal(f.standard.variable, 0.0115);
  assert.ok(Math.abs(f.low.variable - 0.031568) < 1e-9);
  assert.equal(f.components.metering.standardDaily, 0.3);
  assert.equal(f.components.administration.standardPerKWh, 0.01);
  assert.equal(f.components.electricityAuthorityLevyPerKWh, 0.0015);
  assert.equal(f.gstBasis, null);
  assert.throws(() => parsePauaFees("Metering charges are 30c per day"));
});

test("Paua customer-care policy captures conditional $15 late fee separately from recurring tariff", () => {
  const text =
    "Paua to the People only offer wholesale price tariffs. We have a late payment fee of $15 per invoice but typically only apply this if you are being disconnected or your debt is being transferred to our debt collection agency. We also typically waive the late payment fees if we can agree on a payment plan with you.";
  const fee = parsePauaCustomerCarePolicy(text);
  assert.equal(
    pauaCustomerCarePolicy,
    "https://pauatothepeople.co.nz/__static/jdj5jdewjhp0bgx5uxlsstfvc2u1rnp6/Caring-for-our-customers.pdf",
  );
  assert.equal(fee.amountNZD, 15);
  assert.equal(fee.unit, "invoice");
  assert.equal(fee.gstBasis, "not stated");
  assert.equal(fee.effectiveFrom, null);
  assert.match(fee.conditions, /typically waived/);
  assert.match(fee.classification, /excluded from recurring tariff/);
  const result = captureCatalogue(
    "Paua to the People",
    fixtures["Paua to the People"],
    { pauaCustomerCareFee: fee },
  );
  assert.deepEqual(result.ConditionalFees, [fee]);
  assert.match(result.Note, /\$15\.00 late-payment fee per invoice/);
  assert.match(result.Note, /excluded from recurring cost/);
  assert.equal(
    parsePauaCustomerCarePolicy(text.replace("$15", "$12")).amountNZD,
    12,
  );
  assert.throws(() =>
    parsePauaCustomerCarePolicy(
      text.replace("typically only apply this if", "always apply this if"),
    ),
  );
  assert.throws(() =>
    parsePauaCustomerCarePolicy("No published prices or fees"),
  );
});

test("Priicer Paua formula retains its numeric ranges and Wellington-only limitation", () => {
  const source =
    "Paua to the People - Cheap As Tariff Price: New Zealand Half Hourly Wholesale Price + from 2.86 cents to 15 cents per kWh + from NZ$9.90 to NZ$51.75 per month Only serves the Wellington region";
  const p = parsePauaPriicer(source);
  assert.equal(p.VariableAdderMinNZDcPerKWh, 2.86);
  assert.equal(p.VariableAdderMaxNZDcPerKWh, 15);
  assert.equal(p.MonthlyAdderMinNZD, 9.9);
  assert.equal(p.MonthlyAdderMaxNZD, 51.75);
  assert.equal(p.Region, "Wellington");
  assert.equal(p.RegionRestricted, true);
  assert.equal(p.GSTBasis, null);
  assert.equal(p.EffectiveFrom, null);
  assert.equal(p.Source, pauaPriicerURL);
  assert.match(p.Classification, /not an official rate card or Auckland offer/);
  assert.throws(() =>
    parsePauaPriicer(source.replace("Only serves the Wellington region", "")),
  );
  assert.throws(() =>
    parsePauaPriicer(
      source.replace("2.86 cents to 15 cents", "15 cents to 2.86 cents"),
    ),
  );
  const result = captureCatalogue(
    "Paua to the People",
    fixtures["Paua to the People"],
    { pauaPriicerPricing: p },
  );
  assert.deepEqual(result.PublicRegionalPricing, p);
  assert.match(result.Note, /Wellington-only/);
  assert.match(result.Note, /GST basis and effective date are not stated/);
  assert.ok(!result.Note.includes("Auckland tariff"));
});

test("Paua public Power Compare endpoint retains empty address-free result without inferring eligibility", () => {
  const url =
    "https://mail.powercompare.co.nz/plan/search/index?f%5Bfilters%5D%5Baddons%5D%5Bgas%5D=&f%5Bfilters%5D%5Baddons%5D%5Blpg%5D=&f%5Bfilters%5D%5Baddons%5D%5Bbroadband%5D=&f%5Bfilters%5D%5Buser%5D=standard&f%5Bfilters%5D%5Bcontract%5D%5Bno_contract%5D=&f%5Bfilters%5D%5Bcontract%5D%5Bm12%5D=&f%5Bfilters%5D%5Bcontract%5D%5Bm24%5D=&f%5Bfilters%5D%5Bprovider_id%5D=16&f%5Bprice_period%5D=&f%5Bsort%5D=default&f%5Bpage%5D=0&f%5Bper_page%5D=20&f%5Baddress%5D=&f%5Busage%5D%5Bdays%5D=30&f%5Busage%5D%5Bcons%5D%5B%5D=800";
  const result = parsePauaPowerCompareResults(
    {
      meta: {
        total_count: 0,
        page_count: 0,
        current_page: 0,
        per_page: 20,
        price_period: 30,
        price_category_code: null,
      },
      data: { plans: [] },
    },
    url,
  );
  assert.equal(
    pauaPowerCompareProfile,
    "https://mail.powercompare.co.nz/company/paua-to-the-people",
  );
  assert.equal(result.TotalCount, 0);
  assert.deepEqual(result.Plans, []);
  assert.equal(result.AddressProvided, false);
  assert.equal(result.AddressMatching, "off");
  assert.equal(result.DefaultUsageKWh, 800);
  assert.equal(result.RequiresReview, false);
  assert.match(result.Classification, /not an eligibility determination/);
  const catalogue = captureCatalogue(
    "Paua to the People",
    fixtures["Paua to the People"],
    { pauaPowerCompare: result },
  );
  assert.deepEqual(catalogue.PublicComparison, result);
  assert.match(catalogue.Note, /0 plan rows/);
  assert.match(catalogue.Note, /not a Paua eligibility result/);
  assert.throws(
    () =>
      parsePauaPowerCompareResults(
        {
          meta: { total_count: 1, current_page: 0, per_page: 20 },
          data: { plans: [{ price: 1 }] },
        },
        url.replace("provider_id%5D=16", "provider_id%5D=17"),
      ),
    /provider ID changed/,
  );
  assert.throws(
    () =>
      parsePauaPowerCompareResults(
        {
          meta: { total_count: 0, current_page: 0, per_page: 20 },
          data: { plans: [] },
        },
        url.replace("address%5D=&", "address%5D=ICP123&"),
      ),
    /address-free default/,
  );
  const newRows = parsePauaPowerCompareResults(
    {
      meta: { total_count: 1, current_page: 0, per_page: 20 },
      data: { plans: [{ price: 1 }] },
    },
    url,
  );
  assert.equal(newRows.RequiresReview, true);
  assert.deepEqual(newRows.Plans, [{ price: 1 }]);
});

test("Paua requires the retailer GXP share that Vector derives from private ICP-level EIEP data", () => {
  assert.equal(
    vectorTransmissionMethodology,
    "https://media.vector.co.nz/production/documents/2026electricitydistributionpricingmethodology.pdf",
  );
  assert.equal(
    vectorTransmissionSchedule,
    "https://media.vector.co.nz/production/documents/electricitypricescheduleseffectivefrom1april2026.pdf",
  );
  const result = captureCatalogue(
    "Paua to the People",
    fixtures["Paua to the People"],
  );
  assert.equal(result.TransmissionMethodology, vectorTransmissionMethodology);
  assert.equal(result.TransmissionSchedule, vectorTransmissionSchedule);
  assert.match(
    result.Note,
    /historic retailer ICP-level EIEP1\/EIEP3 volumes \(year to September 2024\)/,
  );
  assert.match(result.Note, /publishes no Paua share/);
});

test("EA public ICP lookup provides exact Vector price category without exposing address details", () => {
  const source =
    "ICP number 0000000000ZZ999 Status Active Network participant UNET - Vector Limited POC ALB1101 Distributor price category code WRHSC Distributor loss category code VECW1";
  const r = parseEAICPConnection(source, "0000000000ZZ999");
  assert.equal(eaICPInfo, "https://www.ea.govt.nz/your-power/your-meter/icp/");
  assert.deepEqual(r, {
    ICP: "0000000000ZZ999",
    Network: "UNET",
    POC: "ALB1101",
    PriceCategory: "WRHSC",
    LossCategory: "VECW1",
    Source: eaICPInfo,
  });
  assert.throws(
    () => parseEAICPConnection(source, "000000000000000"),
    /identity/,
  );
  assert.throws(
    () => parseEAICPConnection(source.replace("WRHSC", ""), "0000000000ZZ999"),
    /metadata incomplete/,
  );
});

test("Paua includes live category-specific Vector distribution charges as a partial component", () => {
  const VectorDistribution = {
    Category: "WRHSC",
    Daily: 1.922,
    OffPeak: 0,
    Peak: 0.1047,
    LossCategory: "VECW1",
    LossFactor: 1.0659,
    Effective: "2026-04-01",
    Source:
      "https://media.vector.co.nz/production/documents/electricitypricescheduleseffectivefrom1april2026.pdf",
  };
  const r = captureCatalogue(
    "Paua to the People",
    fixtures["Paua to the People"],
    { vectorDistribution: VectorDistribution },
  );
  assert.deepEqual(r.VectorDistribution, VectorDistribution);
  assert.match(r.Note, /category WRHSC and loss factor 1\.0659/);
  assert.match(r.Note, /not an all-in tariff/i);
  assert.match(r.Note, /Paua share/);
});

test("Tensor retains every published GST-inclusive service fee with its 2022 effective date", () => {
  const rows = [
    ["Smart meter reconnection / disconnection", "$25"],
    [
      "After hours smart meter reconnection (weekdays 9pm-7am + weekends/public holidays)",
      "$55",
    ],
    ["On site reconnection / disconnection", "$80"],
    [
      "After hours on-site reconnection / disconnection (weekdays 4pm-8am + weekends/public holidays)",
      "$130",
    ],
    ["Site visit", "$105"],
    ["Meter accuracy test", "$245"],
    ["Meter configuration change (remote)", "$25"],
    ["Meter configuration change (manual)", "$155"],
    ["Meter relocation / replacement", "$155"],
    ["Manual certified meter read", "$140"],
    ["Permanent disconnection", "$140"],
  ];
  const fees = parseTensorServiceCharges(rows);
  assert.equal(fees.length, 11);
  assert.equal(fees[0].amount, 25);
  assert.equal(fees[0].effectiveFrom, "2022-01-01");
  assert.ok(fees.every((x) => x.gstInclusive));
  assert.throws(() => parseTensorServiceCharges(rows.slice(1)), /list changed/);
});

test("Tensor residential online-quote CTAs are tracked and fail closed on route or rate changes", () => {
  const evidence = parseTensorHome({
    text: "Let's see what residential prices we can get for you. Get your online quote today.",
    links: [
      { text: "Join us now", href: "https://www.tensor.co.nz/contact/" },
      { text: "Start Now", href: "https://www.tensor.co.nz/contact/" },
    ],
  });
  assert.match(evidence, /both lead to \/contact\//);
  assert.throws(
    () =>
      parseTensorHome({
        text: "Residential prices. Get your online quote today.",
        links: [
          { text: "Join us now", href: "https://www.tensor.co.nz/join/" },
        ],
      }),
    /CTA route changed/,
  );
  assert.throws(
    () =>
      parseTensorHome({
        text: "Residential prices: $0.20/kWh Get your online quote today.",
        links: [
          { text: "Join us now", href: "https://www.tensor.co.nz/contact/" },
          { text: "Start Now", href: "https://www.tensor.co.nz/contact/" },
        ],
      }),
    /numeric residential rate/,
  );
});

test("wholesale calculation enforces full interval grid and separate GST bases", () => {
  const fees = parsePauaFees(fixtures["Paua to the People"]);
  const date = "2026-12-01";
  const intervals = Array.from({ length: 48 }, (_, i) => ({
    date,
    period: i + 1,
    kWh: i === 0 ? 2 : 0,
    spot: -100,
    networkRate: 0.05,
    transmissionRate: 0.03,
  }));
  const inputs = {
    fees,
    userType: "standard",
    dates: [date],
    networkDaily: 2,
    lossFactor: 1.05,
    feesGSTInclusive: true,
    intervals,
  };
  assert.ok(
    Math.abs(
      pauaWholesaleCost(inputs) -
        (0.67 + 2 * 1.15 + 2 * ((-0.105 + 0.05 + 0.03) * 1.15 + 0.0115)),
    ) < 1e-9,
  );
  assert.throws(() => pauaWholesaleCost({ ...inputs, feesGSTInclusive: null }));
  assert.throws(() =>
    pauaWholesaleCost({ ...inputs, intervals: intervals.slice(1) }),
  );
  assert.throws(() =>
    pauaWholesaleCost({
      ...inputs,
      intervals: intervals.map((x) => ({ ...x, transmissionRate: null })),
    }),
  );
  assert.throws(() =>
    pauaWholesaleCost({ ...inputs, intervals: [...intervals, intervals[0]] }),
  );
});

test("current Orange regulator record is independent of enrolment", () => {
  assert.ok(
    orangeCurrentEvidence(
      "Orange Services Limited ORSL\nElectricity retailer\nRegistration date:20 June 2017",
    ),
  );
  assert.ok(
    orangeCurrentEvidence(
      "Orange Services Limited ORSL\nhttps://smartorange.co.nz\nElectricity retailer\nRegistration date:20 June 2017",
    ),
  );
});

test("Lodestone identifies only the observed public page embed", () => {
  assert.ok(
    lodestoneEmbed(
      "https://creatorapp.zohopublic.com.au/tceana_lodestoneenergy/lodestone-signup/page-embed/SignUp_Page/public",
    ),
  );
  assert.ok(
    !lodestoneEmbed(
      "https://example.com/tceana_lodestoneenergy/lodestone-signup/page-embed/SignUp_Page/public",
    ),
  );
});

test("Lodestone initial widget failure is recorded without entering ICP flow", () => {
  const failure =
    "Let's get started Do you need power for your: Home Business or Farm Saving Please wait while we save your form Submission failed Try again";
  assert.match(lodestoneWidgetFailure(failure), /initial load/);
  assert.equal(
    lodestoneWidgetFailure("Let's get started Do you need power for your Home"),
    "",
  );
  const result = captureCatalogue(
    "Lodestone Energy",
    fixtures["Lodestone Energy"],
    {
      embedObserved: true,
      qualificationError: lodestoneWidgetFailure(failure),
    },
  );
  assert.match(result.Note, /Submission failed/);
  assert.match(result.Note, /No applicable Daily Charge or Carry Over Rates/);
});

test("Lodestone current terms route is separate from its public numerical pricing fields", () => {
  assert.equal(lodestoneTermsPage, "https://lodestone.co.nz/terms/");
  const result = captureCatalogue(
    "Lodestone Energy",
    fixtures["Lodestone Energy"],
    {
      termsSource:
        "https://lodestone.co.nz/wp-content/uploads/2026/08/EASY-Plan-Terms-and-Conditions.pdf",
    },
  );
  assert.match(
    result.Note,
    /Daily Charge and Carry Over Rates are in Pricing Information provided when joining/,
  );
  assert.match(
    result.Note,
    /No applicable Daily Charge or Carry Over Rates are publicly displayed/,
  );
});

test("Lodestone bill guide example is numeric but explicitly illustrative", () => {
  const result = parseLodestoneBillExample(
    "Annual Allocation For example: 10,000 kWh per year Daily Allocation For example: 30 kWh per day Your Fixed Daily Plan Charge For example: $9.00 per day",
  );
  assert.deepEqual(
    [
      result.annualAllocationKWh,
      result.dailyAllocationKWh,
      result.fixedDailyChargeNZD,
    ],
    [10000, 30, 9],
  );
  assert.match(result.classification, /Illustrative example only/);
  assert.throws(() => parseLodestoneBillExample("No published example"));
});

test("Toast excludes only exact ICP with explicit supply refusal", () => {
  const refusal =
    "Unfortunately we don’t supply electricity to your address right now.";
  assert.equal(toastQualification(refusal, true), "excluded");
  assert.throws(() => toastQualification(refusal, false));
  assert.throws(() => toastQualification("No address results", true));
  const r = captureCatalogue("Toast Electric", fixtures["Toast Electric"], {
    qualification: "excluded",
  });
  assert.match(r.Status, /ICP ineligible/);
  assert.equal(r.Source, "https://signup.toastelectric.nz/");
});

test("Lodestone excludes only confirmed ICP and explicit area refusal", () => {
  const connection = lodestoneConnection(
    {
      results: [
        {
          ICPIdentifier: "test",
          Network: { NetworkParticipantID: "UNET", POC: "ALB1101" },
          Metering: {
            InstallationInformation: [
              { ComponentInformation: [{ AMIFlag: true }] },
            ],
          },
        },
      ],
    },
    "test",
  );
  assert.deepEqual(connection, { network: "UNET", poc: "ALB1101", ami: true });
  assert.throws(() => lodestoneConnection({ results: [] }, "test"));
  assert.equal(
    lodestoneQualification(
      "We're not servicing your area yet. You are outside the area we currently supply.",
      connection,
    ),
    "excluded",
  );
  assert.throws(() => lodestoneQualification("No rates available", connection));
  assert.ok(
    lodestoneWidget("https://widget.sigmacdncontent.com.au/index.html"),
  );
  assert.ok(
    !lodestoneWidget("https://sigmacdncontent.com.au.example.org/index.html"),
  );
  const excluded = captureCatalogue(
    "Lodestone Energy",
    fixtures["Lodestone Energy"],
    {
      qualification: "excluded",
      publicPricingExample: { fixedDailyChargeNZD: 9 },
    },
  );
  assert.match(excluded.Status, /ICP ineligible/);
  assert.equal(excluded.Eligibility, "excluded");
  assert.equal(excluded.PublicPricingExample.fixedDailyChargeNZD, 9);
});

test("Orange net change does not imply no switches or current closure", () => {
  const row = [
    "01/11/2025",
    "31/10/2026",
    "NZ",
    "New Zealand",
    "ORSL",
    "Orange Services",
    "2",
    "2",
    "0",
    "0.00",
  ];
  const growth = parseOrangeGrowth([row]);
  assert.equal(growth.change, 0);
  assert.match(
    orangeCatalogue(
      { traders: [{ name: "Orange Services", connections: 1 }] },
      true,
      growth,
    ).Note,
    /2 → 2/,
  );
  assert.throws(() => parseOrangeGrowth([[...row.slice(0, 8), "1", "0.00"]]));
});

test("Orange refresh treats its newly found but certificate-invalid website as unresolved, not no tariff", () => {
  const r = orangeCatalogue(
    { traders: [{ name: "Orange Services", connections: 1 }] },
    true,
    null,
    { error: "net::ERR_CERT_DATE_INVALID" },
  );
  assert.match(r.Source, /https:\/\/smartorange\.co\.nz\//);
  assert.match(r.Status, /could not be verified/);
  assert.match(r.Note, /ERR_CERT_DATE_INVALID/);
  assert.match(r.Note, /Search-indexed/);
  assert.doesNotMatch(r.Note, /no website/);
});
