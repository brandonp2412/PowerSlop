#!/usr/bin/env node
// Rewrites the wholesale averages in site/src/wholesale-reference.js from the
// Electricity Authority's final prices for the last twelve complete months.
import { readFile, writeFile } from "node:fs/promises";
import { historyURL, parseHistory } from "../providers/wholesale-history.mjs";

const node = "OTA2201";

const now = new Date();

const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));

const start = new Date(
  Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11, 1),
);

const iso = (d) => d.toISOString().slice(0, 10);

const response = await fetch(historyURL(node, iso(start), iso(end)), {
  signal: AbortSignal.timeout(180000),
});

if (!response.ok) {
  throw Error("Wholesale price download failed: HTTP " + response.status);
}

const history = parseHistory(await response.text(), node, iso(start), iso(end));

// Vector's residential peak: 07:00-11:00 June to August and 17:00-22:00 May to
// September. Trading period 1 starts at midnight.
const peak = (month, period) =>
  (month >= 6 && month <= 8 && period >= 15 && period <= 22) ||
  (month >= 5 && month <= 9 && period >= 35 && period <= 44);

const sums = { peak: [0, 0], offPeak: [0, 0] };

for (const day of history) {
  for (const price of day.Prices) {
    const key = peak(Number(day.Date.slice(5, 7)), price.TradingPeriod)
      ? "peak"
      : "offPeak";
    sums[key][0] += price.DollarsPerMegawattHour / 1000;
    sums[key][1]++;
  }
}

const average = ([total, count]) => Number((total / count).toFixed(5));

const file = new URL("../site/src/wholesale-reference.js", import.meta.url);

const text = await readFile(file, "utf8");

const energy = `energy:{from:'${iso(start)}',to:'${iso(end)}',peak:${average(sums.peak)},offPeak:${average(sums.offPeak)}},`;

await writeFile(file, text.replace(/energy:\{[^}]*\},/, energy));

console.log(energy);
