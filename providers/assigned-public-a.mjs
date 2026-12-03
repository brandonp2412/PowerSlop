// Deterministic source record for the seven assigned public-pricing investigations.
// Patchright checks the public pages in scripts/refresh-public-scraping-a.mjs.
import { parseHub, parseAotea } from "./wholesale-six.mjs";

export const assignedPublicSources = {
  "Pulse Energy Alliance": [
    "https://pulseenergy.co.nz/plans/",
    "https://pulseenergy.co.nz/power-shift-plan/",
    "https://signup.pulseenergy.co.nz/",
    "https://signup.pulseenergy.co.nz/150off",
    "https://pulseenergy.co.nz/about-pulse/plans-and-pricing/schedule-of-fees/",
    "https://signup.pulseenergy.co.nz/home/callPriceCalculator",
    "https://pulseenergy.co.nz/about-pulse/plans-and-pricing/compliance-disclosure/",
    "https://signup.pulseenergy.co.nz/home/getDataFromBackend",
    "https://signup.pulseenergy.co.nz/resources/app/client-react/build/static/js/main.js",
    "https://pulseenergy.co.nz/price-info/",
    "https://help.pulseenergy.co.nz/hc/en-us/articles/40419728336665-What-are-the-rates-on-this-plan",
    "https://pulseenergy.co.nz/assets/pulse-energy/terms-and-conditions/2026/Pulse-Residential-Standard-Terms-and-Conditions_20260301.pdf",
    "https://pulseenergy.co.nz/customer-hub/your-freedom-plan/our-rates/",
    "https://pulseenergy.co.nz/assets/pulse-energy/terms-and-conditions/2025/Pulse-Energy-Power-Shift-Product-Schedule-251118.pdf",
    "https://pulseenergy.co.nz/power-shift-rates/",
    "https://selectra.nz/energy/providers/pulse-energy",
    "https://help.pulseenergy.co.nz/hc/en-us/articles/40418919669401-Can-I-go-on-the-Power-Shift-plan",
    "https://www.powercompare.co.nz/plan/pulse-energy-freedom-standard?media=print",
    "https://www.pulseenergy.co.nz/assets/pulse-energy/terms-and-conditions/2026/Pulse-Energy-Terms-and-Conditions-Price-Promise-Product-Schedule-260301-v2.pdf",
    "https://help.pulseenergy.co.nz/hc/en-us/articles/54607622761113-1-April-2026-Price-Change",
    "https://kiwiswitch.co.nz/power-companies/",
    "https://help.pulseenergy.co.nz/hc/en-us/articles/60825756711833-How-much-will-my-rates-increase-by",
  ],
  "Adonis Energy": [
    "https://adonisenergy.net/electricity",
    "https://terms.adonisenergy.net/servicefees.pdf",
  ],
  PowerHub: [
    "https://www.powerhubgroup.com/powerhub-plans",
    "https://www.powerhubgroup.com/faqs",
    "https://www.powerhubgroup.com/billexplainer",
    "https://www.vector.co.nz/our-services/electricity/electricity-pricing",
    "https://media.vector.co.nz/production/documents/electricitypricescheduleseffectivefrom1april2026.pdf",
    "https://www.intellihub.com.au/help-centre/nz-customers/",
    "https://www.ea.govt.nz/documents/5193/Intellihub_Limited_-_6_May_Audit_report.pdf",
    "https://poweredge.nz/wp-admin/admin-ajax.php",
    "https://www.powerhubgroup.com/",
  ],
  "Aotea Energy": [
    "https://www.aoteaenergy.com/power-plan",
    "https://offload-assets.framercoder.com/",
    "https://www.ea.govt.nz/news/general-news/annual-levy-rates-calculated-for-202627/",
    "https://gazette.govt.nz/notice/id/2026-au3672/",
    "https://www.aoteaenergy.com/faq",
    "https://app.aoteaenergy.com/docs/api",
    "https://www.aoteaenergy.com/product",
  ],
  "Stack Energy": [
    "https://cnergy.co.nz/",
    "https://cnergy.co.nz/support.html#terms",
    "https://app.cnergy.co.nz/quote",
    "https://app.cnergy.co.nz/apply",
    "https://qgnbvaayrqqwhkiwzmbx.supabase.co/rest/v1/rpc/get_public_intake_rates",
  ],
  "Power Edge": [
    "https://poweredge.nz/",
    "https://poweredge.nz/joinnow/",
    "https://poweredge.nz/tc/",
    "https://poweredge.nz/fees/",
    "https://poweredge.nz/faq/",
    "https://poweredge.co.nz/",
    "https://poweredge.nz/wp-content/uploads/2025/05/Power-Edge-Terms-and-Conditions-May-2025.pdf",
    "https://poweredge.nz/get-a-quote-lp/",
  ],
  "Telnet Energy": [
    "https://energy.telnetnz.co.nz/",
    "https://energy.telnetnz.co.nz/join",
    "https://www.telnetnz.co.nz/doc/Energy-Terms_and_Conditions.pdf",
    "https://telnetnz.co.nz/doc/Consumer_Care_Policy.pdf",
    "https://www.telnetnz.co.nz/en/energy/",
    "https://www.telnetnz.co.nz/en/energy-2/",
    "https://www.telnetnz.co.nz/doc/Online_Application_Form4.pdf",
    "https://www.telnetnz.co.nz/sitemap.xml",
    "https://www.telnetnz.co.nz/en/wp-sitemap-posts-page-1.xml",
    "https://www.telnetnz.co.nz/en/service-fees/",
    "https://www.telnetnz.co.nz/en/energy-service-fees/",
    "https://www.telnetnz.co.nz/en/wp-json/wp/v2/search?search=pricing&per_page=100",
  ],
};

const evidence = (Retailer, Status, Note, Source) => ({
  Retailer,
  Status,
  Note,
  Source,
});

export function adonisPublicRates(text) {
  const sections = [
    [
      "Standard Everyday",
      text.match(/Standard Everyday([\s\S]*?)Time of Use/)?.[1],
    ],
    [
      "Time of Use",
      text.match(
        /Time of Use([\s\S]*?)Go Green \(Solar and alternative Generation\)/,
      )?.[1],
    ],
    [
      "Go Green (Solar and alternative Generation)",
      text.match(
        /Go Green \(Solar and alternative Generation\)([\s\S]*?)Small Office\/Home Office/,
      )?.[1],
    ],
  ];
  if (sections.some(([, part]) => !part)) {
    throw Error("Adonis residential price cards changed");
  }
  const money = (s, re) => {
    const m = s.match(re);
    if (!m) {
      throw Error("Adonis published component missing: " + re);
    }
    return Number(m[1]);
  };
  const levy = money(text, /EA regulatory fee\s*\$([\d.]+)\s*\/kwh/i);
  const general =
    text.match(
      /General all areas except Aurora Energy and Network Tasman:([\s\S]*?)Aurora Energy/i,
    )?.[1] ?? text;
  const peakSchedule = general.match(/Peak:\s*([^\n]+)/i)?.[1] ?? "";
  const offPeakSchedule = general.match(/Off Peak:\s*([^\n]+)/i)?.[1] ?? "";
  const weekend = general.match(/Weekends:\s*([^\n]+)/i)?.[1] ?? "";
  if (!peakSchedule || !offPeakSchedule || !weekend) {
    throw Error(
      "Adonis general network time bands missing (" +
        [peakSchedule, offPeakSchedule, weekend].join("|") +
        "; text=" +
        general.slice(0, 400).replace(/\s+/g, " ") +
        ")",
    );
  }
  const rates = sections.map(([name, part]) => {
    const isGreen = name.startsWith("Go Green");
    const peak = money(
      part,
      isGreen
        ? /\$([\d.]+)\s*\/all day variable \/kWh/i
        : /\$([\d.]+)\s*\/Peak variable \/kWh/i,
    );
    const off = isGreen
      ? peak
      : money(part, /\$([\d.]+)\s*\/Off Peak variable \/kWh/i);
    const daily = money(part, /\$([\d.]+)\s*\/day/i);
    return {
      Name: name,
      Daily: daily,
      Peak: Number((peak + levy).toFixed(6)),
      OffPeak: Number((off + levy).toFixed(6)),
      UsageBeforeLevyPeak: peak,
      UsageBeforeLevyOffPeak: off,
      Levy: levy,
      LevyUnit: "kWh",
      TaxBasis: "GST-inclusive",
      EffectiveDate: null,
      PeakSchedule: isGreen ? "Anytime" : peakSchedule,
      OffPeakSchedule: isGreen ? "Anytime" : offPeakSchedule,
      WeekendSchedule: isGreen ? "Anytime" : weekend,
      LocationDailyRateWarning:
        "Retailer says new-customer rates and daily rates vary by location.",
    };
  });
  const injection = sections[2][1].match(
    /\$(-?[\d.]+)\s*\/Injection variable \/kWh\s*\(coming Soon\)/i,
  )?.[1];
  return {
    rates,
    notYetAvailableExportRate:
      injection === undefined ? null : Number(injection),
    dailySource:
      "Published daily rates captured as displayed; retailer states location-specific daily prices may vary.",
  };
}

export function parseAdonisFeeSchedule(source) {
  const text = source.replace(/\s+/g, " ").trim();
  const specs = [
    [
      "Credit reminder",
      "account reminder",
      /Credit reminder[^$]{0,220}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Bill sent by post",
      "each mailed bill",
      /Bill sent by post[^$]{0,180}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Copies of account",
      "each paper bill copy",
      /Copies of account[^$]{0,150}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Business late payment",
      "business customers only; percentage of overdue balance",
      /Late payment fee[^%]{0,200}(\d+(?:\.\d+)?)%/i,
    ],
    [
      "Chargeback / dishonour",
      "each dishonoured payment",
      /Chargeback\/Dishonor fee\s*\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Standard new connection",
      "first connection, one visit at permanent connection point",
      /Standard new connection[^$]{0,280}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Cancelled new connection",
      "cancellation of new connection",
      /Cancellation of new connection[^$]{0,100}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Non-standard connection or meter work",
      "non-standard connection, meter change or temporary connection",
      /Non-standard new connection[^$]{0,220}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Cancelled / absent site visit",
      "property-related issue, contractor en route or nobody present",
      /Issue is property related[^$]{0,240}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Cancelled / absent urgent visit",
      "urgent contractor en route, property-related issue or nobody present",
      /After hours\/urgent call out is cancelled[^$]{0,240}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Meter reseal",
      "resealing after work",
      /Meter reseal[^$]{0,140}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Remote disconnection / reconnection",
      "remote service action",
      /Remote – disconnection or reconnection[^$]{0,140}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "After-hours remote reconnection",
      "after-hours remote reconnection",
      /After hours remote[^$]{0,140}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "On-site disconnection / reconnection",
      "site visit required",
      /On site – disconnection or reconnection[^$]{0,140}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Urgent on-site disconnection / reconnection",
      "after-hours urgent site visit",
      /After hours\/urgent on site[^$]{0,140}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Permanent disconnection",
      "includes meter recovery",
      /Permanent disconnection,[^$]{0,140}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Meter test",
      "only if meter test finds no equipment failure",
      /Meter test[^$]{0,180}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Remote meter pricing-plan configuration",
      "if remote access is possible",
      /Remote - meter configuration to change pricing plan:\s*\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Standard on-site meter change / removal / relocation",
      "standard work",
      /Standard – on site meter change,[^$]{0,120}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Complex on-site meter work",
      "CT metering or otherwise complex",
      /Complex – on site meter change[^$]{0,140}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Import / export meter installation",
      "standard import/export meter",
      /Import\/export meter installation[^$]{0,160}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Meter confirmation callout",
      "site visit to confirm meter details",
      /Meter confirmation call out[^$]{0,130}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Smart meter modification",
      "site visit",
      /Smart meter modification[^$]{0,120}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Standard on-site meter read",
      "standard visit",
      /Meter reading visit[^$]{0,130}\$(\d+(?:\.\d{1,2})?)/i,
    ],
    [
      "Urgent on-site meter read",
      "urgent appointment",
      /Urgent, on-site meter reading[^$]{0,140}\$(\d+(?:\.\d{1,2})?)/i,
    ],
  ];
  const rows = specs.map(([label, condition, re]) => {
    const m = text.match(re);
    if (!m) {
      throw Error("Adonis published service-fee component missing: " + label);
    }
    return {
      label,
      amount: Number(m[1]),
      unit: label === "Business late payment" ? "percent" : "NZD/event",
      condition,
      gst_basis: /Bill sent by post/i.test(label)
        ? "Inclusive (stated)"
        : "Not stated",
      source: "https://terms.adonisenergy.net/servicefees.pdf",
      effective_date: "2024-10-22",
    };
  });

  for (const phrase of [
    "Direct debit (recurring payments from a bank account) None",
    "Internet/phone banking (payment by internet or phone banking) None",
    "Refer to Credit Card Terms and conditions",
    "Paypal Transaction fee: Refer Paypal Terms and conditions",
    "Afterpay Transaction fee: Refer AfterPay Terms and Conditions",
  ]) {
    if (!text.includes(phrase)) {
      throw Error("Adonis published payment-fee terms changed: " + phrase);
    }
  }

  return {
    effective_date: "2024-10-22",
    gst_basis: "Not stated unless noted per fee",
    payment_fees: {
      direct_debit: 0,
      internet_phone_banking: 0,
      card: "Per linked credit-card terms; amount not stated in fee PDF",
      paypal: "Per linked terms; amount not stated in fee PDF",
      afterpay: "Per linked terms; amount not stated in fee PDF",
    },
    fees: rows,
    source: "https://terms.adonisenergy.net/servicefees.pdf",
  };
}

export function captureAssignedPublic(name, body, extra = {}) {
  const text = body.replace(/\s+/g, " ").trim();

  switch (name) {
    case "Pulse Energy Alliance":
      if (
        !/Anytime Plan/i.test(text) ||
        !/Power Shift Plan/i.test(text) ||
        !/half price weekends/i.test(text)
      ) {
        throw Error("Pulse public plan disclosures changed");
      }
      if (!/\$180 off your first bill/i.test(extra.promoText ?? "")) {
        throw Error("Pulse current offer text missing");
      }
      return {
        ...evidence(
          name,
          "scraped",
          "Public plan terms advertise an Anytime plan and Power Shift at half price from Friday 00:00 to Sunday 00:00; new residential join offer advertises a $180 first-bill credit with code 180OFF. The published rate-check route asks for contact details for a comparison; separate signup ICP preview returned no rates. No daily or usage price is published in these routes.",
          assignedPublicSources[name][0],
        ),
        partial_components: {
          power_shift_weekend_discount: true,
          signup_credit_nzd: 180,
          signup_credit_condition:
            "New residential electricity customers; promo code 180OFF; offer terms apply",
        },
        eligibility:
          "Power Shift requires an eligible actively communicating smart meter; $180 credit requires a new residential customer.",
      };
    case "Adonis Energy": {
      const parsed = adonisPublicRates(body);
      return {
        ...evidence(
          name,
          "scraped",
          "Official residential rates captured from the current Auckland/general-region cards. Rates include displayed daily charges, GST-inclusive usage and the separately shown EA levy; the retailer explicitly says new customer prices and daily charges may vary by location. Current official fee PDF is separately scraped. " +
            parsed.dailySource,
          assignedPublicSources[name][0],
        ),
        rates: parsed.rates,
        fees: extra.fees ?? [],
        regional_schedules: extra.regional_schedules ?? [],
      };
    }
    case "PowerHub": {
      const fees = parseHub(extra.feesText ?? body);
      const newer = body;
      const feeAmount = (label) => fees.find((x) => x.Label === label)?.Amount;
      const m3 = feeAmount("3-year Cat 1 membership");
      const m6 = feeAmount("6-year Cat 1 membership");
      const m12 = feeAmount("12-year Cat 1 membership");
      const battery = Number(
        newer
          .match(/\$([\d,.]+) a month on your normal PowerHub bill/i)?.[1]
          ?.replaceAll(",", ""),
      );
      if (![m3, m6, m12, battery].every(Number.isFinite)) {
        throw Error(
          "Current PowerHub published membership/battery prices missing (" +
            [m3, m6, m12, battery].join("|") +
            ")",
        );
      }
      return {
        ...evidence(
          name,
          "scraped",
          "Published half-hour wholesale pass-through; GST-inclusive service fee $0.023/kWh, billing $5.75/month, EA levy $0.003335/kWh, Cat 1 memberships $368/3 years, $661.25/6 years, $1,213.25/12 years, switch-in $5.75, residential credit check $6.90 and processing fees. Optional battery $171.35/month and solar $6,325 are separated. Meter-specific rental and Vector transmission charge are passed through at cost but exact values are not published on the verified public sources.",
          assignedPublicSources[name][0],
        ),
        fees,
        membership: [m3, m6, m12],
        optionalBatteryMonthly: battery,
      };
    }
    case "Aotea Energy": {
      const plan = extra.planText ?? body;
      return {
        ...evidence(
          name,
          "scraped",
          "Mandatory AE-1 purchase from $10,500, advertised installation $2,000 and $20/month plan are published. Retailer states half-hour wholesale supply with no retail margin and publishes regional distribution schedules. Its pricing policy lists metering 29c/day and levy 0.15c/kWh (2025 policy, current effective date and GST basis not stated). Battery dispatch changes imports; wholesale and network components must remain separate for replay.",
          assignedPublicSources[name][0],
        ),
        fees: parseAotea(plan),
        schedules: extra.schedules ?? [],
        policyFees: extra.policyFees ?? [],
      };
    }
    case "Stack Energy":
      if (
        !/After reviewing your quote request, we will email you an offer/i.test(
          text,
        ) ||
        !/one invoice/i.test(text)
      ) {
        throw Error(
          "C+nergy ordinary quote disclosure changed (review=" +
            /After reviewing your quote request, we will email you an offer/i.test(
              text,
            ) +
            ", invoice=" +
            /one invoice/i.test(text) +
            ")",
        );
      }
      return evidence(
        name,
        "no_public_tariff",
        "The C+nergy website accepts an address or a bill upload. C+nergy says it reviews requests and emails an offer. The page shows no tariffs, component prices or fee schedule. Entering the exact ICP or address only opens the quote request. Submitting that request is outside scope. The app landing page advertises quotes based on an invoice and has no public rate catalogue.",
        assignedPublicSources[name][1],
      );
    case "Power Edge":
      if (
        !/residential: winter peak of 27c and 17c year round export rates/i.test(
          text,
        ) ||
        !/owners of solar systems/i.test(text)
      ) {
        throw Error("Power Edge public export tariff changed");
      }
      return {
        ...evidence(
          name,
          "scraped",
          "Public residential export tariff is 17c/kWh year-round and 27c/kWh winter peak. No import usage or daily rate is disclosed. Free meter upgrade is advertised with 12-month stay condition, except The Line Company network. Solar-owner restriction is explicit; the quote form requests personal details and is not submitted.",
          assignedPublicSources[name][0],
        ),
        export_rates: {
          year_round_nzd_per_kwh: 0.17,
          winter_peak_nzd_per_kwh: 0.27,
        },
        eligibility:
          "Power packages exclusively for solar-system owners. No configured ICP eligibility determination.",
      };
    case "Telnet Energy":
      if (
        !/residential & business/i.test(text) ||
        !/discuss the offer that best suits your needs/i.test(text)
      ) {
        throw Error(
          "Telnet offer flow disclosure changed (residential=" +
            /residential & business/i.test(text) +
            ", discussion=" +
            /discuss the offer that best suits your needs/i.test(text) +
            ")",
        );
      }
      return evidence(
        name,
        "no_public_tariff",
        "Official residential energy page links only a downloadable application and says a team member will discuss the suitable offer after the form is returned. No public rate card, address/ICP preview, pricing endpoint or import fee schedule is linked or present in the page. Solar rebate/buyback amounts are also not specified.",
        assignedPublicSources[name][0],
      );
    default:
      throw Error("Unknown assigned public provider " + name);
  }
}

export const assignedPublicNames = [
  "Pulse Energy Alliance",
  "Adonis Energy",
  "PowerHub",
  "Aotea Energy",
  "Stack Energy",
  "Power Edge",
  "Telnet Energy",
];

export const assignedPublicAdapter = "providers/assigned-public-a.mjs";

const unique = (xs) =>
  [...new Set(xs)].filter(
    (x) => typeof x === "string" && x.startsWith("https://"),
  );

export function publicScrapingEntry(
  name,
  capture,
  liveValidation,
  sources = [],
  detail = {},
) {
  if (
    !assignedPublicNames.includes(name) ||
    !capture ||
    !["scraped", "no_public_tariff"].includes(capture.Status)
  ) {
    throw Error("Invalid assigned public coverage record");
  }
  const urls = unique(sources.length ? sources : [capture.Source]);
  if (!urls.length || !liveValidation || liveValidation.length < 20) {
    throw Error("Missing reproducible source or live validation");
  }
  if (capture.Status === "no_public_tariff") {
    const evidence = capture.Note ?? "";
    const routes = unique(detail.checked_routes ?? urls);
    if (evidence.length < 100 || routes.length < 2) {
      throw Error("No-tariff evidence must explain two or more checked routes");
    }
    return {
      status: "no_public_tariff",
      sources: urls,
      evidence,
      checked_routes: routes,
      live_validation: liveValidation,
      adapter: assignedPublicAdapter,
      ...detail,
    };
  }
  return {
    status: "scraped",
    sources: urls,
    live_validation: liveValidation,
    adapter: assignedPublicAdapter,
    ...detail,
  };
}

export function capturePowerEdge(
  home,
  join,
  feeText = "",
  faqText = "",
  alternateHome = "",
  termsPdfText = "",
  solarOfferText = "",
) {
  const captured = captureAssignedPublic("Power Edge", home + "\n" + join);
  const meter = home.match(
    /upgrade your meter[\s\S]{0,450}?FREE of charge[\s\S]{0,120}?minimum of 12 months[\s\S]{0,80}?exemption of The Line Company network/i,
  );
  if (!meter) {
    throw Error("Power Edge free meter upgrade terms changed");
  }
  const serviceFees = feeText ? parsePowerEdgeFeeSchedule(feeText) : [];
  const contractTerms = termsPdfText
    ? parsePowerEdgePublicContract(termsPdfText)
    : null;
  const timeSchedule = {};
  let eaLevyReference = null;
  if (faqText) {
    if (
      !/In general, Night rate is 11PM to 7AM 7 days a week/i.test(faqText) ||
      !/For Orion Network and Wellington Electricity connections, it is 9PM to 7AM 7 days a week/i.test(
        faqText,
      )
    ) {
      throw Error("Power Edge public night-rate schedule changed");
    }
    timeSchedule.general_night_hours = "23:00–07:00 daily";
    timeSchedule.orion_and_wellington_night_hours = "21:00–07:00 daily";
    timeSchedule.import_rate_values_published_in_faq = false;
    const levy = faqText.match(
      /typically around \$([\d.]+) per month for an average household/i,
    );
    if (
      !levy ||
      !/levy applies to electricity you use from the grid, but not to electricity you export/i.test(
        faqText,
      )
    ) {
      throw Error("Power Edge public EA levy disclosure changed");
    }
    eaLevyReference = {
      typical_monthly_nzd: Number(levy[1]),
      data_basis:
        "Power Edge FAQ describes this as typically around $1/month for an average household; approximate typical amount, not an exact ICP tariff.",
      applies_to:
        "Grid imports; FAQ says the levy does not apply to exported electricity.",
      tax_basis: "Not stated; amount retained as displayed.",
      source: assignedPublicSources["Power Edge"][4],
    };
  }
  if (alternateHome) {
    if (!/Peak and Off Peak import rates are available/i.test(alternateHome)) {
      throw Error("Power Edge public homepage import plan statement changed");
    }
    timeSchedule.peak_and_off_peak_import_offers_available = true;
    timeSchedule.numeric_import_prices_published = false;
    timeSchedule.import_rate_statement_source =
      assignedPublicSources["Power Edge"][5];
  }
  const homepageNoExitFee = /NO\s+exit\s+fee/i.test(alternateHome || home),
    contractBreakFee = serviceFees.find((x) => x.label === "Contract breaking");
  const exitFeeDisclosure =
    homepageNoExitFee && contractBreakFee
      ? {
          homepage_claim: "NO exit fee",
          homepage_source: assignedPublicSources["Power Edge"][5],
          fee_schedule_claim:
            "Contract breaking fee of $150, applicable for 24 months only.",
          fee_schedule_source: assignedPublicSources["Power Edge"][3],
          resolved: false,
        }
      : null;
  const solarOffer = solarOfferText
    ? parsePowerEdgeSolarOffer(solarOfferText)
    : null;
  return {
    ...captured,
    export_rate_effective_date: null,
    export_rate_tax_basis:
      contractTerms?.quoted_price_tax_basis ?? "Not stated in captured terms",
    ...(solarOffer ? { additional_solar_export_offer: solarOffer } : {}),
    free_meter_upgrade: {
      price: 0,
      minimum_stay_months: 12,
      exclusion: "The Line Company network",
    },
    service_fees: serviceFees,
    time_schedule: timeSchedule,
    ...(eaLevyReference ? { ea_levy_reference: eaLevyReference } : {}),
    ...(contractTerms ? { public_contract_pricing: contractTerms } : {}),
    ...(exitFeeDisclosure
      ? { exit_fee_disclosure_conflict: exitFeeDisclosure }
      : {}),
  };
}

export function parsePowerEdgeSolarOffer(sourceText) {
  const text = String(sourceText ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const match = text.match(/(\d+(?:\.\d+)?)c\s+power export rates/i);
  if (
    !match ||
    !/Ethical Power\s*[–-]\s*Power Packages exclusively for owners of solar systems/i.test(
      text,
    )
  ) {
    throw Error("Power Edge public solar export offer changed");
  }
  return {
    rate_nzd_per_kwh: Number(match[1]) / 100,
    rate_cents_per_kwh: Number(match[1]),
    effective_date: null,
    tax_basis: "Not stated on the landing page; amount retained as displayed.",
    eligibility:
      "Landing page describes Power Packages as exclusively for owners of solar systems; further conditions and eligibility are not published on this page.",
    source: assignedPublicSources["Power Edge"][7],
    associated_import_tariff_published: false,
  };
}

export function parsePowerEdgePublicContract(sourceText) {
  const text = String(sourceText ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const priceClause = text.match(
    /When you join Power Edge our prices to you will be based on network charges, wholesale supply and metering at a price that we will fix with you in our contract terms\./i,
  );
  if (
    !priceClause ||
    !/at least 30 days’ notice of any amendment/i.test(text) ||
    !/Prices quoted are exclusive of GST unless otherwise stated/i.test(text)
  ) {
    throw Error("Power Edge versioned public contract pricing terms changed");
  }
  return {
    source: assignedPublicSources["Power Edge"][6],
    document_version: "May 2025",
    import_price_basis:
      "Network charges, wholesale supply and metering; fixed with the customer in contract terms.",
    numeric_import_tariff_published: false,
    rate_change_notice_days: 30,
    quoted_price_tax_basis: "Exclusive of GST unless otherwise stated",
  };
}

export function parsePowerEdgeFeeSchedule(sourceText) {
  const text = String(sourceText ?? "")
    .replace(/\s+/g, " ")
    .trim();

  for (const phrase of [
    "The following service fees will apply",
    "Metering fees",
    "Dishonoured payment",
    "Late Payment Interest",
    "Paper bill / Non Direct Debit customer",
    "Upgrade to Import-Export Meter",
    "All fees include GST",
  ]) {
    if (!text.toLowerCase().includes(phrase.toLowerCase())) {
      throw Error("Power Edge service fee schedule changed: " + phrase);
    }
  }

  const specs = [
    [
      "Residential bond",
      /Bond \(minimum charge where applicable\) Residential\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Where applicable; minimum charge",
    ],
    [
      "Business bond",
      /Residential\s*\$\d+(?:\.\d{1,2})? Business\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Where applicable; minimum charge",
    ],
    [
      "New connection per ICP",
      /Each new installation control point \(where applicable\) up to \$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Up to the published maximum; where applicable",
    ],
    [
      "Temporary builder supply",
      /Temporary builder.s supply\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "When temporary builder supply is requested",
    ],
    [
      "Special meter read",
      /Including check or final read\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "For a check or final read",
    ],
    [
      "On-site investigation",
      /On-site investigation\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "For an on-site investigation",
    ],
    [
      "Fault visit same-day",
      /Same business day services, call received by 4pm\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Fault visit where fault is not a supply or metering problem; call by 4pm",
    ],
    [
      "Fault visit after-hours",
      /Weekends, public holidays and after hours \(4pm – 7am\)\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Fault visit where fault is not a supply or metering problem",
    ],
    [
      "Fault visit non-urgent",
      /Non-urgent service\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Fault visit where fault is not a supply or metering problem",
    ],
    [
      "Smart meter remote connection/disconnection",
      /Smart meter remote connection\/disconnection\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Per remote connection or disconnection",
    ],
    [
      "Connection same-day",
      /Same business day service, call received by 4pm\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Reconnection or disconnection; call by 4pm",
    ],
    [
      "Connection next business day",
      /Next business day service, call received by 4pm prior business day\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Reconnection or disconnection; call by 4pm prior business day",
    ],
    [
      "Connection after-hours",
      /Weekends, public holidays and after hours \(4pm to 7am\)\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Reconnection or disconnection",
    ],
    [
      "Special disconnection access fee",
      /Special disconnection fee \(access problems\)\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Where access problems prevent disconnection",
    ],
    [
      "Safety disconnection",
      /Temporary disconnection for safety \(business day\)\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Business-day safety disconnection",
    ],
    [
      "Disconnection for non-payment",
      /Disconnection for non-payment\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "For disconnection due to non-payment",
    ],
    [
      "Metering change visit",
      /Metering change \(where site visit needed, such as a meter change\) Electricity\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Metering change requiring a site visit; electrician work excluded",
    ],
    [
      "Import-export meter upgrade",
      /Upgrade to Import-Export Meter \(\$(\d+(?:\.\d{1,2})?) in case of switching out within less than 6 months\)\s*FREE/i,
      "NZD/event",
      "Free upgrade; $150 charge if switching out in under 6 months",
    ],
    [
      "Total disconnection and meter removal",
      /Total disconnection \(including meter removal\)\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Includes meter removal",
    ],
    [
      "Meter relocation",
      /Meter relocation\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "For meter relocation",
    ],
    [
      "Accurate meter test",
      /Per meter tested, applies if meter proves to be accurate\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Applies if tested meter proves accurate",
    ],
    [
      "PrePower meter install/removal",
      /Install or remove PrePower meter\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Subject to availability",
    ],
    [
      "PrePower balance clear",
      /Clear balance\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "PrePower service",
    ],
    [
      "PrePower keypad install/removal",
      /Install or remove keypad\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "PrePower service",
    ],
    [
      "PrePower conversion",
      /PrePower to post pay \(or reverse\)\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "For conversion between PrePower and post-pay",
    ],
    [
      "Smart meter installation",
      /Electricity Smart meter installation Install\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Electricity smart meter installation",
    ],
    [
      "Dishonoured payment",
      /Dishonoured payment\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Per dishonoured payment",
    ],
    [
      "Late payment interest",
      /Late Payment Interest\s*(\d+(?:\.\d+)?)% per month/,
      "%/month",
      "Late payment; calculated at 2% per month",
    ],
    [
      "Paper bill or non-direct-debit customer",
      /Paper bill \/ Non Direct Debit customer\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/bill",
      "Paper bill or non-direct-debit payment",
    ],
    [
      "Debt management",
      /Debt management fee\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Debt management",
    ],
    [
      "Debt site visit",
      /Debt site visit\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Debt-related site visit",
    ],
    [
      "Work cancellation",
      /Cancellation fee \(when a request for work is cancelled before it is performed or you cannot be contacted as requested\)\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Work cancelled before performance or customer cannot be contacted as requested",
    ],
    [
      "Incomplete service appointment",
      /Incomplete service fee \(If you fail to meet an arranged appointment or provide access\)\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Missed appointment or access not provided",
    ],
    [
      "Contract breaking",
      /Contract breaking fees \(applicable for 24 months only\)\s*\$(\d+(?:\.\d{1,2})?)/,
      "NZD/event",
      "Applies only within the first 24 months",
    ],
  ];
  const rows = specs.map(([label, pattern, unit, condition]) => {
    const match = text.match(pattern);
    if (!match) {
      throw Error("Power Edge published fee missing: " + label);
    }
    return {
      label,
      amount: unit === "%/month" ? Number(match[1]) : Number(match[1]),
      unit,
      gstInclusive: true,
      conditional_or_event_based: true,
      condition,
      source: assignedPublicSources["Power Edge"][3],
    };
  });
  rows.find((x) => x.label === "Import-export meter upgrade").amount = 0;
  rows.find(
    (x) => x.label === "Import-export meter upgrade",
  ).conditional_charge_nzd = 150;
  const thirdParty = text.match(
    /We may pass on fees or charges from regulatory agencies, the network operator[\s\S]{0,220}?that relate to the supply of energy or other services to you/i,
  );
  if (
    !thirdParty ||
    !/Special fees may apply for other services/i.test(text) ||
    !/Debt collection costs\s*All costs/i.test(text)
  ) {
    throw Error("Power Edge additional pass-through fee disclosure changed");
  }
  rows.push({
    label: "Third-party network, metering and regulatory charges",
    amount: null,
    unit: "at-cost pass-through",
    gstInclusive: null,
    conditional_or_event_based: true,
    condition: thirdParty[0].replace(/\s+/g, " ").trim(),
    source: assignedPublicSources["Power Edge"][3],
  });
  rows.push({
    label: "Debt collection costs",
    amount: null,
    unit: "actual costs",
    gstInclusive: null,
    conditional_or_event_based: true,
    condition: "All costs",
    source: assignedPublicSources["Power Edge"][3],
  });
  if (!/All fees include GST/i.test(text)) {
    throw Error("Power Edge fee GST disclosure missing");
  }
  return rows;
}

export function parsePulseSelectraReference(
  sourceText,
  pageLastUpdated = null,
  capturedAt = new Date().toISOString(),
) {
  const text = sourceText.replace(/\s+/g, " ");
  const start = text.search(
    /Power Shift Plan\s+Uncontrolled\s*[·|]\s*Power Shift/i,
  );
  if (start < 0) {
    throw Error("Selectra Pulse standard Power Shift reference card missing");
  }
  const tail = text.slice(start).split(/Anytime Plan/i, 1)[0];
  const amount = tail.match(/\$([\d,]+)\s*\/\s*year/i);
  const read = (label, re) => {
    const m = tail.match(re);
    if (!m) {
      throw Error("Selectra Pulse Power Shift rate missing: " + label);
    }
    return Number(m[1]) / 100;
  };
  const result = {
    plan: "Power Shift Plan",
    eligibility: "Standard user",
    daily_nzd_per_day: read("daily", /Daily\s+([\d.]+)c/i),
    weekday_peak_nzd_per_kwh: read(
      "weekday peak",
      /Weekdays\s*-\s*peak\s+([\d.]+)c/i,
    ),
    weekday_off_peak_nzd_per_kwh: read(
      "weekday off-peak",
      /Weekdays\s*-\s*off-peak\s+([\d.]+)c/i,
    ),
    weekday_night_nzd_per_kwh: read(
      "weekday night",
      /Weekdays\s*-\s*night\s+([\d.]+)c/i,
    ),
    source: "https://selectra.nz/energy/providers/pulse-energy",
    data_basis:
      "Selectra says its Energy Core database records retailer-published rates for each network; this is a third-party comparable rate reference, not a Pulse quote.",
    tax_basis: "GST-inclusive per Selectra Auckland comparator",
    network: "Vector Auckland",
    captured_at: capturedAt,
    page_last_updated: pageLastUpdated,
    typical_annual_price_nzd: amount
      ? Number(amount[1].replaceAll(",", ""))
      : null,
    typical_annual_usage_kwh: 7000,
  };
  if (
    !/Daily\s+[\d.]+c[\s\S]{0,250}Weekdays\s*-\s*peak[\s\S]{0,80}Weekdays\s*-\s*off-peak[\s\S]{0,80}Weekdays\s*-\s*night/i.test(
      tail,
    )
  ) {
    throw Error(
      "Selectra Pulse standard Power Shift reference rate sequence changed",
    );
  }
  if (
    ![
      result.daily_nzd_per_day,
      result.weekday_peak_nzd_per_kwh,
      result.weekday_off_peak_nzd_per_kwh,
      result.weekday_night_nzd_per_kwh,
    ].every(Number.isFinite) ||
    result.daily_nzd_per_day <= 0
  ) {
    throw Error("Selectra Pulse rate values invalid");
  }
  return result;
}

export function parsePulseKiwiSwitchReference(
  sourceText,
  capturedAt = new Date().toISOString(),
) {
  const text = String(sourceText ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const citation = text.match(
    /Prices from Billy \(billy\.govt\.nz, the Electricity Authority’s comparison site\) for an Auckland \(Vector network\) address, GST included, (\d{1,2} \w+ \d{4})\. Standard user\./i,
  );
  const pulse = text.match(
    /Pulse Energy[\s\S]*?Power Shift plan: \$([\d.]+) a day; weekdays peak ([\d.]+)c, off-peak ([\d.]+)c, night ([\d.]+)c; weekend rates are half \(([\d.]+)c, ([\d.]+)c, ([\d.]+)c\)/i,
  );
  if (!citation || !pulse) {
    throw Error("KiwiSwitch dated Billy Pulse Power Shift rate card missing");
  }
  const rates = pulse.slice(1).map(Number);
  if (rates.some((x) => !Number.isFinite(x) || x <= 0)) {
    throw Error("KiwiSwitch Pulse rate values invalid");
  }
  const [
    daily,
    peak,
    offPeak,
    night,
    weekendPeak,
    weekendOffPeak,
    weekendNight,
  ] = rates;
  return {
    plan: "Power Shift Plan",
    eligibility: "Standard user",
    daily_nzd_per_day: daily,
    weekday_peak_nzd_per_kwh: peak / 100,
    weekday_off_peak_nzd_per_kwh: offPeak / 100,
    weekday_night_nzd_per_kwh: night / 100,
    weekend_peak_nzd_per_kwh: weekendPeak / 100,
    weekend_off_peak_nzd_per_kwh: weekendOffPeak / 100,
    weekend_night_nzd_per_kwh: weekendNight / 100,
    source: "https://kiwiswitch.co.nz/power-companies/",
    data_basis: `Third-party comparison citing the Electricity Authority Billy result for an Auckland (Vector) address, GST included, ${citation[1]}; not a Pulse quote or a retailer tariff effective date.`,
    tax_basis: "GST-inclusive per KiwiSwitch citation to Billy",
    network: "Vector Auckland",
    captured_at: capturedAt,
    billy_checked_date: citation[1],
    typical_annual_usage_kwh: 8000,
  };
}

export function parsePulsePowerCompareReference(
  sourceText,
  frontendContext = "",
  capturedAt = new Date().toISOString(),
) {
  const text = String(sourceText ?? "").replace(/\s+/g, " ");
  const context = String(frontendContext ?? "").replace(/\\/g, "");
  const explicitApproximation =
    /The price is approximate, it is calculated from the data entered and may differ from your actual monthly bill/i.test(
      text + " " + context,
    );
  const estimatedPriceLabel =
    /Estimated price\s*\$[\d,.]+\s*\/\s*30 days/i.test(text);
  if (!explicitApproximation && !estimatedPriceLabel) {
    throw Error("Power Compare Pulse estimate disclosure missing");
  }
  const amount = (label, re) => {
    const m = text.match(re);
    if (!m) {
      throw Error("Power Compare Pulse amount missing: " + label);
    }
    return Number(m[1]);
  };
  const daily = amount("daily charge", /Daily charge\s*\$([\d.]+)\s*\/day/i);
  const anytime = amount("anytime", /Anytime\s*\$([\d.]+)\s*\/kWh/i);
  const controlled = amount("controlled", /Controlled\s*\$([\d.]+)\s*\/kWh/i);
  const night = amount("night", /Night\s*\$([\d.]+)\s*\/kWh/i);
  const inclusive = amount("inclusive", /Inclusive\s*\$([\d.]+)\s*\/kWh/i);
  const day = amount("day", /Day\s*\$([\d.]+)\s*\/kWh/i);
  const nightOnly = amount("night only", /Night Only\s*\$([\d.]+)\s*\/kWh/i);
  const estimate = amount(
    "30-day estimate",
    /Estimated price\s*\$([\d.]+)\s*\/30 days/i,
  );
  const credit = amount("welcome credit", /Welcome Credit\s*\$([\d.]+)/i);
  if (
    !/Price Promise Standard/i.test(text) ||
    !/Usage\s+Standard/i.test(text) ||
    !/12 months/i.test(text) ||
    !/until 31 December 2026/i.test(text) ||
    !/pro-rata portion of the \$180 joining credit/i.test(text)
  ) {
    throw Error("Power Compare Pulse offer or credit terms changed");
  }
  if (
    ![
      daily,
      anytime,
      controlled,
      night,
      inclusive,
      day,
      nightOnly,
      estimate,
      credit,
    ].every((x) => Number.isFinite(x) && x > 0)
  ) {
    throw Error("Power Compare Pulse rate invalid");
  }
  const usageMatch = context.match(
    /"consumption_context"\s*:\s*\{"region_id"\s*:\s*(\d+)[^}]*"usage"\s*:\s*\{"days"\s*:\s*(\d+),\s*"cons"\s*:\s*\[(\d+(?:\.\d+)?)\]\}/,
  );
  if (!usageMatch || !/"usageIsDefault"\s*:\s*true/.test(context)) {
    throw Error("Power Compare default consumption context missing");
  }
  const regionId = Number(usageMatch[1]),
    days = Number(usageMatch[2]),
    usage = Number(usageMatch[3]);
  const formula = daily * days + anytime * usage;
  if (Math.abs(formula - estimate) > 0.02) {
    throw Error(
      "Power Compare Pulse 30-day amount no longer matches its exposed default usage context",
    );
  }
  const network =
    regionId === 2 && /"2"\s*:\s*"Auckland"/.test(context)
      ? "Auckland (Power Compare default context)"
      : "Power Compare region id " + regionId;
  return {
    plan: "Price Promise Standard (Standard User)",
    source:
      "https://www.powercompare.co.nz/plan/pulse-energy-freedom-standard?media=print",
    data_basis: explicitApproximation
      ? "Third-party public plan page; explicitly says its estimate is approximate, is based on default data and may differ from the actual monthly bill."
      : "Third-party public plan page; card labels its 30-day amount “Estimated price”; not a Pulse quote.",
    approximate_estimate_disclaimer_observed: explicitApproximation,
    price_label_observed: estimatedPriceLabel
      ? "Estimated price"
      : "Approximation disclaimer",
    tax_basis:
      "No GST basis stated on the plan page; consumer-facing amounts are used as displayed.",
    network,
    configured_icp_qualification: false,
    daily_nzd_per_day: daily,
    anytime_nzd_per_kwh: anytime,
    controlled_nzd_per_kwh: controlled,
    night_nzd_per_kwh: night,
    inclusive_nzd_per_kwh: inclusive,
    day_nzd_per_kwh: day,
    night_only_nzd_per_kwh: nightOnly,
    default_usage_kwh_per_period: usage,
    default_period_days: days,
    displayed_estimate_30_days_nzd: estimate,
    displayed_estimate_formula: `$${daily}/day × ${days} days + $${anytime}/kWh × ${usage} kWh`,
    welcome_credit_nzd: credit,
    credit_code: "180OFF",
    credit_expires: "2026-12-31",
    minimum_term_months: 12,
    early_exit_credit_repayment:
      "Pro-rata portion of $180 repaid based on days remaining; falls to zero after 12 months.",
    new_residential_customers_only: true,
    fixed_price: false,
    captured_at: capturedAt,
  };
}

export function parsePulsePricePromiseSchedule(sourceText) {
  const text = String(sourceText ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const required = [
    "Product Schedule for Pulse Energy Price Promise",
    "Price Promise refers to any discount that was given at the time of sign up",
    "Discounts apply to your account for 12 months from the date you sign up",
    "This discount is non transferrable to other properties, accounts, or networks",
    "Your Energy rates include Delivery Charges, Network Services, Metering, Billing and the Electricity Authority Levy",
    "Pulse Energy seeks to pass through Network Service Charges in accordance with Our Standard Terms",
  ];

  for (const phrase of required) {
    if (!text.toLowerCase().includes(phrase.toLowerCase())) {
      throw Error("Pulse Price Promise Product Schedule changed: " + phrase);
    }
  }

  const late = text.match(/Late Payment Fee of \$(\d+(?:\.\d{1,2})?)/i);
  if (!late) {
    throw Error("Pulse Price Promise late payment fee changed");
  }
  return {
    source: assignedPublicSources["Pulse Energy Alliance"][18],
    document_version: "260301-v2",
    numeric_energy_rates_published: false,
    signup_discount: {
      duration_months: 12,
      applies_monthly_to_account: true,
      nontransferable: true,
    },
    included_components: [
      "Delivery Charges",
      "Network Services",
      "Metering",
      "Billing",
      "Electricity Authority Levy",
    ],
    delivery_charges:
      "Pulse seeks to pass through Network Service Charges in accordance with Standard Terms",
    late_payment_fee_nzd: Number(late[1]),
    late_payment_fee_condition:
      "Invoice not paid in full within 10 days after due date",
    captured_text: required,
  };
}

export function parsePulseElectricityChangeNotice(sourceText) {
  const text = String(sourceText ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (
    !/On 1 April 2026, your electricity rates will change/i.test(text) ||
    !/From 1 March\s*,?\s*you can view your new rates online by visiting our Price Plan webpage and entering your Account Number/i.test(
      text,
    ) ||
    !/There will be no changes to our Natural Gas or LPG rates at this time/i.test(
      text,
    )
  ) {
    throw Error("Pulse 1 April 2026 electricity price-change notice changed");
  }
  if (
    /\$\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:cents?|c)\s*(?:\/|per)\s*kwh|daily charge/i.test(
      text,
    )
  ) {
    throw Error(
      "Pulse price-change notice now contains numeric pricing; review tariff extraction",
    );
  }
  return {
    source: assignedPublicSources["Pulse Energy Alliance"][19],
    effective_date: "2026-04-01",
    new_rates_visible_from: "2026-03-01",
    lookup_requirement:
      "Enter the existing Pulse Account Number on the Price Plan page",
    numeric_tariff_published: false,
    notice:
      "Electricity rates change from 1 April 2026; the notice publishes no rate amounts.",
  };
}

export function parsePulseSeptemberRateNotice(sourceText) {
  const text = String(sourceText ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (
    !/From 1 September 2026,?\s*you(?:'|’)ll be able to view your new rates by visiting pulseenergy\.co\.nz\/price-info and entering your Account Number/i.test(
      text,
    )
  ) {
    throw Error("Pulse September 2026 account-rate notice changed");
  }
  if (
    /\$\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:cents?|c)\s*(?:\/|per)\s*kwh|\d+(?:\.\d+)?\s*\/day/i.test(
      text,
    )
  ) {
    throw Error(
      "Pulse September rate notice now contains numeric prices; review tariff extraction",
    );
  }
  return {
    source: assignedPublicSources["Pulse Energy Alliance"][21],
    rates_viewable_from: "2026-09-01",
    requires_existing_account_number: true,
    numeric_rates_in_notice: false,
  };
}

export function capturePulse(
  plans,
  promo,
  feeRows,
  preview,
  powerShift = "",
  rateHelp = "",
  terms = "",
  rateContactPage = "",
  productSchedule = "",
  addressQuotePage = "",
  selectraText = "",
  selectraPageLastUpdated = null,
  eligibilityHelp = "",
  priceInfo = "",
  powerCompareText = "",
  powerCompareContext = "",
  pricePromiseScheduleText = "",
  electricityChangeNotice = "",
  powerCompareUnavailableReason = "",
  kiwiSwitchText = "",
  septemberRateNoticeText = "",
) {
  const previewUnavailable =
    typeof preview === "object" &&
    preview?.status === "automation_unavailable" &&
    String(preview.reason ?? "").length > 0;
  const previewStatus =
    typeof preview === "string"
      ? preview
      : previewUnavailable
        ? "Public ICP price preview was not verified because Patchright browser automation failed: " +
          String(preview.reason)
        : "";
  const captured = captureAssignedPublic(
    "Pulse Energy Alliance",
    plans + " " + powerShift,
    { promoText: promo },
  );

  for (const phrase of [
    "7am - 11am and 5pm - 9pm",
    "11am - 5pm and 9pm - 11pm",
    "11pm - 7am",
    "eligible, and actively communicating",
  ]) {
    if (!powerShift.toLowerCase().includes(phrase.toLowerCase())) {
      throw Error(
        "Pulse Power Shift schedule or eligibility disclosure changed: " +
          phrase,
      );
    }
  }

  const fees = (feeRows ?? [])
    .filter(
      (row) =>
        row.length >= 2 &&
        /electricity|meter|bill copy|payment fee|credit refund|no access|late payment|special or final read|customer site visit|physical bill delivery|COV\s*\(|credit card surcharge|safety reconnection|lost asset fee/i.test(
          row[0],
        ),
    )
    .map(([label, amount]) => ({
      label,
      amount,
      optional_or_event_based: true,
      gstInclusive: true,
      source: assignedPublicSources["Pulse Energy Alliance"][4],
    }));
  if (terms) {
    const change = terms.match(
      /Pricing Plan Change \(one free change per annum\)[\s\S]{0,40}\$15\.00/i,
    );
    if (change) {
      fees.push({
        label: "Pricing plan change",
        amount: 15,
        first_per_year_free: true,
        subsequent_changes_nzd: 15,
        optional_or_event_based: true,
        gstInclusive: true,
        source: assignedPublicSources["Pulse Energy Alliance"][11],
      });
    }
  }
  if (
    rateContactPage &&
    (!/please leave your details below/i.test(rateContactPage) ||
      !/team will be in touch/i.test(rateContactPage) ||
      !/name/i.test(rateContactPage) ||
      !/phone/i.test(rateContactPage) ||
      !/email/i.test(rateContactPage))
  ) {
    throw Error("Pulse public rate-contact route changed");
  }
  if (!/no rates/i.test(previewStatus) && !previewUnavailable) {
    throw Error(
      "Pulse ordinary ICP price-preview response changed; review before publication",
    );
  }
  if (rateHelp && !/Saturday 12am - Sunday 11:59pm/i.test(rateHelp)) {
    throw Error("Pulse current Help Centre weekend period changed");
  }
  if (
    eligibilityHelp &&
    (!/be a new residential customer of Pulse Energy/i.test(eligibilityHelp) ||
      !/be supplied electricity by Pulse Energy at your primary residence/i.test(
        eligibilityHelp,
      ) ||
      !/satisfy our credit checking criteria/i.test(eligibilityHelp) ||
      !/standard, single-phase residential connection and not on a private network/i.test(
        eligibilityHelp,
      ))
  ) {
    throw Error(
      "Pulse current Power Shift customer eligibility article changed",
    );
  }
  if (
    priceInfo &&
    (!/There are no changes to your current electricity rates/i.test(
      priceInfo,
    ) ||
      !/New rates apply to your natural gas rates only/i.test(priceInfo) ||
      !/Prices exclude GST/i.test(priceInfo))
  ) {
    throw Error("Pulse account price-information notice changed");
  }
  if (
    addressQuotePage &&
    (!/Enter your address below to view what your rates would be on the Power Shift plan/i.test(
      addressQuotePage,
    ) ||
      !/complete your contact details/i.test(addressQuotePage))
  ) {
    throw Error("Pulse Power Shift public address-quote route changed");
  }
  const selectraReference = selectraText
    ? parsePulseSelectraReference(selectraText, selectraPageLastUpdated)
    : null;
  const kiwiSwitchReference = kiwiSwitchText
    ? parsePulseKiwiSwitchReference(kiwiSwitchText)
    : null;
  const septemberRateNotice = septemberRateNoticeText
    ? parsePulseSeptemberRateNotice(septemberRateNoticeText)
    : null;
  const powerCompareReference = powerCompareText
    ? parsePulsePowerCompareReference(powerCompareText, powerCompareContext)
    : null;
  const pricePromiseSchedule = pricePromiseScheduleText
    ? parsePulsePricePromiseSchedule(pricePromiseScheduleText)
    : null;
  const electricityPriceChange = electricityChangeNotice
    ? parsePulseElectricityChangeNotice(electricityChangeNotice)
    : null;
  if (septemberRateNotice) {
    captured.partial_components = {
      ...captured.partial_components,
      september_2026_rate_notice: septemberRateNotice,
    };
  }
  const schedule = {};
  if (productSchedule) {
    const normalizedSchedule = productSchedule.replace(/\s+/g, " ");
    for (const phrase of [
      "Your Energy rates include Delivery Charges, Network Services, Metering, Billing and Administration Charges and the Electricity Authority Levy",
      "have an eligible, and actively communicating, electricity smart meter",
      "be supplied electricity by Pulse Energy at your primary residence",
      "If your weekend consumption is over 50%",
      "Customers who have an operational export meter are not eligible",
      "3 or more continuous days",
    ]) {
      if (!normalizedSchedule.includes(phrase)) {
        throw Error(
          "Pulse public Power Shift Product Schedule changed: " + phrase,
        );
      }
    }
    if (
      !/send(?:ing)? us actual read data every 30 minutes/i.test(
        normalizedSchedule,
      )
    ) {
      throw Error(
        "Pulse public Power Shift meter-communication condition changed",
      );
    }
    schedule.source = assignedPublicSources["Pulse Energy Alliance"][13];
    schedule.document_version = "251118";
    schedule.included_components = [
      "Delivery Charges",
      "Network Services",
      "Metering",
      "Billing",
      "Administration Charges",
      "Electricity Authority Levy",
    ];
    schedule.eligibility = [
      "Eligible actively communicating smart meter",
      "Residential customer at primary residence",
      "Standard single-phase residential connection",
      "Not on a private network",
      "Operational export meter makes the customer ineligible",
    ];
    schedule.fair_use =
      "If weekend consumption exceeds 50% of total consumption, or energy is exported at the primary residence, Pulse may ask the customer to alter usage or move them to another plan with 30 days notice.";
    schedule.meter_data_condition =
      "Pulse relies on actual smart-meter data every 30 minutes. After 3 or more continuous days without it, Pulse may move the customer to a Standard plan; materially different estimates are subsequently corrected where available.";
    schedule.weekend_usage_rates =
      "Cheaper variable usage rates apply from midnight Friday to midnight Sunday compared with weekday variable rates; no numeric rates are published.";
    schedule.daily_charge_weekend =
      "Standard daily charge applies during weekend discount period.";
    schedule.numeric_rates_published = false;
  }
  return {
    ...captured,
    partial_components: {
      ...captured.partial_components,
      power_shift_daily_off_peak: true,
      power_shift_peak_hours: "07:00–11:00 and 17:00–21:00",
      power_shift_off_peak_hours: "11:00–17:00 and 21:00–23:00",
      power_shift_night_hours: "23:00–07:00",
      weekend_discount_period: rateHelp
        ? "Saturday 00:00 through Sunday 23:59 at half price (current Help Centre definition)"
        : "Friday midnight to Sunday midnight at half price (website wording; ambiguous boundary)",
      power_shift_schedule_conflict: rateHelp
        ? "Help Centre defines Saturday 00:00–Sunday 23:59; marketing page wording is midnight Friday to midnight Sunday."
        : "Help Centre schedule not captured",
      power_shift_smart_meter_requirement:
        "Eligible actively communicating smart meter required",
      unit_rates_and_discounted_amounts_published: false,
      ...(productSchedule ? { power_shift_product_schedule: schedule } : {}),
      ...(pricePromiseSchedule
        ? { price_promise_schedule: pricePromiseSchedule }
        : {}),
      ...(electricityPriceChange
        ? { electricity_price_change_notice: electricityPriceChange }
        : {}),
      ...(eligibilityHelp
        ? {
            power_shift_current_eligibility: {
              source: assignedPublicSources["Pulse Energy Alliance"][16],
              requirements: [
                "New residential Pulse customer",
                "Pulse supplies the primary residence",
                "Eligible actively communicating electricity smart meter",
                "Standard single-phase residential connection; not on a private network",
                "Satisfy Pulse credit-check criteria",
              ],
              eligibility_not_independently_verified: true,
            },
          }
        : {}),
      ...(priceInfo
        ? {
            account_price_page_notice: {
              source: assignedPublicSources["Pulse Energy Alliance"][9],
              displayed_notice:
                "The page says there are no changes to current electricity rates and that new rates apply to natural gas only.",
              notice_effective_date: "2026-10-01",
              tax_basis: "Page states prices exclude GST.",
              exact_rates_require_account_number: true,
              numeric_electricity_rates_public: false,
            },
          }
        : {}),
      ...(powerCompareReference
        ? { power_compare_reference: powerCompareReference }
        : {}),
      ...(powerCompareUnavailableReason
        ? {
            power_compare_reference_status: {
              source: assignedPublicSources["Pulse Energy Alliance"][17],
              status: "temporarily_unavailable",
              reason: powerCompareUnavailableReason,
            },
          }
        : {}),
      ...(addressQuotePage
        ? {
            power_shift_address_quote: {
              source: assignedPublicSources["Pulse Energy Alliance"][14],
              page_offers_address_qualified_rates: true,
              plan_change_requires_contact_details: true,
              configured_property_lookup_result:
                "OpenJev filled the ordinary address field; the page attempted getICPFromEMI, but the preflight was blocked because the public endpoint redirected. No suggestions or rates appeared. Patchright fallback replayed the frontend POST: the no-slash URL returned HTML rather than JSON and the slash URL returned HTTP 503. No contact or plan-change form was submitted.",
              rates_returned: false,
            },
          }
        : {}),
      ...(selectraReference
        ? { selectra_comparable_reference: selectraReference }
        : {}),
      ...(kiwiSwitchReference
        ? { kiwiswitch_comparable_reference: kiwiSwitchReference }
        : {}),
    },
    public_rate_contact_flow: rateContactPage
      ? "Official Our Rates page asks for name, phone and email so staff can provide a comparison; numeric rates are not displayed before contact."
      : "",
    service_fees: fees,
    rate_preview_result: previewUnavailable
      ? previewStatus
      : "Unable to find your rates",
  };
}

export function captureAdonis(pageText, feeDoc, regional) {
  const captured = captureAssignedPublic("Adonis Energy", pageText, {
    fees: { summary: feeDoc, ...parseAdonisFeeSchedule(feeDoc) },
    regional_schedules: regional,
  });
  if (captured.rates.length !== 3) {
    throw Error("Adonis residential tariff count changed");
  }
  return {
    ...captured,
    plan_schedule_type:
      "Auckland/general region; live public regional selectors also captured",
    not_current_export_rate:
      captured.notYetAvailableExportRate === null
        ? null
        : {
            nzd_per_kwh: captured.notYetAvailableExportRate,
            status: "Coming soon per retailer page",
          },
  };
}

export function capturePowerHub(plans, billExplainer, faq, homeText = "") {
  const captured = captureAssignedPublic("PowerHub", plans, {
    feesText: plans,
  });
  const currentAt = String(plans).match(
    /Current at\s+(\d{1,2} [A-Za-z]+ \d{4})/i,
  );
  if (!currentAt) {
    throw Error("PowerHub fee schedule publication date missing");
  }
  const effectiveDate = new Date(currentAt[1] + " UTC");
  if (!Number.isFinite(effectiveDate.getTime())) {
    throw Error("PowerHub fee schedule publication date invalid");
  }
  if (
    !/meter's daily operating and reading charge[\s\S]{0,80}passed through at cost/i.test(
      billExplainer,
    )
  ) {
    throw Error("PowerHub metering pass-through disclosure changed");
  }
  if (
    !/Vector is the exception[\s\S]{0,100}distinct charge/i.test(billExplainer)
  ) {
    throw Error("PowerHub Vector transmission explanation changed");
  }
  const answers = faq ?? {};
  const prudential =
    answers["What is the Refundable Prudential, and how much is it?"] ?? "";
  if (
    !/about 5 cents per kWh of your expected annual use/i.test(prudential) ||
    !/returned to you when you leave/i.test(prudential) ||
    !/It is not a fee/i.test(prudential)
  ) {
    throw Error("PowerHub refundable prudential disclosure changed");
  }
  const exportTerms = answers["What is the 10%, and when does it apply?"] ?? "";
  if (
    !/Only to what you export/i.test(exportTerms) ||
    !/never applies to the power you consume/i.test(exportTerms)
  ) {
    throw Error("PowerHub export fee scope changed");
  }
  if (
    !/service fee, feed-in\s*[-–:]?\s*10% of the GST-inclusive value earned from the wholesale market/i.test(
      plans,
    ) ||
    !/You keep 90%/i.test(plans)
  ) {
    throw Error("PowerHub export credit GST basis or customer share changed");
  }
  const monthly = answers["What do I actually pay each month?"] ?? "";
  if (
    !/wholesale spot price/i.test(monthly) ||
    !/2.3 cents per kWh/i.test(monthly) ||
    !/\$5\.75 a month for billing/i.test(monthly) ||
    !/include GST/i.test(monthly)
  ) {
    throw Error("PowerHub monthly charge disclosure changed");
  }
  return {
    ...captured,
    ...(homeText
      ? { membership_guidance: parsePowerHubMembershipGuidance(homeText) }
      : {}),
    fee_schedule_current_at: effectiveDate.toISOString().slice(0, 10),
    fee_schedule_current_at_display: currentAt[1],
    billing_source: assignedPublicSources.PowerHub[2],
    billing_component_terms:
      "Meter charge is MEP-set at cost. Vector transmission is a separate pass-through; public amount depends on invoice.",
    prudential: {
      status: "Refundable security, not a fee",
      estimated_nzd_per_expected_annual_kwh: 0.05,
      examples_nzd: { 10000: 500, 14000: 700, 20000: 1000 },
      based_on_actual_invoiced_requirement: true,
      returned_when_leaving: true,
      source: assignedPublicSources.PowerHub[1],
    },
    export_fee_terms: exportTerms,
    export_fee_rate_percent: 10,
    export_fee_basis: "GST-inclusive value earned from wholesale market",
    export_customer_share_percent: 90,
    export_fee_source: assignedPublicSources.PowerHub[0],
    monthly_charge_terms: monthly,
    fee_schedule_complete_statement:
      answers["Are there charges that are not on the fee schedule?"] ?? "",
  };
}

export function parsePowerHubMembershipGuidance(homeText) {
  const text = String(homeText ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (
    !/About \$300 a month or more[\s\S]{0,260}membership starts to pay/i.test(
      text,
    ) ||
    !/About \$450 a month or more[\s\S]{0,260}battery subscription starts to pay/i.test(
      text,
    ) ||
    !/half-hourly market price plus a flat 2\.3 cents a kilowatt-hour/i.test(
      text,
    ) ||
    !/Network, metering and Electricity Authority levy charges are passed through at cost/i.test(
      text,
    )
  ) {
    throw Error("PowerHub public homepage membership guidance changed");
  }
  return {
    membership_break_even_spend_nzd_per_month: 300,
    battery_subscription_break_even_spend_nzd_per_month: 450,
    operator:
      "approximately; retailer describes these as guidance thresholds, not guaranteed savings or tariff charges",
    underlying_energy_price:
      "Half-hourly market price plus 2.3c/kWh incl GST, with network, metering and EA levy passed through at cost",
    source: assignedPublicSources.PowerHub[8],
  };
}

export function extractPowerHubFaqAnswers(body, questions) {
  const text = String(body ?? "")
    .replace(/\u200b/g, "")
    .replace(/\r/g, "");
  if (!Array.isArray(questions) || questions.length === 0) {
    throw Error("PowerHub FAQ question list missing");
  }
  const positions = questions.map((q) => ({
    question: q,
    index: text.indexOf(q),
  }));
  if (positions.some((x) => x.index < 0)) {
    throw Error("PowerHub live FAQ question missing");
  }
  const answers = {};

  for (let i = 0; i < positions.length; i++) {
    const current = positions[i],
      next =
        positions
          .slice(i + 1)
          .map((x) => x.index)
          .filter((x) => x > current.index)
          .sort((a, b) => a - b)[0] ?? text.length;
    const answer = text
      .slice(current.index + current.question.length, next)
      .trim();
    if (!answer) {
      throw Error("PowerHub live FAQ answer missing: " + current.question);
    }
    answers[current.question] = answer;
  }

  return answers;
}

export function captureStack(home, quote) {
  const captured = captureAssignedPublic("Stack Energy", home + " " + quote);
  return {
    ...captured,
    checked_routes: assignedPublicSources["Stack Energy"],
    research_fallback: {
      browser: "Patchright",
      jev_attempt:
        "OpenJev read the address-first form and identified the explicit Request a quote button. Typing a benign public Auckland address failed: the live snapshot ref and unique selector both returned INVALID_ARGUMENT.",
      reason:
        "Fallback Patchright reached the same public address form, but its inline execution hit an instrumentation selector-parser TypeError while reading the page. No address was accepted and the Request a quote button remained unsubmitted.",
    },
  };
}

export function parseCnergyPublicClient(scripts) {
  const texts = Array.isArray(scripts) ? scripts : [];
  const configPattern =
    /\("(https:\/\/[a-z0-9-]+\.supabase\.co)","(sb_publishable_[A-Za-z0-9_-]+)"/i;
  const configuration = texts
    .map((text) => String(text))
    .find((text) => configPattern.test(text));
  const lookup = texts
    .map((text) => String(text))
    .find(
      (text) =>
        text.includes("get_public_intake_rates") &&
        text.includes("p_type") &&
        text.includes("p_icp"),
    );
  const match = configuration?.match(configPattern);
  if (!match || !lookup) {
    throw Error("C+nergy public pricing client or ICP lookup changed");
  }
  return { projectUrl: match[1], publishableKey: match[2], lookupFound: true };
}

export function parseCnergyPublicRates(payload) {
  const rows = Array.isArray(payload)
    ? payload
    : payload == null
      ? []
      : [payload];
  if (rows.length !== 1) {
    throw Error(
      "C+nergy ICP rate lookup must return exactly one residential plan",
    );
  }
  const row = rows[0],
    daily = Number(row?.daily_rate),
    volume = Number(row?.volume_rate);
  if (
    !Number.isFinite(daily) ||
    daily <= 0 ||
    !Number.isFinite(volume) ||
    volume <= 0
  ) {
    throw Error("C+nergy public residential daily or usage rate missing");
  }
  return {
    Name: "Residential ICP pricing plan",
    Daily: daily,
    Volume: volume,
    DailyUnit: "NZD/day",
    VolumeUnit: "NZD/kWh",
    TaxBasis: "GST-inclusive per C+nergy residential terms section 7.6",
    EffectiveDate: null,
    OtherMandatoryRecurringCharges:
      "No separate recurring charge fields returned by the public pricing plan RPC.",
    LevyTreatment:
      "The response has no separate EA levy field. The comparison uses the published plan rates without adding a levy.",
  };
}

export function captureStackRates(home, terms, quote, apply, scripts, payload) {
  const captured = captureStack(home, quote);
  parseCnergyPublicClient(scripts);
  const rate = parseCnergyPublicRates(payload);
  if (
    !/All available plans are published at www\.cnergy\.co\.nz/i.test(terms) ||
    !/all charges are stated inclusive of GST unless otherwise indicated/i.test(
      terms,
    )
  ) {
    throw Error("C+nergy published residential pricing or GST terms changed");
  }
  if (
    !/Which address is the quote for/i.test(quote) ||
    !/Which address is the quote for/i.test(apply)
  ) {
    throw Error("C+nergy ordinary public quote or ICP pricing route changed");
  }
  return {
    ...captured,
    Status: "scraped",
    Note: "Live residential ICP tariff returned by C+nergy’s public get_public_intake_rates RPC. Its terms say the Pricing Plan sets rates and charges, all available plans are published, and all charges include GST unless otherwise indicated. The public response contains daily and volumetric rates only; no separate levy, effective date or other recurring charge field is returned.",
    rates: [rate],
    public_rpc: {
      endpoint:
        "https://qgnbvaayrqqwhkiwzmbx.supabase.co/rest/v1/rpc/get_public_intake_rates",
      function: "get_public_intake_rates",
      account_type: "R",
      lookup: "Exact configured ICP; no ICP retained in output",
      client_key_type:
        "Supabase sb_publishable public client key; extracted from live first-party JS",
    },
    tax_basis: "GST-inclusive per current residential terms section 7.6",
    rate_effective_date: null,
    source_effective_date:
      "Residential terms version 1.2, October 2026; RPC does not return rate effective date.",
    pricing_gaps: [
      "RPC provides only daily and usage rates; it does not separately identify an EA levy component or an effective date. No extra levy or fee was inferred.",
    ],
    research_fallback: {
      browser: "Patchright",
      jev_attempt:
        "OpenJev discovered the RPC call in the public Next.js bundle, but the client-chunk read timed out and browser form/run actions returned INVALID_ARGUMENT.",
      reason:
        "Patchright loaded the same public application, extracted its published Supabase project and publishable key from first-party JavaScript, and replayed the frontend’s unauthenticated read-only RPC. No application or quote request was submitted.",
    },
    checked_routes: assignedPublicSources["Stack Energy"],
  };
}

export function captureTelnet(
  page,
  terms,
  _application,
  feePageChecks,
  consumerPolicy = "",
  modernPage = "",
) {
  const captured = captureAssignedPublic(
    "Telnet Energy",
    page + " " + modernPage,
  );
  if (
    !/pricing plans|energy charges/i.test(terms) ||
    !/Download application form/i.test(page) ||
    !/service fees|fees and charges|fee schedule/i.test(terms)
  ) {
    throw Error(
      "Telnet public pricing disclosure changed (pricing=" +
        /pricing plans|energy charges/i.test(terms) +
        ", page=" +
        /Download application form/i.test(page) +
        ", fees=" +
        /service fees|fees and charges|fee schedule/i.test(terms) +
        ")",
    );
  }
  if (consumerPolicy && !/conditional discounts?/i.test(consumerPolicy)) {
    throw Error("Telnet consumer-care discount statement changed");
  }
  if (
    modernPage &&
    (!/Solar-friendly/i.test(modernPage) ||
      !/generous buyback plan/i.test(modernPage) ||
      !/exclusive rebate/i.test(modernPage) ||
      /\$\s*\d|\d+(?:\.\d+)?\s*c\/kWh/i.test(modernPage))
  ) {
    throw Error("Telnet current residential solar/buyback offer changed");
  }
  return {
    ...captured,
    fee_page_checks: feePageChecks,
    consumer_policy_finding: consumerPolicy
      ? "Official Consumer Care Policy states no conditional discounts; numeric service charges are not listed."
      : "",
    document_findings:
      "Official older and current energy pages plus application and terms contain no rate card or numeric import tariff. Current energy page advertises an unquantified solar buyback/rebate. Terms refer to a separate service-fee schedule.",
  };
}

export function parseTelnetPublicPricing(exGstCards, gstCards, pageText) {
  if (
    !Array.isArray(exGstCards) ||
    !Array.isArray(gstCards) ||
    exGstCards.length !== 4 ||
    gstCards.length !== 4
  ) {
    throw Error("Telnet public Auckland plan card count changed");
  }
  if (
    !/Example prices for Auckland \(Vector network\), before GST/i.test(
      pageText,
    ) ||
    !/Prices shown are before GST/i.test(pageText) ||
    !/Prices shown include GST at 15%/i.test(pageText)
  ) {
    throw Error("Telnet region or GST disclosure changed");
  }
  const specs = [
    {
      name: "Everyday Anytime",
      user_class: "standard",
      mode: "anytime",
      restriction: "More than 8,000 kWh/year",
    },
    {
      name: "Time of Use Saver",
      user_class: "standard",
      mode: "time_of_use",
      restriction: "More than 8,000 kWh/year; smart meter required",
    },
    {
      name: "Everyday Anytime",
      user_class: "low_user",
      mode: "anytime",
      restriction:
        "Under 8,000 kWh/year; under 9,000 kWh/year in lower South Island",
    },
    {
      name: "Time of Use Saver",
      user_class: "low_user",
      mode: "time_of_use",
      restriction:
        "Under 8,000 kWh/year; under 9,000 kWh/year in lower South Island; smart meter required",
    },
  ];
  const money = (text, regex, label) => {
    const m = text.match(regex);
    if (!m) {
      throw Error("Telnet public plan component missing: " + label);
    }
    return Number(m[1]);
  };
  const plans = specs.map((spec, i) => {
    const before = exGstCards[i].replace(/\s+/g, " ").trim(),
      after = gstCards[i].replace(/\s+/g, " ").trim();
    if (
      !before.includes(spec.name) ||
      !after.includes(spec.name) ||
      !(spec.user_class === "standard" ? /STANDARD USER/i : /LOW USER/i).test(
        before,
      )
    ) {
      throw Error("Telnet public plan order/name changed: " + i);
    }
    const dailyEx = money(
        before,
        /Daily charge\s+\$([\d.]+)\s*\/day/i,
        "ex-GST daily charge",
      ),
      dailyInc = money(
        after,
        /Daily charge\s+\$([\d.]+)\s*\/day/i,
        "GST-inclusive daily charge",
      );
    const plan = {
      ...spec,
      source: assignedPublicSources["Telnet Energy"][0],
      tax_basis:
        "Auckland Vector example shown before GST; separate live toggle shows prices including 15% GST",
      daily_nzd_per_day_ex_gst: dailyEx,
      daily_nzd_per_day_inc_gst: dailyInc,
    };
    if (spec.mode === "anytime") {
      plan.anytime_nzd_per_kwh_ex_gst =
        money(
          before,
          /Anytime usage\s+([\d.]+)c\s*\/kWh/i,
          "ex-GST anytime rate",
        ) / 100;
      plan.anytime_nzd_per_kwh_inc_gst =
        money(
          after,
          /Anytime usage\s+([\d.]+)c\s*\/kWh/i,
          "GST-inclusive anytime rate",
        ) / 100;
    } else {
      plan.daytime_nzd_per_kwh_ex_gst =
        money(
          before,
          /Daytime\s+Every day\s+07:00\s*[–-]\s*21:00\s+([\d.]+)c\s*\/kWh/i,
          "ex-GST daytime rate",
        ) / 100;
      plan.night_nzd_per_kwh_ex_gst =
        money(
          before,
          /Night\s+Every day\s+21:00\s*[–-]\s*07:00\s+([\d.]+)c\s*\/kWh/i,
          "ex-GST night rate",
        ) / 100;
      plan.daytime_nzd_per_kwh_inc_gst =
        money(
          after,
          /Daytime\s+Every day\s+07:00\s*[–-]\s*21:00\s+([\d.]+)c\s*\/kWh/i,
          "GST-inclusive daytime rate",
        ) / 100;
      plan.night_nzd_per_kwh_inc_gst =
        money(
          after,
          /Night\s+Every day\s+21:00\s*[–-]\s*07:00\s+([\d.]+)c\s*\/kWh/i,
          "GST-inclusive night rate",
        ) / 100;
      plan.time_bands = {
        daytime: "Every day 07:00–21:00",
        night: "Every day 21:00–07:00",
      };
      plan.weekend_claim =
        "The page advertises cheaper weekend power. The published rates label both periods Every day and show no separate weekend price, so the comparison applies no extra weekend discount.";
    }
    return plan;
  });

  for (const [i, p] of plans.entries()) {
    const ex =
      p.mode === "anytime"
        ? p.anytime_nzd_per_kwh_ex_gst
        : p.daytime_nzd_per_kwh_ex_gst;
    const inc =
      p.mode === "anytime"
        ? p.anytime_nzd_per_kwh_inc_gst
        : p.daytime_nzd_per_kwh_inc_gst;
    if (
      Math.abs(
        p.daily_nzd_per_day_inc_gst -
          Math.round(p.daily_nzd_per_day_ex_gst * 1.15 * 100) / 100,
      ) > 0.011 ||
      Math.abs(inc - Math.round(ex * 1.15 * 1000) / 1000) > 0.0011
    ) {
      throw Error(
        "Telnet displayed GST rate does not match its stated 15% conversion for plan " +
          i,
      );
    }
  }

  return {
    network: "Vector",
    region: "Auckland example",
    effective_date: null,
    tax_rate: 0.15,
    tax_basis:
      "Retailer explicitly labels example prices before GST and provides a live With GST display at 15%; inc-GST fields preserve displayed rounding.",
    plans,
    source: assignedPublicSources["Telnet Energy"][0],
    observed_api:
      "Live public page load called GET https://energy.telnetnz.co.nz/api/account (HTTP 200); it returned account/session status, not tariff data. The four public plan cards were rendered in the first-party page.",
  };
}

export function captureTelnetPublicPricing(
  exGstCards,
  gstCards,
  pageText,
  termsText = "",
  consumerPolicy = "",
) {
  const plans = parseTelnetPublicPricing(exGstCards, gstCards, pageText);
  const terms = String(termsText).replace(/\s+/g, " "),
    policy = String(consumerPolicy).replace(/\s+/g, " ");
  if (
    terms &&
    !/We will charge you for energy supply and any other services we provide to you at the rates set out in our pricing plans/i.test(
      terms,
    )
  ) {
    throw Error("Telnet energy terms no longer refer to rates in public plans");
  }
  if (
    terms &&
    !/additional surcharges apply for payments made by credit card/i.test(terms)
  ) {
    throw Error("Telnet payment surcharge terms changed");
  }
  const exportClause = terms.match(
    /We will purchase electricity supplied by you at the rates per kWh plus GST \(if any\) that are applicable to your pricing plan by way of credit on your account/i,
  );
  if (terms && !exportClause) {
    throw Error("Telnet public export-credit GST clause changed");
  }
  if (
    policy &&
    (!/We do not charge early termination fees/i.test(policy) ||
      !/conditional discounts/i.test(policy))
  ) {
    throw Error("Telnet consumer policy public fee disclosure changed");
  }
  return {
    Retailer: "Telnet Energy",
    Status: "scraped",
    Source: plans.source,
    Note: "First-party Telnet Energy page publishes four Auckland/Vector residential examples: standard-user and low-user Everyday Anytime and Time of Use Saver rates. It states rates are before GST and the live With GST toggle shows 15%-inclusive rounded prices. The page says exact prices depend on address and calls these Auckland examples; the comparison uses them to model regional costs. An exact ICP quote requires an address. TOU needs a smart meter. Terms state export credits are based on the applicable plan rate per kWh plus GST (if any); no numeric export rate was located in the public plan cards. The page also describes cheaper weekend power but its published day and night rates are both labelled Every day and it publishes no distinct weekend rate, so none is inferred.",
    rates: plans.plans,
    tax_basis: plans.tax_basis,
    rate_effective_date: null,
    public_price_api: plans.observed_api,
    export_rate: {
      amount_nzd_per_kwh: null,
      tax_treatment:
        "Pricing plan export rate is credited at the rate per kWh plus GST (if any), as applicable to the plan; amount is not in the public Auckland plan cards.",
      source: assignedPublicSources["Telnet Energy"][2],
    },
    eligibility: {
      standard_user: "Homes using more than 8,000 kWh/year",
      low_user:
        "Homes using under 8,000 kWh/year; under 9,000 kWh/year in lower South Island",
      time_of_use: "Smart meter required",
    },
    public_weekend_claim:
      "Cheaper power on weekends is advertised without a separate numerical weekend rate; day/night card bands state they apply every day.",
    fees: {
      mandatory_recurring:
        "Daily charge and applicable usage rates shown on the public plan cards.",
      credit_card_surcharge:
        "The terms say a card surcharge applies and give no amount. The base comparison assumes payment without a credit card.",
      other_services:
        "Terms allow pass-through regulatory, network and meter-owner fees and say non-regular service charges are published on a separate schedule or provided when requested; public amount schedule was not linked from the new plans page. No unlisted recurring charge was added.",
      early_termination:
        "Consumer Care Policy says no early termination fees for residential plans.",
      conditional_discounts:
        "Consumer Care Policy says no conditional discounts on residential plans.",
    },
    exact_address_lookup: {
      route: assignedPublicSources["Telnet Energy"][1],
      jev: "Jev filled the ordinary Your address combobox, but no exact option appeared in its declared popup; no Find plans action was taken.",
      patchright:
        "Hidden Patchright typed the configured address and observed zero address suggestions. Page load called only the public GET /api/account route (HTTP 200), which returned account/session status; no ICP pricing request or rate result appeared. No property, personal, review or join action was taken.",
    },
    pricing_gaps: [
      "Plan cards are Auckland/Vector examples, not rates qualified for the exact ICP; Telnet says prices vary by address. The public plan cards do not show a numeric export credit, and the terms make GST conditional on the plan. The published Time of Use Saver claims cheaper weekend use but exposes no distinct numerical weekend price. Non-regular service fees and credit-card surcharge amounts are not published on the linked plan page; no such amount is included in the comparison.",
    ],
  };
}

export function captureAotea(
  planText,
  policyText,
  schedules,
  faqText = "",
  apiDocs = "",
) {
  const captured = captureAssignedPublic("Aotea Energy", planText, {
    planText,
    schedules: schedules.map((x) => x.source),
    policyFees: policyText,
  });
  if (!Array.isArray(schedules) || schedules.length < 3) {
    throw Error("Aotea public network schedule set incomplete");
  }
  const billing = faqText ? parseAoteaBillingFAQ(faqText) : null;
  const api = apiDocs ? parseAoteaApiAccessDocs(apiDocs) : null;
  return {
    ...captured,
    public_network_schedules: schedules.map(
      ({ source, effectiveDate, extracted }) => ({
        source,
        effectiveDate,
        extracted,
      }),
    ),
    network_rate_tables: parseAoteaNetworkSchedules(schedules),
    policy_text: policyText,
    billing_faq: billing,
    ...(api ? { customer_api_access: api } : {}),
    eligibility:
      "AE-1 installation is the published prerequisite. The Power Plan page calls the $20/month plan optional and says customers may keep their existing retailer; the public FAQ says the customer must switch to Aotea and that setup includes a switch. Public eligibility claims conflict; no switch was initiated.",
  };
}

export function parseAoteaHardwareOptions(productText) {
  const text = String(productText ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  const options = [];

  for (const inverterKw of [6, 8, 10]) {
    const marker = `${inverterKw === 6 ? "6 kw" : inverterKw === 8 ? "8 kw" : "10kw"} hybrid inverter`;
    const at = text.indexOf(marker);
    if (at < 0) {
      throw Error("Aotea published " + marker + " product card missing");
    }
    const start = text.lastIndexOf("ae-1 • 16 kwh", at);
    if (start < 0) {
      throw Error("Aotea battery model label missing before " + marker);
    }
    const segment = text.slice(start, at),
      raw = segment.match(/\$\s*([\d, ]{4,})\s*$/)?.[1];
    if (!raw) {
      throw Error("Aotea published hardware price missing for " + marker);
    }
    const price = Number(raw.replace(/\D/g, ""));
    if (!Number.isFinite(price) || price <= 0) {
      throw Error("Aotea published hardware price invalid for " + marker);
    }
    options.push({
      battery_capacity_kwh: 16,
      inverter_capacity_kw: inverterKw,
      price_nzd: price,
    });
  }

  const installation = text.match(
    /Standard installation\s+\$\s*([\d, ]{4,})\s*\*/i,
  )?.[1];
  if (!installation) {
    throw Error("Aotea standard installation price missing from product page");
  }
  const installationNzd = Number(installation.replace(/\D/g, ""));
  if (!Number.isFinite(installationNzd) || installationNzd <= 0) {
    throw Error("Aotea standard installation price invalid");
  }
  if (
    !/Includes labour, wiring, mounting, commissioning, and full electrical compliance|includes labour, wiring, mounting, commissioning, compliance certification, inspection and network fees/i.test(
      text,
    )
  ) {
    throw Error("Aotea standard installation scope changed");
  }
  return {
    source: assignedPublicSources["Aotea Energy"][6],
    options,
    installation_nzd: installationNzd,
    installation_tax_basis: "Not stated on the public product page",
  };
}

export function parseAoteaApiAccessDocs(sourceText) {
  const text = String(sourceText ?? "")
    .replace(/\s+/g, " ")
    .trim();

  for (const phrase of [
    "Every endpoint an Aotea Energy API key can call",
    "send it as a Bearer token",
    "Keys only read data, and only for batteries your account can see",
    "pricing:read",
    "Cost summaries, tariff rates and the daily fixed charge",
  ]) {
    if (!text.toLowerCase().includes(phrase.toLowerCase())) {
      throw Error("Aotea public API access documentation changed: " + phrase);
    }
  }

  const period =
    "Prices are the wholesale price at the installation's GXP plus the network rate, in $/kWh before GST and the levy.";
  const billingData =
    "Each period's import is priced at the wholesale price at the installation's GXP plus the network import rate, and its export at the wholesale price plus any network export credit.";
  const billingPeriod =
    "Each half hour is priced on its own: the wholesale price at the installation's GXP, the EDB's network rates and the Electricity Authority levy, with GST added to the import charges (exports are paid GST free).";

  for (const phrase of [period, billingData, billingPeriod]) {
    if (!text.toLowerCase().includes(phrase.toLowerCase())) {
      throw Error("Aotea public API billing formula changed: " + phrase);
    }
  }

  return {
    source: assignedPublicSources["Aotea Energy"][5],
    authentication: "Bearer API key created inside the Aotea app",
    key_scope: "pricing:read",
    account_scope: "Only batteries visible to the key owner account",
    public_anonymous_tariff_catalogue: false,
    available_customer_data:
      "Authenticated battery-specific cost summaries, tariff rates and daily fixed charge; not an unauthenticated public regional tariff catalogue.",
    tariff_formula: {
      source_type:
        "Public API documentation; the described endpoints require an account-created bearer key and only expose batteries that account can access.",
      battery_period: {
        formula:
          "Wholesale GXP price + network rate, before GST and Electricity Authority levy.",
        fixed_daily_charge_included: false,
      },
      billing_data: {
        import: "Per half-hour wholesale GXP price + network import rate.",
        export:
          "Per half-hour wholesale GXP price + network export credit when applicable.",
        fixed_daily_charge_included: false,
      },
      billing_period: {
        formula:
          "Per half-hour wholesale GXP price + EDB network rates + Electricity Authority levy.",
        imports_tax: "GST added to import charges.",
        exports_tax: "Exports are paid GST-free.",
      },
    },
  };
}

export function parseAoteaBillingFAQ(text) {
  const t = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (
    !/What does the power plan cost\?/i.test(t) ||
    !/\$20 a month/i.test(t) ||
    !/no markup on power/i.test(t) ||
    !/passed through at cost/i.test(t) ||
    !/Do I have to switch from my current provider\?/i.test(t) ||
    !/Yes[.!]?\s+We handle the switchover/i.test(t) ||
    !/Why do I need to be on your power plan\?/i.test(t) ||
    !/licensed electricity retailer/i.test(t)
  ) {
    throw Error("Aotea public retail and billing FAQ changed");
  }
  return {
    source: "https://www.aoteaenergy.com/faq",
    plan_fee_nzd_per_month: 20,
    fee_statement:
      "FAQ says $20/month is the whole fee and energy/network charges are passed through at cost with no markup.",
    switching_statement:
      "FAQ says the customer must switch to Aotea and that setup includes the switch.",
    conflicts_with_power_plan_page:
      "Power Plan page calls the plan optional and says the customer may keep their existing retailer.",
  };
}

export function parseAoteaNetworkSchedules(schedules) {
  if (!Array.isArray(schedules) || schedules.length < 3) {
    throw Error("Aotea regional schedule set incomplete");
  }
  return schedules.map(({ source, effectiveDate, extracted }) => {
    const text = String(extracted ?? ""),
      flat = text.replace(/\s+/g, " ").trim();
    if (
      !/^https:\/\/(?:framerusercontent\.com|offload-assets\.framercoder\.com)\//.test(
        source ?? "",
      )
    ) {
      throw Error("Unexpected Aotea network schedule source");
    }
    if (
      !effectiveDate ||
      !flat.includes("Effective " + effectiveDate) ||
      !/All prices exclude GST/i.test(flat) ||
      !/Residential and General Network Rates \(excl\. GST\)/i.test(flat)
    ) {
      throw Error("Aotea network schedule date or GST basis missing");
    }
    const region = flat
      .match(/NETWORK PRICING SCHEDULE\s+([^·]+?)\s+·/)?.[1]
      ?.trim();
    if (!region) {
      throw Error("Aotea network name missing");
    }
    const periodsStart = flat.indexOf("TOU Period Definitions"),
      ratesStart = flat.indexOf("Residential and General Network Rates");
    if (periodsStart < 0 || ratesStart <= periodsStart) {
      throw Error("Aotea regional TOU definitions missing");
    }
    const periodDefinitions = flat.slice(periodsStart, ratesStart).trim();
    const weekendRates = flat.match(
      /Weekend rate\s*\((\d+\.\d+)¢\/kWh low user,\s*(\d+\.\d+)¢\/kWh standard\)/i,
    );
    const superOffPeak =
      /Super Off Peak \(3:00 am – 5:00 am\) currently has a \$0\.00 rate for all residential categories/i.test(
        flat,
      );
    const codes = [
      ...new Set(
        [
          ...flat.matchAll(
            /\b((?:AR|WR)H[LS][CUD]|RLUC|RSUC|GSUC|URES|RES|RSU|RSC)\b/g,
          ),
        ].map((m) => m[1]),
      ),
    ];
    if (!codes.length) {
      return {
        network: region,
        effective_date: effectiveDate,
        tax_basis: "GST-exclusive as stated; consumer gross derived at 15% GST",
        delivery_description: null,
        period_definitions: periodDefinitions,
        smart_meter_required: /HHR smart meters/i.test(flat),
        rates: [],
        normalization_status: "no_supported_residential_category",
        source,
      };
    }
    const rates = codes.map((code) => {
      const at = flat.search(new RegExp("\\b" + code + "\\b")),
        prefix = flat.slice(Math.max(0, at - 150), at);
      const row = prefix
        .replace(/\s+/g, " ")
        .match(
          /([\d]+\.\d+)\s+([\d]+\.\d+)\s+([\d]+\.\d+)\s+(?:(\d+\.\d+)|—|-)\s+\(([\d]+\.\d+)\)\s+(?:(\d+\.\d+)|—|-)?\s*$/,
        );
      if (!row) {
        throw Error("Aotea residential tariff row missing for " + code);
      }
      const [
        ,
        dailyRaw,
        peakRaw,
        offPeakRaw,
        shoulderRaw,
        injectionPeakRaw,
        injectionOffPeakRaw,
      ] = row;
      const dailyCentsPerDay = Number(dailyRaw),
        peakCentsPerKwh = Number(peakRaw),
        offPeakCentsPerKwh = Number(offPeakRaw),
        shoulderCentsPerKwh = shoulderRaw ? Number(shoulderRaw) : null,
        injectionPeakCentsPerKwh = Number(injectionPeakRaw),
        injectionOffPeakCentsPerKwh = injectionOffPeakRaw
          ? Number(injectionOffPeakRaw)
          : null;
      const priorCodeAt = Math.max(
        flat.lastIndexOf("Code", at),
        ...codes
          .filter((x) => x !== code)
          .map((x) => flat.lastIndexOf(x, at - 1)),
      );
      const categoryName = flat
        .slice(
          Math.max(
            0,
            priorCodeAt +
              (priorCodeAt < 0
                ? 0
                : priorCodeAt === flat.lastIndexOf("Code", at)
                  ? 4
                  : code.length),
          ),
          at,
        )
        .trim()
        .replace(/\s+/g, " ")
        .replace(
          /\s+\d+\.\d+\s+\d+\.\d+\s+\d+\.\d+\s+(?:\d+\.\d+|—|-)\s+\(\d+\.\d+\)\s+(?:\d+\.\d+|—|-)?$/,
          "",
        );
      const weekendCentsPerKwh = weekendRates
        ? /^U?RES$/.test(code)
          ? Number(weekendRates[1])
          : /^RS[UC]$/.test(code)
            ? Number(weekendRates[2])
            : null
        : null;
      const gross = (value) =>
        value === null ? null : Number(((value / 100) * 1.15).toFixed(8));
      return {
        category: code,
        category_name: categoryName,
        daily_nzd_ex_gst: dailyCentsPerDay / 100,
        peak_nzd_per_kwh_ex_gst: peakCentsPerKwh / 100,
        off_peak_nzd_per_kwh_ex_gst: offPeakCentsPerKwh / 100,
        shoulder_nzd_per_kwh_ex_gst:
          shoulderCentsPerKwh === null ? null : shoulderCentsPerKwh / 100,
        weekend_nzd_per_kwh_ex_gst:
          weekendCentsPerKwh === null ? null : weekendCentsPerKwh / 100,
        super_off_peak_nzd_per_kwh_ex_gst: superOffPeak ? 0 : null,
        injection_peak_credit_nzd_per_kwh_ex_gst:
          -injectionPeakCentsPerKwh / 100,
        injection_off_peak_credit_nzd_per_kwh_ex_gst:
          injectionOffPeakCentsPerKwh === null
            ? null
            : -injectionOffPeakCentsPerKwh / 100,
        daily_nzd_inc_gst: gross(dailyCentsPerDay),
        peak_nzd_per_kwh_inc_gst: gross(peakCentsPerKwh),
        off_peak_nzd_per_kwh_inc_gst: gross(offPeakCentsPerKwh),
        shoulder_nzd_per_kwh_inc_gst: gross(shoulderCentsPerKwh),
        weekend_nzd_per_kwh_inc_gst: gross(weekendCentsPerKwh),
        super_off_peak_nzd_per_kwh_inc_gst: superOffPeak ? 0 : null,
        gst_rate: 0.15,
      };
    });
    const delivery =
      flat.match(
        /(?:Total delivery price including distribution and transmission|Full delivery price including distribution and transmission|Total delivery price including distribution, pass-through, and transmission)/i,
      )?.[0] ?? null;
    return {
      network: region,
      effective_date: effectiveDate,
      tax_basis: "GST-exclusive as stated; consumer gross derived at 15% GST",
      delivery_description: delivery,
      period_definitions: periodDefinitions,
      smart_meter_required: /HHR smart meters/i.test(flat),
      rates,
      source,
    };
  });
}

export function parseVectorTransmissionSchedule(
  text,
  source = "https://media.vector.co.nz/production/documents/electricitypricescheduleseffectivefrom1april2026.pdf",
) {
  const t = String(text ?? "")
      .replace(/\s+/g, " ")
      .trim(),
    section = t.match(
      /Prices for transmission \(excluding GST\)([\s\S]*?)Monthly invoice amount/i,
    )?.[1];
  if (
    !section ||
    !t.includes(
      "Customer’s GXP percentage share x GXP price for transmission x 100,000",
    )
  ) {
    throw Error(
      "Vector public GXP transmission table or billing formula missing",
    );
  }
  if (
    !/^https:\/\/media\.vector\.co\.nz\/production\/documents\/electricitypriceschedule.*\.pdf$/i.test(
      source,
    )
  ) {
    throw Error("Unexpected Vector transmission schedule source");
  }
  const effectiveDate =
    t.match(
      /(?:Effective\s*:\s*|Effective from\s+|Prices effective\s+)(\d{1,2} April \d{4})/i,
    )?.[1] ?? null;
  if (!effectiveDate) {
    throw Error("Vector transmission schedule effective date missing");
  }
  const codes = [
    "HEP",
    "HOB",
    "MNG",
    "OTA",
    "PAK",
    "PEN",
    "ROS",
    "TAK",
    "WIR",
    "ALB",
    "HEN",
    "LFD",
    "SVL",
    "WEL",
    "WRD",
  ];
  const rates = codes.map((code) => {
    const at = section.search(new RegExp("\\b" + code + "\\b"));
    const next = Math.min(
      ...codes
        .filter((x) => x !== code)
        .map((x) => section.search(new RegExp("\\b" + x + "\\b")))
        .filter((x) => x > at),
    );
    const row =
      at < 0
        ? null
        : section
            .slice(
              at + code.length,
              Number.isFinite(next) ? next : section.length,
            )
            .match(/^\s*([A-Za-z][A-Za-z ]*?)\s+(\d+\.\d{4})\b/);
    if (!row) {
      throw Error("Vector transmission GXP row missing for " + code);
    }
    return {
      gxp_code: code,
      gxp_name: row[1].trim(),
      monthly_nzd_per_0_001_percent_gxp_share_ex_gst: Number(row[2]),
      region: [
        "HEP",
        "HOB",
        "MNG",
        "OTA",
        "PAK",
        "PEN",
        "ROS",
        "TAK",
        "WIR",
      ].includes(code)
        ? "Auckland"
        : "Northern",
    };
  });
  if (!/historic GXP total energy usage \(year to September 2025\)/i.test(t)) {
    throw Error("Vector GXP share basis changed");
  }
  const sourceEvidenceText = [
    t.match(/Effective\s*:\s*\d{1,2} April \d{4}/i)?.[0],
    `Prices for transmission (excluding GST) ${section} Monthly invoice amount`,
    "historic GXP total energy usage (year to September 2025)",
    t.match(
      /Customer’s GXP percentage share x GXP price for transmission x 100,000/i,
    )?.[0],
  ].join("\n");
  return {
    effective_date: effectiveDate,
    tax_basis:
      "GST-exclusive as stated; no household gross amount derived because the GXP allocation factor is required",
    gxp_share_basis:
      "Historic GXP total energy usage, year to September 2025; ICP retailer attribution at 31 December 2025",
    invoice_formula:
      "Customer GXP percentage share × GXP price for transmission × 100000, plus wash-up",
    rate_unit: "NZD per month per 0.001% GXP share",
    source_evidence_text: sourceEvidenceText,
    rates,
    source,
  };
}

export function parseIntellihubMeteringSupport(text, auditText) {
  const t = String(text ?? "")
      .replace(/\s+/g, " ")
      .trim(),
    audit = String(auditText ?? "")
      .replace(/\s+/g, " ")
      .trim();
  if (
    !/Your retailer is the company that sells you electricity and sends your bill\. They manage your account, plan, and billing/i.test(
      t,
    ) ||
    !/Billing, account or plan questions\s+Contact your energy retailer/i.test(
      t,
    ) ||
    !/uses the MTRX identifier in all cases/i.test(audit)
  ) {
    throw Error("Intellihub public support or MEP identifier evidence changed");
  }
  return {
    provider: "Intellihub Limited",
    mep_identifier: "MTRX",
    billing_scope:
      "Retailer handles account and billing questions; the checked public support page and MEP audit contain no residential lease amount.",
    numeric_lease_rate_nzd_per_day: null,
    residential_lease_amount_in_checked_sources: false,
    support_source: "https://www.intellihub.com.au/help-centre/nz-customers/",
    identifier_source:
      "https://www.ea.govt.nz/documents/5193/Intellihub_Limited_-_6_May_Audit_report.pdf",
  };
}

export function adonisLiveValidation(captured) {
  return captured.rates
    .map(
      (x) =>
        `${x.Name}: $${x.Daily.toFixed(3)}/day; $${x.Peak.toFixed(3)}/kWh peak, $${x.OffPeak.toFixed(3)}/kWh off-peak inclusive of $${x.Levy.toFixed(4)}/kWh levy`,
    )
    .join("; ");
}

export function powerHubLiveValidation(captured) {
  const service = captured.fees.find(
    (x) => x.Label === "Consumption service",
  )?.Amount;
  const levy = captured.fees.find((x) => x.Label === "Levy")?.Amount;
  return `Live public schedule (current at ${captured.fee_schedule_current_at_display}): ${(service * 100).toFixed(1)}c/kWh consumption service; $${captured.fees.find((x) => x.Label === "Billing")?.Amount.toFixed(2)}/month billing; ${(levy * 100).toFixed(4)}c/kWh Authority levy; Cat 1 memberships $${captured.membership.join(", $")}; metering and Vector transmission are passed through, with household allocation inputs unresolved.`;
}

export function parseRateGateAucklandBillBenchmarks(svgTitles, pageText) {
  const titles = Array.isArray(svgTitles)
    ? svgTitles.map((x) => String(x).trim())
    : [];
  const updated =
    String(pageText ?? "").match(
      /Updated\s+(\d{1,2}\s+[A-Za-z]+\s+\d{4})/i,
    )?.[1] ?? null;
  const parse = (re, label) => {
    const found = titles.map((x) => x.match(re)).filter(Boolean);
    if (found.length !== 1) {
      throw Error(
        `RateGate Auckland ${label} bill benchmark missing or ambiguous`,
      );
    }
    return { plan: found[0][1], monthly_nzd_for_600kwh: Number(found[0][2]) };
  };
  const records = [
    {
      retailer: "Power Edge",
      ...parse(/^Power Edge · (.+) · \$(\d+(?:\.\d+)?)\/mo$/, "Power Edge"),
    },
    {
      retailer: "Pulse Energy Alliance",
      ...parse(
        /^Pulse Energy · (Power Shift Standard User) · \$(\d+(?:\.\d+)?)\/mo$/,
        "Pulse standard",
      ),
    },
  ];
  return {
    source: "https://rategate.nz/power/stats/",
    publisher: "RateGate",
    page_updated: updated,
    region: "Auckland",
    benchmark_usage_kwh: 600,
    benchmark_days: 30.4,
    tax_treatment:
      "GST and Electricity Authority levy included, as stated by RateGate.",
    methodology:
      "RateGate applies each uploaded bill’s daily and blended unit rates to a synthetic 30.4-day month at 600 kWh. Discounts, prompt-payment credits, export buy-back credits and other rebates are excluded. This is a third-party uploaded-bill comparison, not retailer-advertised pricing; the daily/unit split is not exposed and it cannot be replayed against another household’s half-hour data.",
    records,
  };
}
