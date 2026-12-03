export const mercurySource = "https://www.mercury.co.nz/electricity-open-term";

const origin = new URL(mercurySource).origin;

export function mercuryAddress(results, property) {
  const normalize = (value) =>
    value
      .trim()
      .toLowerCase()
      .replace(/^(?:flat|unit|[a-z])\s+/, "")
      .replace(/\brd\b/g, "road")
      .replace(/[^a-z0-9]/g, "");
  const matches = results.filter(
    (row) =>
      typeof row.address === "string" &&
      normalize(row.address) === normalize(property) &&
      /^\d+$/.test(row.dpid),
  );
  if (matches.length !== 1) {
    throw Error("Mercury did not return a unique exact address");
  }
  return String(matches[0].dpid);
}

export function mercuryCredit(catalogue) {
  const offer = catalogue.docs?.find(
    (doc) => doc.marketingSchemeId === "1YEAR" && doc.active === true,
  );
  const title = offer?.title?.match(/\$(\d+) ELECTRICITY CREDIT\*/i);
  if (
    !title ||
    !/new residential customers/i.test(offer.sidebarIntro) ||
    !/1 year term/i.test(offer.sidebarIntro) ||
    offer.mandatoryServices?.length !== 0 ||
    new URL(offer.termsLink).origin !== origin
  ) {
    throw Error("Mercury credit terms changed");
  }
  return { amount: Number(title[1]), terms: offer.termsLink };
}

export function mercuryRates(body, connection, offerId, credit = null) {
  if (
    body.offer !== offerId ||
    !["OPEN", "1YEAR"].includes(offerId) ||
    !Array.isArray(body.rates) ||
    !connection.isActive ||
    (offerId === "1YEAR" && !credit)
  ) {
    throw Error("Mercury quote unavailable");
  }
  const seen = new Set();
  return body.rates.map((rate) => {
    const flex = rate.membership === "FLEXTOU";
    const key = rate.membership + "/" + rate.name;
    if (
      seen.has(key) ||
      rate.productName !== "Electricity" ||
      !["A1", "FLEXTOU"].includes(rate.membership) ||
      !["Low User", "Standard User"].includes(rate.name) ||
      !Array.isArray(rate.charges) ||
      rate.charges.length !== (flex ? 3 : 2) ||
      (flex &&
        (!connection.amiMeter ||
          !/Off-peak: 11\.00am–4\.59pm and 9\.30pm–6\.59am/.test(
            rate.longDescription,
          ) ||
          !/Peak: 7\.00am–10\.59am and 5\.00pm–9\.29pm/.test(
            rate.longDescription,
          )))
    ) {
      throw Error("Unexpected Mercury rate type or schedule");
    }
    seen.add(key);
    const charge = (label) => {
      const matches = rate.charges.filter((row) => row.text === label);
      const value = matches[0]?.value;
      if (matches.length !== 1 || !Number.isFinite(value) || value < 0) {
        throw Error("Missing Mercury charge");
      }
      return value;
    };
    const peak = charge(flex ? "Peak" : "Inclusive"),
      offPeak = flex ? charge("Off-peak") : peak;
    const low = rate.name === "Low User";
    const note =
      "Exact ICP. GST-inclusive public quote. " +
      (flex ? "Compatible communicating meter required. " : "") +
      (credit
        ? "$" +
          credit.amount +
          " for eligible new residential customers on a 1-year electricity term. [Offer terms](" +
          credit.terms +
          ")."
        : "Open term.");
    return {
      ID: offerId + "-" + rate.membership,
      Name:
        (flex ? "Flex Rates" : "Flat Rates") +
        (credit ? " (1-year credit)" : "") +
        " — " +
        rate.name,
      Daily: charge("Daily Charge"),
      Peak: peak,
      OffPeak: offPeak,
      ExactICP: true,
      PublishedComplete: true,
      PeakSchedule: flex ? "Daily peak 07:00–11:00 and 17:00–21:30" : "Anytime",
      Bands: flex
        ? [
            [0, 420, offPeak],
            [420, 660, peak],
            [660, 1020, offPeak],
            [1020, 1290, peak],
            [1290, 1440, offPeak],
          ].map(([Start, End, Rate]) => ({ Start, End, Rate }))
        : undefined,
      IntroCreditOnce: credit?.amount,
      Restriction: low ? "Low-user usage and residence requirements" : "",
      Note: note,
    };
  });
}

export async function liveMercury(page, { ICP, Property }) {
  await page.goto(mercurySource, {
    waitUntil: "domcontentloaded",
    timeout: 15000,
  });
  if (new URL(page.url()).origin !== origin) {
    throw Error("Unexpected Mercury website");
  }
  const get = (pathname, params) =>
    page.evaluate(
      async ({ pathname, params }) => {
        const response = await fetch(
          pathname + "?" + new URLSearchParams(params),
          { signal: AbortSignal.timeout(10000) },
        );
        if (!response.ok) {
          throw Error("Mercury quote HTTP " + response.status);
        }
        return response.json();
      },
      { pathname, params },
    );
  const search = await get("/api/address/search", { query: Property });
  if (!search.success || !Array.isArray(search.searchResults)) {
    throw Error("Mercury address search failed");
  }
  const dpid = mercuryAddress(search.searchResults, Property);
  const service = await get("/api/address/service-availability", {
    dpid,
    offerId: "OPEN",
  });
  const matched = service.electricityDetails?.filter((row) => row.icp === ICP);
  if (
    !service.hasElectricity ||
    !service.isElectricityActive ||
    !service.availableServices?.includes("power") ||
    service.mandatoryServices?.length !== 0 ||
    matched?.length !== 1
  ) {
    throw Error("Mercury did not qualify the ICP");
  }
  const quote = (offerId) =>
    get("/api/offers/power", { dpid, icp: ICP, offerId });
  const open = await quote("OPEN");
  const rows = mercuryRates(open, matched[0], "OPEN");
  if (!rows.length) {
    throw Error("No Mercury power prices");
  }
  let status = "Exact ICP Flat and Flex electricity price previews";

  try {
    const [annual, terms] = await Promise.all([
      quote("1YEAR"),
      get("/api/offers", {
        depth: "2",
        limit: "1",
        "where[marketingSchemeId][equals]": "1YEAR",
      }),
    ]);
    rows.push(
      ...mercuryRates(annual, matched[0], "1YEAR", mercuryCredit(terms)),
    );
  } catch {
    status += ". One-year credit preview unavailable";
  }

  return {
    Retailer: "Mercury",
    Source: mercurySource,
    Status: status,
    ConditionalRates: rows,
  };
}
