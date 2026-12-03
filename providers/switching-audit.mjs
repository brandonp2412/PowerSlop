// The regulator counts switches that were initiated and have not been withdrawn. The report does not list open offers.
const base = "https://www.emi.ea.govt.nz/Retail/Reports/1D1AHX";

export function switchingPeriod(end) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) {
    throw Error("Invalid market period");
  }
  const d = new Date(end + "T00:00:00Z");
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== end) {
    throw Error("Invalid market period");
  }
  const next = new Date(d);
  next.setUTCDate(next.getUTCDate() + 1);
  if (next.getUTCDate() !== 1) {
    throw Error("Market period must end at month end");
  }
  next.setUTCFullYear(next.getUTCFullYear() - 1);
  return { Start: next.toISOString().slice(0, 10), End: end };
}

const display = (d) => d.split("-").reverse().join("/");

export function switchingURL(end) {
  const { Start, End } = switchingPeriod(end);
  return (
    base +
    "?" +
    new URLSearchParams({
      DateFrom: Start.replaceAll("-", ""),
      DateTo: End.replaceAll("-", ""),
      RegionType: "REG_COUNCIL",
      RegionCode: "2",
      RetailEntity: "Trader",
      MarketSegment: "Res",
      SwitchTypecode: "ALL",
      Show: "Count_Net",
    })
  );
}

export function parseSwitchingRows(rows, end) {
  const period = switchingPeriod(end),
    seen = new Set(),
    names = new Set();
  if (!Array.isArray(rows) || rows.length < 2) {
    throw Error("No switching table");
  }
  const Traders = rows.map((r) => {
    if (
      r.length !== 13 ||
      r[0] !== display(period.Start) ||
      r[1] !== display(period.End) ||
      r[2] !== "2" ||
      r[3] !== "Auckland" ||
      r[6] !== "All combined" ||
      !r[4] ||
      !r[5] ||
      seen.has(r[4]) ||
      names.has(r[5]) ||
      !r.slice(7, 10).every((x) => /^-?\d+$/.test(x))
    ) {
      throw Error("Unexpected switching record");
    }
    const [Gains, Losses, Net] = r.slice(7, 10).map(Number);
    if (
      ![Gains, Losses, Net].every(Number.isSafeInteger) ||
      Gains < 0 ||
      Losses < 0 ||
      Gains - Losses !== Net
    ) {
      throw Error("Invalid switching counts");
    }
    seen.add(r[4]);
    names.add(r[5]);
    return { Code: r[4], Retailer: r[5], Gains, Losses };
  });
  return { ...period, Source: switchingURL(end), Region: "Auckland", Traders };
}

export async function captureSwitching(browser, end) {
  const context = await browser.newContext();

  try {
    const page = await context.newPage();
    const url = switchingURL(end);
    const response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 22000,
    });
    if (!response?.ok()) {
      throw Error("Switching report unavailable");
    }
    await page
      .locator("table tbody tr")
      .first()
      .waitFor({ state: "attached", timeout: 15000 });
    const data = await page.evaluate(() => ({
      rows: [...document.querySelectorAll("table tbody tr")].map((r) =>
        [...r.cells].map((c) => c.textContent.trim()),
      ),
      filters: Object.fromEntries(
        [
          "RegionType",
          "RegionCode",
          "RetailEntity",
          "MarketSegment",
          "SwitchTypecode",
        ].map((id) => [id, document.getElementById(id)?.value]),
      ),
    }));
    for (const [k, v] of Object.entries({
      RegionType: "REG_COUNCIL",
      RegionCode: "2",
      RetailEntity: "Trader",
      MarketSegment: "Res",
      SwitchTypecode: "ALL",
    })) {
      if (data.filters[k] !== v) {
        throw Error("Wrong switching filter " + k);
      }
    }
    return parseSwitchingRows(data.rows, end);
  } finally {
    await context.close();
  }
}
