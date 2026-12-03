import { tradingPeriods, parseVector } from "./wholesale-six.mjs";
import { spawnSync } from "node:child_process";

// Read-only eligibility and tariff catalogue adapters. Never submit enrolment.
export const sources = {
  "Power Edge": "https://poweredge.nz/join-power-edge/",
  "Aotea Energy": "https://www.aoteaenergy.com/power-plan",
  Ecosmart: "https://www.ecosmart.co.nz/legal/rates/",
  "Telnet Energy": "https://www.telnetnz.co.nz/en/energy/",
  "Lodestone Energy": "https://lodestone.co.nz/",
  "Paua to the People": "https://pauatothepeople.co.nz/electricity/",
  "Tensor NZ": "https://www.tensor.co.nz/prices/",
  "Toast Electric": "https://www.toastelectric.nz/electricity-pricing",
  "Orange Services": "https://smartorange.co.nz/",
};

export const orangeRegistry =
  "https://www.emi.ea.govt.nz/Retail/Reports/R_MSS_C";

export const orangeSite = "https://smartorange.co.nz/";

export const orangeAbout = "https://smartorange.co.nz/about.html";

export const orangeContact = "https://smartorange.co.nz/contact.html";

export const orangePlanCatalogueGuidance =
  "https://www.ea.govt.nz/documents/10251/Improving_electricity_billing_-_Retailer_guidance_version_3.0.pdf";

export const pauaPriicerURL =
  "https://priicer.com/plans/99779892-cc2a-4e36-9e1f-3e0a8fbddd0d";

export const pauaCustomerCarePolicy =
  "https://pauatothepeople.co.nz/__static/jdj5jdewjhp0bgx5uxlsstfvc2u1rnp6/Caring-for-our-customers.pdf";

export const pauaPowerCompareProfile =
  "https://mail.powercompare.co.nz/company/paua-to-the-people";

export const participantRegister = "https://register.ea.govt.nz/";

export const lodestoneJoin = "https://lodestone.co.nz/join-us/";

export const lodestoneTermsPage = "https://lodestone.co.nz/terms/";

export const vectorTransmissionMethodology =
  "https://media.vector.co.nz/production/documents/2026electricitydistributionpricingmethodology.pdf";

export const vectorTransmissionSchedule =
  "https://media.vector.co.nz/production/documents/electricitypricescheduleseffectivefrom1april2026.pdf";

export const eaICPInfo = "https://www.ea.govt.nz/your-power/your-meter/icp/";

export const vectorDistributionIndex =
  "https://www.vector.co.nz/our-services/electricity/electricity-pricing";

export const toastSignup = "https://signup.toastelectric.nz/";

export const tensorTerms = "https://www.tensor.co.nz/legals/terms/";

export const tensorHome = "https://www.tensor.co.nz/home/";

export const tensorContact = "https://www.tensor.co.nz/contact/";

export const tensorHistoricExample =
  "https://www.tensor.co.nz/blog/tiered-pricing-plans-vs-volume-pricing/";

export const tensorCostComponents =
  "https://www.tensor.co.nz/blog/how-electricity-prices-work-in-nz/";

export function retainRecentConfirmedExclusions(current, previous) {
  if (
    !current ||
    !previous ||
    current.Region !== "Auckland" ||
    previous.Region !== "Auckland" ||
    !current.ICP ||
    current.ICP !== previous.ICP
  ) {
    return current;
  }
  const now = Date.parse(`${current.VerifiedOn}T00:00:00Z`),
    before = Date.parse(`${previous.VerifiedOn}T00:00:00Z`);
  if (
    !Number.isFinite(now) ||
    !Number.isFinite(before) ||
    before > now ||
    now - before > 31 * 86400000
  ) {
    return current;
  }
  const old = new Map(
    (previous.Catalogues ?? [])
      .filter((x) => x?.Eligibility === "excluded")
      .map((x) => [x.Retailer, x]),
  );
  return {
    ...current,
    Catalogues: (current.Catalogues ?? []).map((item) => {
      if (!String(item.Status ?? "").startsWith("Refresh failed")) {
        return item;
      }
      const prior = old.get(item.Retailer);
      if (!prior) {
        return item;
      }
      return {
        ...prior,
        Note:
          prior.Note +
          " The latest refresh failed. The recent exclusion still applies to this ICP until it can be checked again.",
      };
    }),
  };
}

export function parseTensorHome(data) {
  const text = String(data?.text ?? "");
  if (!/residential prices[\s\S]{0,100}online quote/i.test(text)) {
    throw Error("Tensor residential landing-page quote wording changed");
  }
  const links = data?.links ?? [];
  const quoteLinks = links.filter((x) =>
    /^(?:join us now|start now)$/i.test(x.text),
  );
  if (
    quoteLinks.length !== 2 ||
    quoteLinks.some(
      (x) =>
        new URL(x.href).origin !== "https://www.tensor.co.nz" ||
        new URL(x.href).pathname !== "/contact/",
    )
  ) {
    throw Error("Tensor residential quote CTA route changed");
  }
  if (/\$\s*\d|\d+(?:\.\d+)?\s*(?:c|¢)\s*\/\s*kWh|daily charge/i.test(text)) {
    throw Error(
      "New Tensor numeric residential rate detected; adapter review required",
    );
  }
  return "Residential home page says “online quote” but its Join us now and Start Now links both lead to /contact/; no numeric residential rate is displayed.";
}

export function parseTensorHistoricExample(text) {
  const t = String(text ?? "").replace(/\s+/g, " ");
  if (
    !/Posted on May 23, 2021/i.test(t) ||
    !/from 1 Jan 21 to 31 Jan 21/i.test(t)
  ) {
    throw Error("Tensor historic example date changed");
  }
  const daily = t.match(/Daily charge 31 days @ ([\d.]+) cents per day/i);
  const usage = [...t.matchAll(/(\d+) kWh @ ([\d.]+) cents per kWh/g)];
  const levy = t.match(
    /Electricity Authority Levy 163 kWh @ ([\d.]+) cent per kWh/i,
  );
  if (
    !daily ||
    usage.length !== 2 ||
    usage[0][1] !== "157" ||
    usage[1][1] !== "6" ||
    !levy
  ) {
    throw Error("Tensor historic invoice example changed");
  }
  const values = [daily[1], usage[0][2], usage[1][2], levy[1]].map(Number);
  if (values.some((x) => !Number.isFinite(x) || x < 0)) {
    throw Error("Invalid Tensor historic example value");
  }
  return {
    date: "2021-01",
    dailyCents: values[0],
    usageTiers: [
      { kWh: 157, centsPerKWh: values[1] },
      { kWh: 6, centsPerKWh: values[2] },
    ],
    levyCentsPerKWh: values[3],
    source: tensorHistoricExample,
    classification:
      "Historical illustrative invoice; not a current tariff and excluded from current-price comparison",
  };
}

export function parseTensorCostComponents(text) {
  const t = String(text ?? "").replace(/\s+/g, " ");
  if (
    !/Posted on Jan\. 12, 2022/i.test(t) ||
    !/The wholesale \(or spot\) price/i.test(t) ||
    !/The \(distribution\) network charge/i.test(t) ||
    !/The \(transmission\) network charge/i.test(t) ||
    !/The metering costs/i.test(t) ||
    !/regulatory charges/i.test(t) ||
    !/retailer then gets what[’']s left over/i.test(t)
  ) {
    throw Error("Tensor cost-component explainer changed");
  }
  return "Tensor explainer (12 Jan 2022) describes wholesale spot, distribution, transmission, metering, regulatory charges/GST and residual retailer margin, but gives no Tensor-specific amounts.";
}

// The pricing page does not state whether these numbers include GST. Preserve
// the quoted units, especially the unusually small low-user metering rate.
export function parsePauaFees(text) {
  const t = clean(text);
  const meter = t.match(
    /Metering charges are ([\d.]+)c per day for Standard and ([\d.]+)c per day plus ([\d.]+)c per kWh for Low User Customers/i,
  );
  const admin = t.match(
    /Our administration charges are ([\d.]+)c per day plus ([\d.]+)c per kWh for Standard and ([\d.]+)c per kWh for Low User Customers/i,
  );
  const levy = t.match(/electricity authority levy of \$([\d.]+) per kWh/i);
  if (!meter || !admin || !levy) {
    throw Error("Missing complete published Paua fee components");
  }
  const n = (a) => a.slice(1).map(Number);
  const [sm, lm, lv] = n(meter),
    [sa, sv, la] = n(admin),
    [el] = n(levy);
  if ([sm, lm, lv, sa, sv, la, el].some((x) => !Number.isFinite(x) || x < 0)) {
    throw Error("Invalid Paua fee");
  }
  return {
    standard: { daily: (sm + sa) / 100, variable: sv / 100 + el },
    low: { daily: lm / 100, variable: (lv + la) / 100 + el },
    components: {
      metering: {
        standardDaily: sm / 100,
        lowDaily: lm / 100,
        lowUserPerKWh: lv / 100,
      },
      administration: {
        standardDaily: sa / 100,
        standardPerKWh: sv / 100,
        lowUserPerKWh: la / 100,
      },
      electricityAuthorityLevyPerKWh: el,
    },
    gstBasis: null,
  };
}

export function parsePauaCustomerCarePolicy(text) {
  const t = clean(text);
  requireEvidence(
    t,
    /Paua to the People only offer wholesale price tariffs/i,
    /late payment fee of \$([\d.]+) per invoice/i,
    /typically only apply this if you are being disconnected or your debt is being transferred to our debt collection agency/i,
    /typically waive the late payment fees if we can agree on a payment plan/i,
  );
  const amount = Number(
    t.match(/late payment fee of \$([\d.]+) per invoice/i)?.[1],
  );
  if (!Number.isFinite(amount) || amount < 0) {
    throw Error("Invalid Paua customer-care fee");
  }
  return {
    service: "Late payment fee",
    amountNZD: amount,
    unit: "invoice",
    gstBasis: "not stated",
    effectiveFrom: null,
    conditions:
      "Typically applied only when being disconnected or debt is transferred to debt collection; typically waived if a payment plan is agreed.",
    source: pauaCustomerCarePolicy,
    classification:
      "Conditional ancillary fee; excluded from recurring tariff comparison",
  };
}

// Priicer publishes a Wellington-only third-party description of Paua's
// formula. Preserve its numeric range and region/GST uncertainty separately
// from Paua's official Auckland components; it is not an Auckland tariff.
export function parsePauaPriicer(text) {
  const t = clean(text);
  requireEvidence(
    t,
    /Paua to the People - Cheap As Tariff/i,
    /Price:\s*New Zealand Half Hourly Wholesale Price\s*\+ from ([\d.]+) cents to ([\d.]+) cents per kWh\s*\+ from NZ\$([\d.]+) to NZ\$([\d.]+) per month/i,
    /Only serves the Wellington region/i,
  );
  const m = t.match(
    /Price:\s*New Zealand Half Hourly Wholesale Price\s*\+ from ([\d.]+) cents to ([\d.]+) cents per kWh\s*\+ from NZ\$([\d.]+) to NZ\$([\d.]+) per month/i,
  );
  const [variableMin, variableMax, monthlyMin, monthlyMax] = m
    .slice(1)
    .map(Number);
  if (
    ![variableMin, variableMax, monthlyMin, monthlyMax].every(
      Number.isFinite,
    ) ||
    variableMin < 0 ||
    variableMax < variableMin ||
    monthlyMin < 0 ||
    monthlyMax < monthlyMin
  ) {
    throw Error("Invalid Priicer Paua range");
  }
  return {
    Plan: "Paua to the People - Cheap As Tariff",
    WholesaleBasis: "New Zealand Half Hourly Wholesale Price",
    VariableAdderMinNZDcPerKWh: variableMin,
    VariableAdderMaxNZDcPerKWh: variableMax,
    MonthlyAdderMinNZD: monthlyMin,
    MonthlyAdderMaxNZD: monthlyMax,
    Region: "Wellington",
    RegionRestricted: true,
    GSTBasis: null,
    EffectiveFrom: null,
    Source: pauaPriicerURL,
    Classification:
      "Third-party regional formula; not an official rate card or Auckland offer",
  };
}

// The public Power Compare profile fires this address-free GET. Keep it
// separate from Paua's tariff: address matching is disabled and an empty
// result cannot establish either supply eligibility or a retail price.
export function parsePauaPowerCompareResults(payload, requestURL) {
  const body = typeof payload === "string" ? JSON.parse(payload) : payload;
  const url = new URL(requestURL);
  const providerID = url.searchParams.get("f[filters][provider_id]");
  if (
    url.origin !== "https://mail.powercompare.co.nz" ||
    url.pathname !== "/plan/search/index" ||
    providerID !== "16"
  ) {
    throw Error("Paua public comparison endpoint or provider ID changed");
  }
  if (
    url.searchParams.get("f[address]") !== "" ||
    url.searchParams.get("f[usage][days]") !== "30" ||
    url.searchParams.getAll("f[usage][cons][]")[0] !== "800"
  ) {
    throw Error(
      "Paua public comparison query is no longer the address-free default",
    );
  }
  const meta = body?.meta,
    plans = body?.data?.plans;
  if (
    !Number.isSafeInteger(meta?.total_count) ||
    meta.total_count < 0 ||
    !Array.isArray(plans) ||
    !Number.isSafeInteger(meta?.current_page) ||
    !Number.isSafeInteger(meta?.per_page)
  ) {
    throw Error("Paua public comparison response schema changed");
  }
  return {
    Source: pauaPowerCompareProfile,
    QueryURL: requestURL,
    ProviderID: 16,
    AddressProvided: false,
    AddressMatching: "off",
    DefaultUsageKWh: 800,
    PeriodDays: 30,
    TotalCount: meta.total_count,
    CurrentPage: meta.current_page,
    PerPage: meta.per_page,
    Plans: plans,
    RequiresReview: plans.length > 0,
    Classification: plans.length
      ? "Third-party public comparison rows; not an official Paua tariff and require pricing-schema review"
      : "Third-party address-free lookup returned no Paua plan rows; not an eligibility determination",
  };
}

export function parseEAICPConnection(text, icp) {
  const t = String(text ?? "").replace(/\s+/g, " ");
  if (
    !/^[A-Z0-9]+$/.test(icp) ||
    !t.includes("ICP number " + icp) ||
    !/Status\s+Active\b/i.test(t)
  ) {
    throw Error("EA public ICP identity or active status missing");
  }
  const network = t.match(
    /Network participant\s+([A-Z0-9]+)\s*-\s*Vector Limited/i,
  )?.[1];
  const poc = t.match(/\bPOC\s+([A-Z0-9]+)\b/i)?.[1];
  const category = t.match(
    /Distributor price category code\s+([A-Z0-9]+)\b/i,
  )?.[1];
  const lossCategory = t.match(
    /Distributor loss category code\s+([A-Z0-9]+)\b/i,
  )?.[1];
  if (
    network !== "UNET" ||
    !poc ||
    !/^(?:WR|AR)H[LS][CUD]$/.test(category ?? "") ||
    !/^VEC[AW]\d$/.test(lossCategory ?? "")
  ) {
    throw Error("EA public ICP Vector pricing metadata incomplete");
  }
  return {
    ICP: icp,
    Network: network,
    POC: poc,
    PriceCategory: category,
    LossCategory: lossCategory,
    Source: eaICPInfo,
  };
}

export function parseLodestoneBillExample(text) {
  const t = clean(text);
  const annual = t.match(
    /Annual Allocation[\s\S]{0,180}?([\d,]+)\s*kWh per year/i,
  );
  const daily = t.match(
    /Daily Allocation[\s\S]{0,180}?([\d.]+)\s*kWh per day/i,
  );
  const charge = t.match(
    /Your Fixed Daily Plan Charge[\s\S]{0,240}?\$([\d.]+)\s*per day/i,
  );
  if (!annual || !daily || !charge) {
    throw Error("Lodestone public illustrative bill example changed");
  }
  const result = {
    annualAllocationKWh: Number(annual[1].replaceAll(",", "")),
    dailyAllocationKWh: Number(daily[1]),
    fixedDailyChargeNZD: Number(charge[1]),
    source: "https://lodestone.co.nz/your-bill/",
    classification:
      "Illustrative example only; not an applicable quoted tariff",
  };
  if (
    Object.values(result).some(
      (x) => typeof x === "number" && (!Number.isFinite(x) || x <= 0),
    )
  ) {
    throw Error("Invalid Lodestone bill example");
  }
  return result;
}

export async function liveVectorDistributionForICP(page, icp, asOf) {
  if (typeof icp !== "string" || !icp.trim()) {
    throw Error("Missing configured ICP for public network lookup");
  }
  const context = await page.context().browser().newContext();

  try {
    const lookup = await context.newPage();
    await lookup.goto(eaICPInfo, {
      waitUntil: "domcontentloaded",
      timeout: 22000,
    });
    await lookup.locator("input[name=icp]").fill(icp, { timeout: 7000 });
    await lookup
      .getByRole("button", { name: "Submit", exact: true })
      .click({ timeout: 7000 });
    await lookup
      .getByText("Your connection", { exact: true })
      .waitFor({ timeout: 15000 });
    await lookup
      .getByText("Show all connection information", { exact: true })
      .click({ timeout: 7000 });
    await lookup
      .getByText("Distributor price category code", { exact: false })
      .waitFor({ timeout: 10000 });
    const connection = parseEAICPConnection(
      await lookup.locator("main").innerText(),
      icp,
    );
    await lookup.goto(vectorDistributionIndex, {
      waitUntil: "domcontentloaded",
      timeout: 22000,
    });
    const source = await lookup.evaluate(
      () =>
        [...document.links].find((a) =>
          /electricitypricescheduleseffectivefrom1april\d{4}\.pdf/i.test(
            a.href,
          ),
        )?.href,
    );
    if (!source || new URL(source).hostname !== "media.vector.co.nz") {
      throw Error("Current public Vector distribution schedule missing");
    }
    const response = await lookup.request.get(source, { timeout: 20000 });
    if (!response.ok()) {
      throw Error("Vector schedule HTTP " + response.status());
    }
    const pdf = spawnSync(
      "uv",
      [
        "run",
        "--offline",
        "--no-project",
        "--with",
        "pypdf",
        "python",
        "-c",
        "import sys,io,json; from pypdf import PdfReader; print(json.dumps([p.extract_text() for p in PdfReader(io.BytesIO(sys.stdin.buffer.read())).pages]))",
      ],
      {
        input: await response.body(),
        encoding: "utf8",
        timeout: 25000,
        maxBuffer: 4000000,
      },
    );
    if (pdf.status !== 0) {
      throw Error("Vector schedule PDF extraction failed");
    }
    const distribution = parseVector(
      JSON.parse(pdf.stdout),
      connection.PriceCategory,
      connection.Network,
      asOf,
    );
    return {
      ...distribution,
      ConnectionSource: connection.Source,
      Source: source,
    };
  } finally {
    await context.close();
  }
}

export function parseTensorServiceCharges(rows) {
  const parsed = (rows ?? []).map((row) => {
    if (
      !Array.isArray(row) ||
      row.length < 2 ||
      !/^\$\d+(?:\.\d{2})?$/.test(row.at(-1))
    ) {
      throw Error("Invalid Tensor service charge row");
    }
    return {
      service: row.slice(0, -1).join(" ").replace(/\s+/g, " ").trim(),
      amount: Number(row.at(-1).slice(1)),
      currency: "NZD",
      gstInclusive: true,
      effectiveFrom: "2022-01-01",
    };
  });
  const expected = [
    "Smart meter reconnection / disconnection",
    "After hours smart meter reconnection (weekdays 9pm-7am + weekends/public holidays)",
    "On site reconnection / disconnection",
    "After hours on-site reconnection / disconnection (weekdays 4pm-8am + weekends/public holidays)",
    "Site visit",
    "Meter accuracy test",
    "Meter configuration change (remote)",
    "Meter configuration change (manual)",
    "Meter relocation / replacement",
    "Manual certified meter read",
    "Permanent disconnection",
  ];
  if (
    parsed.length !== expected.length ||
    expected.some((name) => !parsed.some((r) => r.service === name)) ||
    new Set(parsed.map((r) => r.service)).size !== expected.length
  ) {
    throw Error("Tensor published service charge list changed");
  }
  return parsed;
}

// Spot prices are NZD/MWh; distribution/transmission are ex-GST NZD/kWh.
// Retailer-published fee GST basis must be explicitly confirmed separately.
// An exact daily interval grid is required; this is a historical replay,
// not a future-price forecast.
export function pauaWholesaleCost({
  fees,
  userType,
  dates,
  intervals,
  networkDaily,
  lossFactor,
  feesGSTInclusive,
}) {
  if (
    !["standard", "low"].includes(userType) ||
    !Array.isArray(dates) ||
    !dates.length ||
    typeof feesGSTInclusive !== "boolean" ||
    !Number.isFinite(networkDaily) ||
    networkDaily < 0 ||
    !Number.isFinite(lossFactor) ||
    lossFactor < 1 ||
    !Array.isArray(intervals)
  ) {
    throw Error("Incomplete wholesale inputs");
  }
  const fee = fees?.[userType];
  if (
    !fee ||
    ![fee.daily, fee.variable].every((x) => Number.isFinite(x) && x >= 0)
  ) {
    throw Error("Missing fees");
  }
  const expected = new Map(dates.map((d) => [d, tradingPeriods(d)]));
  if (
    expected.size !== dates.length ||
    dates.some(
      (d, i) => i && Date.parse(d) - Date.parse(dates[i - 1]) !== 86400000,
    )
  ) {
    throw Error("Noncontiguous dates");
  }
  const seen = new Set(),
    feeGST = feesGSTInclusive ? 1 : 1.15;
  let total = dates.length * (fee.daily * feeGST + networkDaily * 1.15);

  for (const {
    date,
    period,
    kWh,
    spot,
    networkRate,
    transmissionRate,
  } of intervals) {
    const key = date + ":" + period;
    if (
      !expected.has(date) ||
      !Number.isInteger(period) ||
      period < 1 ||
      period > expected.get(date) ||
      seen.has(key) ||
      ![kWh, spot, networkRate, transmissionRate].every(Number.isFinite) ||
      kWh < 0 ||
      networkRate < 0 ||
      transmissionRate < 0
    ) {
      throw Error("Invalid interval");
    }
    seen.add(key);
    total +=
      kWh *
      (((spot / 1000) * lossFactor + networkRate + transmissionRate) * 1.15 +
        fee.variable * feeGST);
  }

  if (seen.size !== [...expected.values()].reduce((a, b) => a + b, 0)) {
    throw Error("Incomplete actual interval grid");
  }
  return total;
}

export const orangeGrowth =
  "https://www.emi.ea.govt.nz/Retail/Reports/R1V2QQ?MarketSegment=All&RegionType=NZ&RetailEntity=RPC&Show=Percent";

export function parseOrangeGrowth(rows) {
  const matching = rows.filter(
    (r) => r[2] === "NZ" && r[4] === "ORSL" && r[5] === "Orange Services",
  );
  if (matching.length !== 1) {
    throw Error("Orange growth record not unique");
  }
  const [start, end, , , , , a, b, c] = matching[0];
  if (
    ![start, end].every((x) => /^\d{2}\/\d{2}\/\d{4}$/.test(x)) ||
    ![a, b, c].every((x) => /^-?\d+$/.test(x)) ||
    Number(a) < 0 ||
    Number(b) < 0 ||
    Number(b) - Number(a) !== Number(c)
  ) {
    throw Error("Invalid Orange growth record");
  }
  return {
    start,
    end,
    initial: Number(a),
    current: Number(b),
    change: Number(c),
  };
}

export function orangeCurrentEvidence(text) {
  const match = text.match(
    /Orange Services Limited ORSL[\s\S]*?Registration date:[^\n]*/i,
  );
  if (!match || !/Electricity retailer/i.test(match[0])) {
    throw Error("Orange participant record not verified");
  }
  return true;
}

export function parseOrangePlanCatalogueGuidance(text) {
  const normalized = String(text).replace(/\s+/g, " ");
  if (
    !/5\s+Retailer to publish plan catalogue/i.test(normalized) ||
    !/Each retailer must publish and keep updated a plan catalogue/i.test(
      normalized,
    ) ||
    !/structure of, and prices available under, every plan/i.test(normalized) ||
    !/Prices published in the plan catalogue must include GST/i.test(
      normalized,
    ) ||
    !/plans designed for consumers with electric vehicles, solar generation or particular load profiles/i.test(
      normalized,
    ) ||
    !/plan will not satisfy this definition if the plan is personalised to a consumer/i.test(
      normalized,
    )
  ) {
    throw Error("EA v3 plan-catalogue guidance evidence changed");
  }
  return "Current Electricity Authority v3.0 guidance for Code clause 11A.17 says retailers must publish and keep updated a free plan catalogue listing generally available plans, product codes, plan structures and prices including GST. This includes plans for customers with electric vehicles, solar generation or particular load profiles. Personalised offers are excluded. The guidance gives no Orange prices. Without access to the site, we cannot tell whether Orange has a generally available or personalised offer.";
}

export function toastQualification(text, matched) {
  if (!matched) {
    throw Error("Toast exact ICP was not verified");
  }
  if (
    /unfortunately we don[’']t supply electricity to your address right now/i.test(
      text,
    )
  ) {
    return "excluded";
  }
  // Any new response must be inspected before taking further steps.
  throw Error("Toast eligibility response changed; review required");
}

export async function qualifyToast(browser, icp) {
  if (typeof icp !== "string" || !icp.trim()) {
    throw Error("Missing configured ICP");
  }
  const isolated = await browser.newContext();

  try {
    const page = await isolated.newPage();
    await page.goto(toastSignup, {
      waitUntil: "domcontentloaded",
      timeout: 20000,
    });
    await page
      .getByRole("tab", { name: "ICP search", exact: true })
      .click({ timeout: 5000 });
    const input = page.locator("input[name=IcpSearch]");
    const form = input.locator("xpath=ancestor::form");
    const action = await form.getAttribute("action");
    if (
      new URL(action, toastSignup).href !==
      toastSignup + "address/searchicpdetails"
    ) {
      throw Error("Toast lookup endpoint changed");
    }
    await input.fill(icp);
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          new URL(r.url()).href === toastSignup + "address/searchicpdetails",
        { timeout: 15000 },
      ),
      form
        .getByRole("button", { name: "Search", exact: true })
        .click({ timeout: 5000 }),
    ]);
    if (!response.ok()) {
      throw Error("Toast ICP search HTTP " + response.status());
    }
    const choice = page
      .locator('a[href^="/address/setselectedaddress"]')
      .filter({ hasText: "ICP " + icp });
    await choice.first().waitFor({ timeout: 5000 });
    if (
      (await choice.count()) !== 1 ||
      !(await choice.innerText()).trim().endsWith("ICP " + icp)
    ) {
      throw Error("Toast exact ICP not unique");
    }
    const exact = choice.getByText("ICP " + icp, { exact: true });
    const [selection] = await Promise.all([
      page.waitForResponse(
        (r) => new URL(r.url()).pathname === "/address/setselectedaddress",
        { timeout: 15000 },
      ),
      exact.click({ timeout: 5000 }),
    ]);
    if (!selection.ok()) {
      throw Error("Toast selection HTTP " + selection.status());
    }
    await page.waitForFunction(
      () =>
        /unfortunately we don[’']t supply electricity to your address right now/i.test(
          document.body.innerText,
        ),
      {},
      { timeout: 12000 },
    );
    return toastQualification(
      await page.evaluate(() => document.body.innerText),
      true,
    );
  } finally {
    await isolated.close();
  }
}

export function lodestoneEmbed(url) {
  const u = new URL(url);
  return (
    u.origin === "https://creatorapp.zohopublic.com.au" &&
    u.pathname.startsWith(
      "/tceana_lodestoneenergy/lodestone-signup/page-embed/SignUp_Page/",
    )
  );
}

export function lodestoneWidget(url) {
  const u = new URL(url);
  return (
    u.protocol === "https:" &&
    u.hostname.endsWith(".sigmacdncontent.com.au") &&
    u.pathname === "/index.html"
  );
}

export function lodestoneWidgetFailure(text) {
  const t = String(text ?? "").replace(/\s+/g, " ");
  return /Please wait while we save your form/i.test(t) &&
    /Submission failed/i.test(t) &&
    /Try again/i.test(t)
    ? "Public Lodestone rate widget displays “Submission failed” on initial load; address/ICP lookup was not attempted."
    : "";
}

export function lodestoneConnection(response, icp) {
  const matches = response?.results?.filter((r) => r.ICPIdentifier === icp);
  if (!matches || matches.length !== 1) {
    throw Error("Lodestone exact ICP not unique");
  }
  const r = matches[0],
    network = r.Network?.NetworkParticipantID,
    poc = r.Network?.POC;
  if (!network || !poc) {
    throw Error("Lodestone ICP network missing");
  }
  const components =
    r.Metering?.InstallationInformation?.flatMap(
      (i) => i.ComponentInformation ?? [],
    ) ?? [];
  return { network, poc, ami: components.some((c) => c.AMIFlag === true) };
}

export function lodestoneQualification(text, connection) {
  if (!connection?.network || !connection?.poc) {
    throw Error("Lodestone exact ICP not verified");
  }
  if (
    /we[’']re not servicing your area yet/i.test(text) &&
    /outside the area we currently supply/i.test(text)
  ) {
    return "excluded";
  }
  throw Error("Lodestone qualification changed; review pricing flow");
}

export async function qualifyLodestone(browser, icp) {
  if (typeof icp !== "string" || !icp.trim()) {
    throw Error("Missing configured ICP");
  }
  const isolated = await browser.newContext();

  try {
    const page = await isolated.newPage();
    const widgetPromise = page.waitForEvent("framenavigated", {
      predicate: (f) => lodestoneWidget(f.url()),
      timeout: 30000,
    });
    await page.goto(lodestoneJoin, {
      waitUntil: "domcontentloaded",
      timeout: 22000,
    });
    const widget = await widgetPromise;
    if (!widget.parentFrame() || !lodestoneEmbed(widget.parentFrame().url())) {
      throw Error("Unexpected Lodestone widget parent");
    }
    await widget.waitForFunction(
      () => Boolean(document.body?.innerText?.trim()),
      {},
      { timeout: 12000 },
    );
    const initialWidgetError = lodestoneWidgetFailure(
      await widget.evaluate(() => document.body?.innerText ?? ""),
    );
    // The new public rate checker can briefly show a save-error banner over
    // its controls. Continue with the read-only ICP and address check to see
    // whether the price preview is available.
    await widget
      .getByRole("button", { name: "Home", exact: true })
      .click({ timeout: 10000 });
    await widget
      .getByRole("button", { name: "Click here to search by ICP", exact: true })
      .click({ timeout: 5000 });
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) => {
          const u = new URL(r.url());
          return (
            u.origin ===
              "https://lodestone-7007417413.catalystserverless.com.au" &&
            u.pathname === "/server/icpConnectionDataV2/"
          );
        },
        { timeout: 15000 },
      ),
      widget.locator("#icp").fill(icp),
    ]);
    if (!response.ok()) {
      throw Error("Lodestone ICP lookup HTTP " + response.status());
    }
    const connection = lodestoneConnection(await response.json(), icp);
    const choice = widget.getByText("ICP: " + icp, { exact: true });
    await choice.waitFor({ timeout: 5000 });
    if ((await choice.count()) !== 1) {
      throw Error("Lodestone exact ICP not unique in UI");
    }
    await choice.click({ timeout: 5000 });
    await widget
      .getByRole("button", { name: "Yes, this is my address", exact: true })
      .click({ timeout: 5000 });
    await widget
      .getByText(/we[’']re not servicing your area yet/i)
      .waitFor({ timeout: 10000 });
    const finalText = await widget.evaluate(() => document.body.innerText);
    return {
      status: lodestoneQualification(finalText, connection),
      connection,
      initialWidgetError,
    };
  } finally {
    await isolated.close();
  }
}

const clean = (t) => t.replace(/\s+/g, " ").trim();

function requireEvidence(t, ...patterns) {
  for (const pattern of patterns) {
    if (!pattern.test(t)) {
      throw Error("Missing evidence: " + pattern);
    }
  }
}

function item(Retailer, Status, Note, Source = sources[Retailer]) {
  return { Retailer, Status, Note, Source };
}

export function captureCatalogue(name, text, extra = {}) {
  const t = clean(text);

  switch (name) {
    case "Power Edge":
      requireEvidence(
        t,
        /exclusively for owners of solar systems/i,
        /get a quote/i,
      );
      return item(
        name,
        "Solar-owner packages; quote required",
        "Import tariff not published; advertised export price is not an import rate. Solar eligibility and fees need confirmation.",
      );
    case "Aotea Energy":
      requireEvidence(
        t,
        /once we have installed your AE-1/i,
        /wholesale price/i,
        /lines, metering and levies/i,
      );
      return item(
        name,
        "AE-1 battery required",
        "Wholesale power, lines, metering and levies at cost plus a monthly subscription; not a standalone ordinary electricity offer.",
      );
    case "Ecosmart": {
      requireEvidence(
        t,
        /wholesale spot price/i,
        /network losses/i,
        /quote your property/i,
        /exclude GST/i,
      );
      const rows = extra.rows ?? [];
      const charges = [
        "Low User — service fee",
        "Low User — daily charge",
        "Standard User — service fee",
        "Standard User — daily charge",
        "Metering",
        "Regulatory levies",
        "Network transmission — VECT",
        "Network transmission — UNET",
      ];
      const extracted = charges.map((label) => {
        const r = rows.find((r) => r[0] === label);
        if (!r || r.length !== 4 || !/^(?:\d+(?:\.\d+)?c|—)$/.test(r[2])) {
          throw Error("Missing inclusive rate " + label);
        }
        return label + ": " + r[2] + " " + r[3];
      });
      return item(
        name,
        "Wholesale; property quote required",
        extracted.join("; ") +
          ". GST-inclusive components only; delivery, network losses and half-hour settled spot prices missing. Price API requires an existing customer key and is not an all-in rate.",
        extra.url,
      );
    }
    case "Telnet Energy":
      requireEvidence(
        t,
        /residential and commercial customers/i,
        /application form/i,
        /discuss the offer/i,
      );
      return item(
        name,
        "Application / quote required",
        "Residential and commercial supply advertised; team discusses individual offer after application. No public import rate or verified property offer.",
      );
    case "Lodestone Energy": {
      requireEvidence(
        t,
        /check your address/i,
        /daily power allocation/i,
        /settled annually/i,
      );
      if (extra.qualification === "excluded") {
        return {
          ...item(
            name,
            "ICP ineligible — supply unavailable",
            "Exact ICP resolved by public Zoho/Sigma address checker. Lodestone explicitly states this area is outside its current supply area. EASY Plan prices therefore not applicable.",
            lodestoneJoin,
          ),
          Eligibility: "excluded",
          ...(extra.publicPricingExample
            ? { PublicPricingExample: extra.publicPricingExample }
            : {}),
        };
      }
      const terms = extra.termsSource
        ? "Current EASY Plan terms linked at " +
          extra.termsSource +
          "; daily charge includes network, metering and EA levies, while customer-specific Daily Charge and Carry Over Rates are in Pricing Information provided when joining. "
        : "";
      const example = extra.publicPricingExample;
      const exampleNote = example
        ? ` The official bill guide gives an example: ${example.annualAllocationKWh} kWh/year (${example.dailyAllocationKWh} kWh/day) with $${example.fixedDailyChargeNZD.toFixed(2)}/day fixed plan charge; not a customer quote, and carry-over rates remain unavailable. `
        : "";
      return {
        ...item(
          name,
          "Address-specific EASY Plan; eligibility unresolved",
          "Daily allocation, evening 6–9pm and other-time use, annual carry-over settlement. " +
            terms +
            exampleNote +
            (extra.embedObserved ? "Public Zoho Creator embed located; " : "") +
            (extra.qualificationError ? extra.qualificationError + " " : "") +
            "No applicable Daily Charge or Carry Over Rates are publicly displayed; no complete tariff.",
        ),
        ...(example ? { PublicPricingExample: example } : {}),
      };
    }
    case "Paua to the People": {
      requireEvidence(
        t,
        /pass through all costs/i,
        /every 30 minutes/i,
        /contact us to switch/i,
      );
      const fees = parsePauaFees(t);
      const regionalPricing = extra.pauaPriicerPricing;
      const publicComparison = extra.pauaPowerCompare;
      const customerCareFee = extra.pauaCustomerCareFee;
      const network = extra.vectorDistribution;
      const networkNote = network
        ? " Exact public EA ICP lookup confirms Vector category " +
          network.Category +
          " and loss factor " +
          network.LossFactor +
          "; Vector schedule effective " +
          network.Effective +
          " publishes $" +
          network.Daily.toFixed(4) +
          "/day, $" +
          network.Peak.toFixed(4) +
          "/kWh peak and $" +
          network.OffPeak.toFixed(4) +
          "/kWh off-peak (ex GST)."
        : " Exact Vector network category and schedule were not verified on this refresh.";
      const regionalNote = regionalPricing
        ? " New third-party Priicer formula is explicitly Wellington-only: wholesale spot + " +
          regionalPricing.VariableAdderMinNZDcPerKWh.toFixed(2) +
          "–" +
          regionalPricing.VariableAdderMaxNZDcPerKWh.toFixed(2) +
          "c/kWh + $" +
          regionalPricing.MonthlyAdderMinNZD.toFixed(2) +
          "–$" +
          regionalPricing.MonthlyAdderMaxNZD.toFixed(2) +
          "/month; GST basis and effective date are not stated. Kept separate from Auckland comparison."
        : "";
      const comparisonNote = publicComparison
        ? " Public Power Compare GET returns " +
          publicComparison.TotalCount +
          " plan rows for its address-free 800 kWh/30-day Auckland-default query; address matching is off, so this is not a Paua eligibility result." +
          (publicComparison.RequiresReview
            ? " Nonempty third-party rows require schema review and are not treated as Paua rates."
            : "")
        : "";
      const customerCareNote = customerCareFee
        ? " Public customer-care policy lists a $" +
          customerCareFee.amountNZD.toFixed(2) +
          " late-payment fee per invoice, typically applied only if being disconnected or debt is transferred to collection, and typically waived if a payment plan is agreed. GST basis/effective date are not stated; conditional fee is excluded from recurring cost."
        : "";
      return {
        ...item(
          name,
          "Wholesale components published; full cost unverified",
          "Standard published meter/admin/levy: $" +
            fees.standard.daily.toFixed(4) +
            "/day + $" +
            fees.standard.variable.toFixed(5) +
            "/kWh; low user: $" +
            fees.low.daily.toFixed(4) +
            "/day + $" +
            fees.low.variable.toFixed(5) +
            "/kWh. Vector’s methodology effective 1 April 2025 calculates retailer GXP share from historic retailer ICP-level EIEP1/EIEP3 volumes (year to September 2024), with ICP-to-retailer/GXP assignment from the EA registry at 31 December 2024. Its separate price schedule effective 1 April 2026 gives GXP charges per 1/1000% share unit, but publishes no Paua share; this is required for the retailer-specific transmission charge. Retailer fee GST basis, actual half-hour spot rates, loss-adjusted wholesale billing treatment and ICP acceptance remain unresolved. Not an all-in tariff." +
            networkNote +
            regionalNote +
            comparisonNote +
            customerCareNote,
        ),
        PublishedComponents: fees.components,
        ...(customerCareFee ? { ConditionalFees: [customerCareFee] } : {}),
        ...(network ? { VectorDistribution: network } : {}),
        ...(regionalPricing ? { PublicRegionalPricing: regionalPricing } : {}),
        ...(publicComparison ? { PublicComparison: publicComparison } : {}),
        TransmissionMethodology: vectorTransmissionMethodology,
        TransmissionSchedule: vectorTransmissionSchedule,
      };
    }
    case "Tensor NZ":
      requireEvidence(
        t,
        /only smart meter customers/i,
        /check our prices now/i,
      );
      if (!extra.contactOnly) {
        throw Error("Pricing link no longer points to contact page");
      }
      return {
        ...item(
          name,
          "Smart meter; quote required",
          (extra.homeQuoteEvidence ? extra.homeQuoteEvidence + " " : "") +
            (extra.costFormula ? extra.costFormula + " " : "") +
            (extra.historicalExample ? extra.historicalExample + " " : "") +
            "Pricing link goes to contact form; " +
            (extra.termsVerified
              ? "terms require remotely communicating daily smart-meter data and discretionary acceptance. "
              : "Smart meter required. ") +
            "No verified ICP tariff.",
        ),
        ...(extra.costFormula
          ? { CostFormulaSource: tensorCostComponents }
          : {}),
        ServiceCharges: extra.serviceCharges
          ? parseTensorServiceCharges(extra.serviceCharges)
          : [],
      };
    case "Toast Electric":
      requireEvidence(
        t,
        /all prices include GST/i,
        /wellington electricity area/i,
        /electra area/i,
        /powerco area/i,
        /orion area/i,
      );
      if (/\b(?:Auckland|Vector|UNET)\b/i.test(t)) {
        throw Error("Possible new Auckland offer: review eligibility");
      }
      if (extra.qualification === "excluded") {
        return item(
          name,
          "ICP ineligible — supply unavailable",
          "Exact configured ICP returned by address lookup; Toast explicitly declined geographic supply. New-customer rates cover other networks.",
          toastSignup,
        );
      }
      return item(
        name,
        "Auckland tariff not published",
        "Current new-customer rate page lists Wellington, Electra, Wairarapa and Orion networks only; existing Auckland connections do not prove availability.",
      );
    default:
      throw Error("Unknown catalogue " + name);
  }
}

export function orangeCatalogue(
  registry,
  currentVerified = false,
  growth = null,
  website = {},
) {
  if (
    !registry?.traders?.some(
      (x) => x.name === "Orange Services" && x.connections > 0,
    )
  ) {
    throw Error("Orange Services absent from Auckland registry");
  }
  const site = website.error
    ? "Current official website " +
      orangeSite +
      " failed ordinary HTTPS validation: " +
      website.error +
      ". Search-indexed home/about/contact pages describe residential renewable plans but disclose no numeric rates; full live-page inspection is blocked pending a valid certificate. "
    : "Current official website " +
      orangeSite +
      " was inspected; " +
      (website.priceEvidence
        ? "numeric plan data was found and requires adapter review. "
        : "the inspected pages disclose no numeric residential tariff. ");
  return item(
    "Orange Services",
    "Current residential tariff could not be verified",
    site +
      (website.planCatalogueGuidance
        ? website.planCatalogueGuidance + " "
        : "") +
      (currentVerified
        ? "Current EA participant record identifies ORSL as an electricity retailer; "
        : "") +
      (growth
        ? "EA rolling annual national connections " +
          growth.initial +
          " → " +
          growth.current +
          " (" +
          growth.start +
          "–" +
          growth.end +
          "); net change " +
          growth.change +
          ". "
        : "") +
      "Auckland registry still lists existing connections. No application or contact was initiated.",
  );
}

export async function captureProvider(page, name, registry, household) {
  if (name === "Orange Services") {
    let website = {};
    try {
      const response = await page.goto(orangeSite, {
        waitUntil: "domcontentloaded",
        timeout: 15000,
      });
      if (!response?.ok()) {
        throw Error("HTTP " + (response?.status() ?? "unavailable"));
      }
      website = await page.evaluate(() => ({
        text: document.body.innerText,
        links: [...document.querySelectorAll("a")].map((a) => ({
          text: a.innerText.trim(),
          href: a.href,
        })),
      }));
      website.priceEvidence =
        /\$\s*\d|\d+(?:\.\d+)?\s*(?:c|¢)\s*\/\s*kWh|daily charge/i.test(
          website.text,
        );
    } catch (e) {
      website = { error: String(e.message).split("\n")[0] };
      await page.waitForTimeout(500);
    }
    let planCatalogueGuidance = "";
    try {
      const response = await page.request.get(orangePlanCatalogueGuidance, {
        timeout: 18000,
      });
      if (
        !response.ok() ||
        !/application\/pdf/i.test(response.headers()["content-type"] ?? "")
      ) {
        throw Error("EA guidance PDF HTTP " + response.status());
      }
      const extracted = spawnSync(
        "uv",
        [
          "run",
          "--offline",
          "--no-project",
          "--with",
          "pypdf",
          "python",
          "-c",
          'import sys,io,json; from pypdf import PdfReader; print(json.dumps([p.extract_text() or "" for p in PdfReader(io.BytesIO(sys.stdin.buffer.read())).pages]))',
        ],
        {
          input: await response.body(),
          encoding: "utf8",
          timeout: 25000,
          maxBuffer: 4000000,
        },
      );
      if (extracted.status !== 0) {
        throw Error("EA guidance PDF text extraction failed");
      }
      planCatalogueGuidance = parseOrangePlanCatalogueGuidance(
        JSON.parse(extracted.stdout).join("\n"),
      );
    } catch (e) {
      planCatalogueGuidance =
        "Electricity Authority plan-catalogue guidance could not be refreshed: " +
        String(e.message).split("\n")[0] +
        ". No price or eligibility inferred.";
    }
    await page.goto(participantRegister, {
      waitUntil: "domcontentloaded",
      timeout: 22000,
    });
    await page
      .getByText("Orange Services Limited", { exact: false })
      .first()
      .waitFor({ timeout: 15000 });
    const t = await page.evaluate(() => document.body.innerText);
    const verified = orangeCurrentEvidence(t);
    await page.goto(orangeGrowth, {
      waitUntil: "domcontentloaded",
      timeout: 22000,
    });
    await page
      .locator("table")
      .first()
      .waitFor({ state: "attached", timeout: 15000 });
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll("table tbody tr")].map((r) =>
        [...r.cells].map((c) => c.textContent.trim()),
      ),
    );
    const result = orangeCatalogue(
      registry,
      verified,
      parseOrangeGrowth(rows),
      { ...website, planCatalogueGuidance },
    );
    result.GrowthSource = orangeGrowth;
    result.PlanCatalogueGuidanceSource = orangePlanCatalogueGuidance;
    return result;
  }
  await page.goto(sources[name], {
    waitUntil: "domcontentloaded",
    timeout: 22000,
  });
  if (name === "Ecosmart") {
    const link = await page.evaluate(
      () =>
        [...document.querySelectorAll("a")].find(
          (a) =>
            /Rates effective/i.test(a.innerText) &&
            /Current/i.test(a.parentElement?.innerText ?? ""),
        )?.href ??
        [...document.querySelectorAll("a")].find((a) =>
          /Rates effective/i.test(a.innerText),
        )?.href,
    );
    if (!link || new URL(link).origin !== new URL(sources[name]).origin) {
      throw Error("Current rates link missing");
    }
    await page.goto(link, { waitUntil: "domcontentloaded", timeout: 22000 });
  }
  const data = await page.evaluate(() => ({
    text: document.body.innerText,
    rows: [...document.querySelectorAll("table tr")].map((r) =>
      [...r.cells].map((c) => c.innerText.trim()),
    ),
    serviceCharges: [...document.querySelectorAll("table tr")]
      .map((r) => [...r.cells].map((c) => c.innerText.trim()))
      .filter((r) => r.length >= 2 && /^\$\d+(?:\.\d{2})?$/.test(r.at(-1))),
    contactOnly: [...document.querySelectorAll("a")].some(
      (a) =>
        /Check Our Prices Now/i.test(a.innerText) &&
        new URL(a.href).pathname === "/contact/",
    ),
    url: location.href,
  }));
  if (name === "Lodestone Energy") {
    await page.goto("https://lodestone.co.nz/your-bill/", {
      waitUntil: "domcontentloaded",
      timeout: 22000,
    });
    data.publicPricingExample = parseLodestoneBillExample(
      await page.locator("body").innerText(),
    );
    await page.goto(lodestoneTermsPage, {
      waitUntil: "domcontentloaded",
      timeout: 22000,
    });
    const termsLink = await page
      .locator("a")
      .filter({ hasText: "EASY Plan Terms and Conditions" })
      .getAttribute("href");
    if (!termsLink || new URL(termsLink).origin !== "https://lodestone.co.nz") {
      throw Error("Current public EASY Plan terms link missing");
    }
    const termsResponse = await page.goto(termsLink, {
      waitUntil: "domcontentloaded",
      timeout: 22000,
    });
    const termsType = termsResponse?.headers()["content-type"] ?? "";
    if (!termsResponse?.ok() || !/^application\/pdf\b/i.test(termsType)) {
      throw Error("Current EASY Plan terms PDF is not publicly served");
    }
    data.termsSource = page.url();
  }
  if (name === "Lodestone Energy" && household?.ICP) {
    const result = await qualifyLodestone(
      page.context().browser(),
      household.ICP,
    );
    data.qualification = result.status;
    data.qualificationError = result.error ?? "";
    data.connection = result.connection;
    data.embedObserved = true;
  } else if (name === "Lodestone Energy") {
    const observed = [];
    const listener = (r) => {
      if (lodestoneEmbed(r.url()) && r.status() === 200) {
        observed.push(r.url());
      }
    };
    page.on("response", listener);
    try {
      await page.goto(lodestoneJoin, {
        waitUntil: "domcontentloaded",
        timeout: 22000,
      });
      await page.waitForTimeout(2000);
      data.embedObserved = observed.length > 0;
    } finally {
      page.off("response", listener);
    }
  }
  if (name === "Tensor NZ") {
    await page.goto(tensorHome, {
      waitUntil: "domcontentloaded",
      timeout: 22000,
    });
    data.homeQuoteEvidence = parseTensorHome(
      await page.evaluate(() => ({
        text: document.body.innerText,
        links: [...document.querySelectorAll("a")].map((a) => ({
          text: a.innerText.trim(),
          href: a.href,
        })),
      })),
    );
    await page.goto(tensorTerms, {
      waitUntil: "domcontentloaded",
      timeout: 22000,
    });
    data.termsVerified =
      /remotely communicating smart meter[\s\S]{0,180}daily basis/i.test(
        await page.locator("body").innerText(),
      );
    if (!data.termsVerified) {
      throw Error("Tensor smart meter terms changed");
    }
    await page.goto(tensorHistoricExample, {
      waitUntil: "domcontentloaded",
      timeout: 22000,
    });
    const example = parseTensorHistoricExample(
      await page.locator("body").innerText(),
    );
    data.historicalExample = `Tensor blog example dated ${example.date}: ${example.dailyCents.toFixed(3)}c/day, ${example.usageTiers[0].centsPerKWh.toFixed(3)}–${example.usageTiers[1].centsPerKWh.toFixed(3)}c/kWh and a separate ${example.levyCentsPerKWh.toFixed(3)}c/kWh levy. Historical illustrative invoice only; excluded from current comparison. Source: ${example.source}`;
    await page.goto(tensorCostComponents, {
      waitUntil: "domcontentloaded",
      timeout: 22000,
    });
    data.costFormula = parseTensorCostComponents(
      await page.locator("body").innerText(),
    );
  }
  if (name === "Paua to the People") {
    try {
      const careResponse = await page.request.get(pauaCustomerCarePolicy, {
        timeout: 18000,
      });
      if (
        !careResponse.ok() ||
        !/^application\/pdf\b/i.test(
          careResponse.headers()["content-type"] ?? "",
        )
      ) {
        throw Error("Paua customer-care policy PDF is not publicly served");
      }
      const extracted = spawnSync(
        "uv",
        [
          "run",
          "--offline",
          "--no-project",
          "--with",
          "pypdf",
          "python",
          "-c",
          'import sys,io,json; from pypdf import PdfReader; print(json.dumps([p.extract_text() or "" for p in PdfReader(io.BytesIO(sys.stdin.buffer.read())).pages]))',
        ],
        {
          input: await careResponse.body(),
          encoding: "utf8",
          timeout: 25000,
          maxBuffer: 4000000,
        },
      );
      if (extracted.status !== 0) {
        throw Error("Paua customer-care policy PDF extraction failed");
      }
      data.pauaCustomerCareFee = parsePauaCustomerCarePolicy(
        JSON.parse(extracted.stdout).join("\n"),
      );
    } catch (e) {
      data.pauaCustomerCareError = String(e.message).split("\n")[0];
    }
    const asOf = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Pacific/Auckland",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    try {
      data.vectorDistribution = await liveVectorDistributionForICP(
        page,
        household.ICP,
        asOf,
      );
    } catch (e) {
      data.vectorDistributionError = String(e.message).split("\n")[0];
    }
    try {
      await page.goto(pauaPriicerURL, {
        waitUntil: "domcontentloaded",
        timeout: 18000,
      });
      data.pauaPriicerPricing = parsePauaPriicer(
        await page.locator("body").innerText(),
      );
    } catch (e) {
      data.pauaPriicerError = String(e.message).split("\n")[0];
    }
    try {
      const pending = page.waitForResponse(
        (r) => {
          const u = new URL(r.url());
          return (
            u.origin === "https://mail.powercompare.co.nz" &&
            u.pathname === "/plan/search/index"
          );
        },
        { timeout: 18000 },
      );
      await page.goto(pauaPowerCompareProfile, {
        waitUntil: "domcontentloaded",
        timeout: 18000,
      });
      const response = await pending;
      if (
        !response.ok() ||
        !/^application\/json\b/i.test(response.headers()["content-type"] ?? "")
      ) {
        throw Error("Paua public comparison response is not JSON");
      }
      data.pauaPowerCompare = parsePauaPowerCompareResults(
        await response.json(),
        response.url(),
      );
    } catch (e) {
      data.pauaPowerCompareError = String(e.message).split("\n")[0];
    }
  }
  if (name === "Toast Electric" && household?.ICP) {
    data.qualification = await qualifyToast(
      page.context().browser(),
      household.ICP,
    );
  }
  const result = captureCatalogue(name, data.text, data);
  if (data.qualification === "excluded") {
    result.Eligibility = "excluded";
  }
  if (data.connection) {
    result.Connection = data.connection;
  }
  if (data.termsSource) {
    result.TermsSource = data.termsSource;
  }
  return result;
}
