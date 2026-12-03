// Public Genesis residential quote endpoints. This flow leaves applications and accounts untouched.
export const genesisSource = "https://www.genesisenergy.co.nz/join";

const termsSource = "https://www.genesisenergy.co.nz/terms-and-conditions";

const powerShoutSource =
  "https://www.genesisenergy.co.nz/offer-terms/power-shout-terms";

const powerHomeSource =
  "https://www.genesisenergy.co.nz/terms/powerhome-plan-terms";

const productsSource = "https://www.genesisenergy.co.nz/for-home/products";

const need = (condition, message) => {
  if (!condition) {
    throw Error(message);
  }
};

const money = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0;

const validDate = (s, asOf) =>
  s === null ||
  (typeof s === "string" &&
    /^\d{4}-\d{2}-\d{2}(?:[+-]\d{2}:\d{2})?$/.test(s) &&
    s.slice(0, 10) >= asOf);

export function genesisQualification(data, icp) {
  const list = data?.icpList?.electricityList;
  need(
    data?.responseStatus === "SUCCESS" &&
      Array.isArray(list) &&
      list.length === 1 &&
      list[0]?.ICPIdentifier === icp &&
      list[0].type === "Electricity" &&
      list[0].status === "ACTIVE",
    "Genesis qualification ICP mismatch",
  );
  return list[0];
}

export function genesisRates(data, icp, asOf, terms) {
  need(
    data?.ICPIdentifier === icp && data.type === "ELECTRICITY",
    "Genesis pricing ICP mismatch",
  );
  need(
    Array.isArray(data.offerList) && data.offerList.length > 0,
    "No Genesis offers",
  );
  const rates = [],
    seen = new Set();

  for (const offer of data.offerList) {
    need(
      ["STANDARD", "POWERHOMEPS50", "EVHOME", "EVHOMEPS50"].includes(
        offer.code,
      ),
      "Unreviewed Genesis offer code",
    );
    need(
      validDate(offer.effectiveToDate, asOf),
      "Expired or unknown Genesis offer end date",
    );
    need(
      offer.effectiveFromDate === null ||
        (typeof offer.effectiveFromDate === "string" &&
          /^\d{4}-\d{2}-\d{2}(?:[+-]\d{2}:\d{2})?$/.test(
            offer.effectiveFromDate,
          ) &&
          offer.effectiveFromDate.slice(0, 10) <= asOf),
      "Future or unknown Genesis offer start date",
    );
    const book = offer.priceBook,
      category = book?.category?.type;
    need(
      ["Standard", "Low"].includes(category) && book?.type === "NPA-BASIC",
      "Unknown Genesis price book",
    );
    const key = offer.code + ":" + category;
    need(!seen.has(key), "Duplicate Genesis offer/category");
    seen.add(key);
    const list = book.tariffList;
    need(
      Array.isArray(list) && list.length === 2,
      "Additional Genesis tariff components require review",
    );
    const fixed = list.find(
      (x) =>
        x.type === "FIXED" &&
        x.unitOfMeasurement === "Day" &&
        /Daily Fixed$/i.test(x.description),
    );
    const usage = list.find(
      (x) =>
        x.type === "VARIABLE" &&
        x.unitOfMeasurement === "kWh" &&
        /All Inclusive$/i.test(x.description) &&
        x.registryContentCode === "IN19" &&
        x.billingContentCode === "IN19",
    );
    for (const row of [fixed, usage]) {
      need(
        row &&
          row.pricingUnitOfMeasurement === "$" &&
          row.multiplier === null &&
          money(row.rateIncludingGST) &&
          money(row.rateExcludingGST) &&
          Math.abs(row.rateIncludingGST - row.rateExcludingGST * 1.15) <=
            0.0001,
        "Genesis GST, units or register mismatch",
      );
    }
    const ev = offer.code.startsWith("EVHOME"),
      shout = offer.code.endsWith("PS50");
    const incentive = offer.discountsAndIncentives;
    need(
      incentive?.discountRate === null &&
        incentive.creditAmount === null &&
        Array.isArray(incentive.discountList) &&
        incentive.discountList.length === 0,
      "Unknown Genesis discounts",
    );
    if (shout) {
      const hours = incentive.incentiveList;
      need(
        hours?.length === 1 &&
          hours[0].type === "PSH" &&
          hours[0].unit === "hours" &&
          money(hours[0].amount) &&
          hours[0].amount > 0,
        "Unknown Power Shout incentive",
      );
      need(terms.shout, "Power Shout terms not verified");
    } else {
      need(!incentive.incentiveList?.length, "Unknown Genesis incentive");
    }
    need(terms.general, "Genesis general terms not verified");
    if (offer.code !== "STANDARD") {
      need(terms.powerHome, "PowerHome terms not verified");
    }
    if (ev) {
      need(terms.ev, "EVHome schedule not verified");
    }
    need(
      offer.feesAndTerms?.penaltyAmount === null &&
        offer.feesAndTerms.termPeriod === null,
      "Unknown Genesis contract fee",
    );
    const note = [
      "Exact ICP; GST-inclusive published daily and all-inclusive usage rates.",
    ];
    if (category === "Low") {
      note.push(
        "Low-user eligibility depends on annual usage and primary residence.",
      );
    }
    if (ev) {
      note.push(
        "EVHome requires an eligible EV; 50% usage discount 21:00–07:00.",
      );
    }
    if (shout) {
      note.push(
        incentive.incentiveList[0].amount +
          " Power Shout hours require acceptance, booking and redemption; credit is the applicable variable hourly usage plus 1/24 of daily charge, excluding third-party/special fees. The comparison assumes no bookings and deducts no credits. [Terms](" +
          powerShoutSource +
          ").",
      );
    }
    rates.push({
      ExactICP: true,
      PublishedComplete: true,
      Restriction: ev
        ? "EV required"
        : category === "Low"
          ? "Low-user usage and residence requirements"
          : "",
      Name:
        offer.description +
        " — " +
        (category === "Low" ? "Low user" : "Standard user"),
      Daily: fixed.rateIncludingGST,
      Peak: usage.rateIncludingGST,
      OffPeak: ev ? usage.rateIncludingGST / 2 : usage.rateIncludingGST,
      PeakSchedule: ev
        ? "Genesis EVHome daily 07:00–21:00; night 21:00–07:00"
        : "Anytime",
      Note: note.join(" "),
    });
  }

  need(rates.length > 0, "No usable Genesis rates");
  return {
    Retailer: "Genesis Energy",
    Source: genesisSource,
    Status:
      "Exact ICP residential prices including GST and all-inclusive usage; EVHome schedule and Power Shout terms checked.",
    ConditionalRates: rates,
  };
}

export function genesisTerms(general, powerHome, shout, products) {
  return {
    general: /third party charges means charges, fees, levies/i.test(general),
    powerHome: /Power Shout/i.test(powerHome) && /eligib/i.test(powerHome),
    shout:
      /1\/24th of your fixed daily charge/i.test(shout) &&
      /third party charges or special charges/i.test(shout) &&
      /accept, book and redeem/i.test(shout),
    ev: /50% off variable day rates from 9pm-7am/i.test(products),
  };
}

export async function liveGenesis(page, household, asOf) {
  const icp = household.ICP;
  need(
    typeof icp === "string" && /^[A-Z0-9]{15}$/.test(icp),
    "Configured ICP invalid",
  );
  const nav = await page.goto(genesisSource, {
    waitUntil: "domcontentloaded",
    timeout: 15000,
  });
  need(
    nav?.ok() && new URL(page.url()).origin === new URL(genesisSource).origin,
    "Genesis quote page unavailable",
  );
  const post = async (path, body) => {
    const result = await page.evaluate(
      async ({ path, body }) => {
        const r = await fetch("/api/npa/proxy/" + path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        return { status: r.status, data: r.ok ? await r.json() : null };
      },
      { path, body },
    );
    need(
      result.status === 200,
      "Genesis read-only quote HTTP " + result.status,
    );
    return result.data;
  };
  genesisQualification(
    await post("supplyPoint/getICPList", {
      ICPDetail: { ICPIdentifier: icp, includeMeter: true },
      includeElectricity: true,
      includeGas: false,
    }),
    icp,
  );
  const offers = await post("online/pricing/getOffers", {
    channel: "WEB",
    campaignCodes: [],
    planTypes: ["NPA-PLUS", "NPA-BASIC", "NPA-PREMIUM"],
    supplyPoint: {
      type: "ELECTRICITY",
      ICPIdentifier: icp,
      chargeClass: "PRIMARY",
      installType: "RESIDENTIAL",
    },
  });
  const body = async (url) => {
    const r = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 15000,
    });
    need(
      r?.ok() && new URL(page.url()).origin === new URL(url).origin,
      "Genesis terms unavailable",
    );
    return (await page.locator("body").innerText()).replace(/\s+/g, " ");
  };
  const terms = genesisTerms(
    await body(termsSource),
    await body(powerHomeSource),
    await body(powerShoutSource),
    await body(productsSource),
  );
  return genesisRates(offers, icp, asOf, terms);
}
