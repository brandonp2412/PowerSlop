#!/usr/bin/env node
// Rewrites site/src/connections.js from the Electricity Authority's latest
// monthly count of residential connections per retailer in Auckland.
import { writeFile } from "node:fs/promises";

const report =
  "https://www.emi.ea.govt.nz/Retail/Download/DataReport/CSV/HR5D1V?MarketSegment=Res&ParentCompany=N&RegionType=REG_COUNCIL&Show=ICPs";

const response = await fetch(report, { signal: AbortSignal.timeout(60000) });

if (!response.ok) {
  throw Error("Connection count download failed: HTTP " + response.status);
}

const lines = (await response.text()).split(/\r?\n/);

const start = lines.findIndex((line) => line.startsWith("Period start,"));

if (
  start < 0 ||
  !lines.includes("Market segment,Residential") ||
  !lines[start].startsWith(
    "Period start,Period end,Region ID,Region,Entity ID,Entity name,ICP count,Change,",
  )
) {
  throw Error("Unexpected connection report format");
}

const rows = lines
  .slice(start + 1)
  .map((line) => line.split(","))
  .filter((x) => x[3] === "Auckland" && x[4] !== "RB00");

const periods = new Set(rows.map((x) => x[1]));

const valid = rows.every(
  (x) =>
    x.length === 10 &&
    /^\d+$/.test(x[6]) &&
    /^-?\d+$/.test(x[7]) &&
    x[5] !== "",
);

if (rows.length < 10 || periods.size !== 1 || !valid) {
  throw Error("Unexpected connection report contents");
}

const period = [...periods][0].split("/").reverse().join("-");

const body = rows
  .map((x) => ` ${JSON.stringify(x[5])}:[${Number(x[6])},${Number(x[7])}],`)
  .join("\n");

await writeFile(
  new URL("../site/src/connections.js", import.meta.url),
  `// Residential connections in Auckland and the change over the month, from the
// Electricity Authority. Refreshed with scripts/refresh-connections.mjs.
export const connectionsPeriod='${period}';
export const connectionsSource='https://www.emi.ea.govt.nz/Retail/Reports/HR5D1V?MarketSegment=Res&ParentCompany=N&RegionType=REG_COUNCIL&Show=ICPs';
export const connections={
${body}
};
`,
);

console.log(`${rows.length} retailers, ${period}`);
