import { tradingPeriods } from "./wholesale-six.mjs";

export const nodeReport = "https://www.emi.ea.govt.nz/Wholesale/Reports/CLA3WR";

export const nodeDownload =
  "https://www.emi.ea.govt.nz/Wholesale/Download/DataReport/CSV/CLA3WR";

export function dates(start, end) {
  const a = new Date(start + "T00:00:00Z"),
    b = new Date(end + "T00:00:00Z");
  if (
    !Number.isFinite(+a) ||
    !Number.isFinite(+b) ||
    a.toISOString().slice(0, 10) !== start ||
    b.toISOString().slice(0, 10) !== end ||
    a > b ||
    b - a > 366 * 3 * 86400000
  ) {
    throw Error("Invalid history range");
  }
  const out = [];

  for (let t = +a; t <= +b; t += 86400000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }

  return out;
}

export function historyURL(poc, start, end) {
  if (!/^[A-Z0-9]{7}$/.test(poc)) {
    throw Error("Invalid node");
  }
  dates(start, end);
  const u = new URL(nodeDownload);
  u.searchParams.set("POC", poc);
  u.searchParams.set("DateFrom", start.replaceAll("-", ""));
  u.searchParams.set("DateTo", end.replaceAll("-", ""));
  return u.href;
}

export function parseHistory(csv, poc, start, end) {
  const expected = dates(start, end),
    map = new Map(expected.map((d) => [d, new Map()]));
  const rows = csv.replace(/^\uFEFF/, "").split(/\r?\n/);
  const header = rows.indexOf(
    "Point of connection,Trading date,Trading period,$/MWh,Price status",
  );
  if (
    header < 0 ||
    !rows.slice(0, header).some((x) => x.startsWith("Node," + poc + " - "))
  ) {
    throw Error("Incorrect node report identity");
  }

  for (const line of rows.slice(header + 1)) {
    if (!line.trim()) {
      continue;
    }
    const [node, raw, period, price, status, ...extra] = line.split(",");
    const parts = raw?.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    const date = parts && [parts[3], parts[2], parts[1]].join("-");
    const p = Number(period),
      v = Number(price),
      day = map.get(date);
    if (
      node !== poc ||
      !day ||
      status !== "Final" ||
      extra.length ||
      !price?.trim() ||
      !Number.isInteger(p) ||
      p < 1 ||
      p > tradingPeriods(date) ||
      !Number.isFinite(v) ||
      day.has(p)
    ) {
      throw Error("Unexpected, duplicate, non-final or invalid node record");
    }
    day.set(p, v);
  }

  const result = [];

  for (const [date, day] of map) {
    if (day.size !== tradingPeriods(date)) {
      throw Error("Missing final prices on " + date);
    }
    result.push({
      Date: date,
      Prices: [...day]
        .sort((a, b) => a[0] - b[0])
        .map(([TradingPeriod, DollarsPerMegawattHour]) => ({
          TradingPeriod,
          DollarsPerMegawattHour,
        })),
    });
  }

  return result;
}

export function historyStart(end) {
  const d = new Date(end + "T00:00:00Z");
  d.setUTCFullYear(d.getUTCFullYear() - 2);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
