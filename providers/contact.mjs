export const contactSource =
  "https://journey.contact.co.nz/residential/find-a-plan";

const apiOrigin = "https://api.contact-digital-prod.net";

const terms =
  "https://contact.co.nz/getContentAsset/39cd458b-a607-4086-9a9b-213f0528b5b7/a677e4b4-b3c2-492c-ae74-9399720288b8/Contact-Residential-plan-special-terms-and-conditions.pdf?language=en";

const plans = {
  BASIC: {
    name: "Basic",
    button: "Basic plan",
    base: "IN-19",
    baseText: /^All Day Economy$/i,
  },
  FREEWEEKEND: {
    name: "Good Weekends",
    base: "GDWKNDNFP",
    baseText: /^Charged Outside of the Free Hours$/i,
    discount: "GDWKNDFP",
    discountText: /^Free Saturday & Sunday, 9AM - 5PM$/i,
    limit: 150,
    start: 540,
    end: 1020,
    days: [0, 6],
  },
  FREENIGHTS: {
    name: "Good Nights",
    base: "GDNGHTNFP",
    baseText: /^Charged Outside of the Free Hours$/i,
    discount: "GDNGHTFP",
    discountText: /^Free 9PM - Midnight, Monday To Friday$/i,
    limit: 200,
    start: 1260,
    end: 1440,
    days: [1, 2, 3, 4, 5],
  },
  GOODCHARGE: {
    name: "Good Charge",
    base: "GDCHRGDY",
    baseText: /^7AM - 9PM$/i,
    discount: "GDCHRGNT",
    discountText: /^9PM - 7AM$/i,
  },
};

function quoteCharge(rows, unit, currency) {
  if (!rows.length) {
    throw Error("Contact charge missing");
  }
  const values = rows.map((row) => {
    const inc = Number(row.ChargeGst),
      exc = Number(row.Charge);
    if (
      row.UomTimeCat?.toLowerCase() !== unit ||
      row.CurrType3 !== currency ||
      !/^\d+\.\d+$/.test(row.ChargeGst) ||
      !/^\d+\.\d+$/.test(row.Charge) ||
      Math.abs(inc - exc * 1.15) > 0.000001 ||
      inc !== Number(row.ChargePpdGst)
    ) {
      throw Error("Unexpected Contact rate unit, tax or discount");
    }
    return inc / (currency === "Cents" ? 100 : 1);
  });
  if (values.some((value) => value !== values[0])) {
    throw Error("Conflicting Contact charges");
  }
  return values[0];
}

function band(days, start, end, rate) {
  return { Days: days, Start: start, End: end, Rate: rate };
}

export function contactRate(planId, offer, request, quote, icp, date) {
  const plan = plans[planId],
    low = request.electricityUserType === "L";
  const planCampaign = offer.DynamicCampaignId;
  if (
    !plan ||
    offer.Id !== planId ||
    planCampaign?.Default !== offer.CampaignId ||
    planCampaign.Mappings?.length !== 0 ||
    !offer.Services?.every(
      (service) => service.mandatory === false || service.id === "ELEC",
    ) ||
    offer.FixedTerm !== false ||
    Number(offer.BasePPD) !== 0 ||
    request.icpNumber !== icp ||
    request.campaignId !== offer.CampaignId ||
    request.packCode !== offer.PackCode ||
    !["S", "L"].includes(request.electricityUserType) ||
    request.billingClass !== "RESI" ||
    request.status !== "connected" ||
    request.isUnmeteredLoad !== false ||
    request.registerContentCodes?.length !== 1 ||
    request.registerContentCodes[0] !== "IN-19" ||
    (plan.discount && request.ami !== "true") ||
    (planId === "FREENIGHTS" && request.isDistributedGeneration !== false)
  ) {
    throw Error("Contact property or plan qualification changed");
  }
  if (
    quote.pricingAvailable !== "Y" ||
    quote.isCapacity !== false ||
    quote.isDemand !== false ||
    !Array.isArray(quote.priceList) ||
    quote.priceList.length !== quote.total
  ) {
    throw Error("Incomplete Contact quote");
  }
  const day = date.replaceAll("-", "");
  const expires = (row) =>
    row.PriceValidTo === "99991231" ? "99991231" : row.PriceValidTo;
  const rows = quote.priceList.filter(
    (row) =>
      /^\d{8}$/.test(row.PriceValidFrom) &&
      /^\d{8}$/.test(expires(row)) &&
      row.PriceValidFrom <= day &&
      expires(row) >= day &&
      (row.RegPriceCateg === "LEVY" ||
        low ||
        row.RegPriceCateg === request.priceCategoryCode),
  );
  const description = (row) =>
    row.PriceKeyDesc?.replace(/ \(Low User\)$/i, "") ?? "";
  const group = (type, register, label) =>
    rows.filter(
      (row) =>
        row.RateType === type &&
        row.Registercode1 === register &&
        label.test(description(row)),
    );
  const dailyRows = group("EDAILYCH", "", /^Daily Charge$/i);
  const baseRows = group("ERADECON", plan.base, plan.baseText);
  const levyRows = group("LEVY", "", /^Electricity Authority Levy$/i);
  const discountRows = plan.discount
    ? group("ERADECON", plan.discount, plan.discountText)
    : [];
  if (
    [...dailyRows, ...baseRows, ...levyRows, ...discountRows].length !==
      rows.length ||
    rows.some((row) => row.CampaignId !== offer.CampaignId)
  ) {
    throw Error("Unknown or mismatched Contact charge");
  }
  const daily = quoteCharge(dailyRows, "/day", "Dollars");
  const levy =
    planId === "BASIC" || levyRows.length
      ? quoteCharge(levyRows, "/kwh", "Cents")
      : 0;
  const rate = quoteCharge(baseRows, "/kwh", "Cents");
  const discount = plan.discount
    ? quoteCharge(discountRows, "/kwh", "Cents")
    : rate;
  const peak = rate + levy,
    offPeak = discount + levy;
  let bands,
    schedule = "Anytime";
  if (plan.limit) {
    if (discount !== 0 || levy !== 0) {
      throw Error("Contact free periods have a new charge");
    }
    bands = [
      band(
        [0, 1, 2, 3, 4, 5, 6].filter((day) => !plan.days.includes(day)),
        0,
        1440,
        peak,
      ),
      band(plan.days, 0, plan.start, peak),
      band(plan.days, plan.start, plan.end, offPeak),
    ];
    if (plan.end !== 1440) {
      bands.push(band(plan.days, plan.end, 1440, peak));
    }
    schedule =
      planId === "FREEWEEKEND"
        ? "Free Saturday and Sunday 09:00–17:00"
        : "Free Monday to Friday 21:00–24:00";
  } else if (plan.discount) {
    bands = [
      band([], 0, 420, offPeak),
      band([], 420, 1260, peak),
      band([], 1260, 1440, offPeak),
    ];
    schedule = "Night rate daily 21:00–07:00";
  }
  const from = rows
    .map((row) => row.PriceValidFrom)
    .sort()
    .at(-1);
  const to = rows.map(expires).sort()[0];
  const iso = (value) => value.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
  return {
    ID: offer.CampaignId,
    Name: plan.name + " — " + (low ? "Low User" : "Standard User"),
    Daily: daily,
    Peak: peak,
    OffPeak: offPeak,
    PeakSchedule: schedule,
    Bands: bands,
    FreeUsageWeeklyLimitKWh: plan.limit ?? 0,
    ExactICP: true,
    ControlledRegisterAbsent: true,
    PublishedComplete: true,
    Restriction: low ? "Low-user usage and residence requirements" : "",
    Note:
      "Exact ICP, open term, GST-inclusive price preview. Effective " +
      iso(from) +
      (to === "99991231" ? "" : " through " + iso(to)) +
      ". " +
      (levy ? "Includes the separately itemised EA levy. " : "") +
      (plan.discount ? "Communicating smart meter required. " : "") +
      (planId === "FREENIGHTS" ? "Distributed generation excluded. " : "") +
      (plan.limit
        ? "Free usage is subject to a fair-use limit of " +
          plan.limit +
          " kWh/week. "
        : "") +
      "[Plan terms](" +
      terms +
      ").",
  };
}

export async function liveContact(browser, household, date) {
  const context = await browser.newContext();

  try {
    return await previewContact(await context.newPage(), household, date);
  } finally {
    await context.close();
  }
}

async function previewContact(page, household, date) {
  const responses = [];
  const observe = (response) => {
    const url = new URL(response.url());
    if (url.origin !== apiOrigin || !response.ok()) {
      return;
    }
    if (url.pathname === "/price/v2") {
      const request = response.request().postDataJSON();
      if (request?.icpNumber === household.ICP) {
        responses.push(
          response
            .json()
            .then((quote) => ({ request, quote }))
            .catch(() => null),
        );
      }
    } else if (url.pathname === "/plans" && url.searchParams.has("journey")) {
      offers.push(
        response
          .json()
          .then((body) => body.Plans)
          .catch(() => null),
      );
    }
  };
  const offers = [];
  const wait = async (check, duration) => {
    const start = Date.now();
    do {
      const result = await check();
      if (result) {
        return result;
      }
      await page.waitForTimeout(300);
    } while (Date.now() - start < duration);
    return null;
  };
  page.on("response", observe);

  try {
    await page.goto(contactSource, {
      waitUntil: "domcontentloaded",
      timeout: 20000,
    });
    const catalogue = await wait(
      async () =>
        (await Promise.all(offers)).find((list) =>
          list?.some((row) => row.Id === "BASIC"),
        ),
      10000,
    );
    if (!catalogue) {
      throw Error("Contact plan catalogue did not render");
    }
    if (!(await wait(() => responses.length, 2000))) {
      // The search accepts the configured postal spelling, while the selection
      // uses the normalised address and then confirms the exact registry ICP.
      const norm = (text) =>
        text
          .trim()
          .toLowerCase()
          .replace(/^(?:unit|flat|[a-z])\s+/, "")
          .replace(/\brd\b/g, "road")
          .replace(/[^a-z0-9]/g, "");
      await page
        .locator("input:visible")
        .first()
        .fill(household.Property, { timeout: 5000 });
      const selected = await wait(async () => {
        const options = await page.evaluate(() =>
          [...document.querySelectorAll("li[role=option]")].map(
            (e) => e.innerText,
          ),
        );
        const matches = options.filter(
          (value) => norm(value) === norm(household.Property),
        );
        if (matches.length !== 1) {
          return false;
        }
        return page.evaluate((text) => {
          const option = [...document.querySelectorAll("li[role=option]")].find(
            (el) => el.innerText === text,
          );
          if (!option) {
            return false;
          }
          option.click();
          return true;
        }, matches[0]);
      }, 9000);
      if (!selected) {
        throw Error("Contact did not return the exact address");
      }
      await wait(
        async () =>
          responses.length ||
          (await page.evaluate((icp) => {
            const label = [...document.querySelectorAll("body *")].findLast(
              (el) =>
                el.getBoundingClientRect().width &&
                el.innerText?.trim().endsWith("ICP: " + icp),
            );
            if (!label) {
              return false;
            }
            label.click();
            return true;
          }, household.ICP)),
        11000,
      );
      if (!(await wait(() => responses.length, 10000))) {
        throw Error("Contact did not quote the requested ICP");
      }
    }
    const rows = [];
    const missing = [];
    // Basic can start selected before qualification. Visit it after the
    // other cards so selecting it triggers a fresh property quote.
    for (const id of ["FREEWEEKEND", "FREENIGHTS", "GOODCHARGE", "BASIC"]) {
      const plan = plans[id];
      const offer = catalogue.find((row) => row.Id === id);
      if (!offer) {
        missing.push(plan.name + " (absent from catalogue)");
        continue;
      }
      const pair = async () => {
        const captured = (await Promise.all(responses)).filter(
          (entry) => entry?.request.campaignId === offer.CampaignId,
        );
        const standard = captured.findLast(
          (entry) => entry.request.electricityUserType === "S",
        );
        const low = captured.findLast(
          (entry) => entry.request.electricityUserType === "L",
        );
        return standard && low ? [standard, low] : null;
      };
      if (!(await pair())) {
        const opened = await wait(
          () =>
            page.evaluate((name) => {
              const button = [...document.querySelectorAll("button")].find(
                (b) => {
                  if (b.innerText !== "Choose plan" || b.disabled) {
                    return false;
                  }
                  for (
                    let card = b.parentElement;
                    card && card.querySelectorAll("button").length <= 2;
                    card = card.parentElement
                  ) {
                    if (
                      card.innerText
                        .split("\n")
                        .some((line) => line.trim() === name)
                    ) {
                      return true;
                    }
                  }
                  return false;
                },
              );
              if (!button) {
                return false;
              }
              button.click();
              return true;
            }, plan.button ?? plan.name),
          6000,
        );
        if (!opened) {
          missing.push(plan.name + " (price preview unavailable)");
          continue;
        }
      }
      const quotes = await wait(pair, 7000);
      if (!quotes) {
        missing.push(plan.name + " (price request incomplete)");
      }
      if (quotes) {
        try {
          rows.push(
            ...quotes.map(({ request, quote }) =>
              contactRate(id, offer, request, quote, household.ICP, date),
            ),
          );
        } catch (error) {
          missing.push(plan.name + " (" + error.message + ")");
        }
      }
    }
    if (!rows.length) {
      throw Error("No supported Contact price preview");
    }
    const status =
      rows.length === 8
        ? "Exact ICP price previews for Basic and all three Good plans"
        : "Exact ICP price previews for " +
          rows.length / 2 +
          " of four electricity-only plans" +
          (missing.length ? ". Withheld " + missing.join(", ") : "");
    return {
      Retailer: "Contact Energy",
      Source: contactSource,
      Status: status,
      ConditionalRates: rows,
    };
  } finally {
    page.off("response", observe);
  }
}
