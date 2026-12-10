// Powershop's join page prices any serviceable ICP before an account exists.
// Entering the ICP asks its public GraphQL API for a quote; no contact details
// are sent, so this stays a price lookup.
export const powershopJoinSource = "https://join.powershop.nz/";

const money = (text) => {
  const value = Number(String(text).replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(value) || value <= 0) {
    throw Error("Unreadable Powershop price");
  }
  return value;
};

// Powershop quotes each product as GST-inclusive text amounts. A time-of-use
// split whose buckets differ is refused: the quote carries no band times.
export function powershopJoinRates(quote, icp) {
  if (quote?.icpNumber !== icp || !Array.isArray(quote.products)) {
    throw Error("Powershop quote could not be tied to the requested ICP");
  }
  const rows = [];

  for (const product of quote.products) {
    const daily = product.standingRates?.filter(
      (r) => r.bandCategory === "STANDING_CHARGE",
    );
    const usage = product.consumptionRates?.filter(
      (r) => r.bandCategory === "CONSUMPTION_CHARGE",
    );
    if (
      daily?.length !== 1 ||
      !usage?.length ||
      product.capacityRates?.length
    ) {
      throw Error("Unsupported Powershop price structure");
    }
    const rates = [...new Set(usage.map((r) => money(r.formattedInclTax)))];
    if (rates.length !== 1) {
      throw Error("Powershop time-of-use bands differ and are not modelled");
    }
    const low = /LOW$/.test(product.productCode);
    rows.push({
      Name: product.name + " — " + (low ? "Low User" : "Standard User"),
      ID: product.productCode,
      Daily: money(daily[0].formattedInclTax),
      Peak: rates[0],
      OffPeak: rates[0],
      PeakSchedule: "Anytime",
      ExactICP: true,
      PublishedComplete: true,
      Restriction: low ? "Low-user usage and residence requirements" : "",
      Note:
        "Exact ICP, GST-inclusive, from Powershop's join page. Open term. " +
        "Powerpack discounts and the $150 new-customer credit are not assumed. Product " +
        product.productCode +
        ".",
    });
  }

  if (!rows.length) {
    throw Error("No Powershop products returned");
  }
  return rows;
}

export async function livePowershopJoin(page, { ICP }) {
  const quote = page.waitForResponse(
    async (r) => {
      if (
        !r.url().endsWith("/api/graphql") ||
        r.request().method() !== "POST"
      ) {
        return false;
      }
      return (await r.text().catch(() => "")).includes('"requestQuote"');
    },
    { timeout: 30000 },
  );
  await page.goto(powershopJoinSource, { waitUntil: "networkidle" });
  await page.getByRole("textbox").first().fill(ICP);
  const body = await (await quote).json();
  return {
    Retailer: "Powershop",
    Source: powershopJoinSource,
    Status: "Exact ICP price preview from the join page",
    ConditionalRates: powershopJoinRates(body.data.requestQuote.quote, ICP),
  };
}
