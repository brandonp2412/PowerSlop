import { readFile, writeFile, rename } from "node:fs/promises";
import { chromium } from "patchright";
import { liveGenesis } from "../providers/genesis-exact.mjs";
import { liveOctopus } from "../providers/octopus.mjs";
import { liveMeridian } from "../providers/meridian.mjs";
import { liveEcotricity } from "../providers/ecotricity.mjs";
import { liveNova } from "../providers/nova.mjs";
import { liveNau } from "../providers/seven-exact.mjs";

const root = new URL("./", import.meta.url);

const load = async (n) => JSON.parse(await readFile(new URL(n, root), "utf8"));

const numeric = (n) =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 10000;

const key = (f) =>
  JSON.stringify([f.plan, f.component, f.unit, f.start, f.end, f.days]);

const fields = [
  ["BroadbandFirstYear", "Broadband first year", "year"],
  ["BroadbandOngoingMonthly", "Broadband ongoing", "month"],
  ["WeeklyInvoiceFee", "Weekly invoice fee", "week"],
  ["PaymentCardFee", "Card top-up fee", "event"],
  ["PaymentMerchantFee", "Merchant top-up fee", "event"],
  ["ClosureFee", "Closure fee", "event"],
  ["IntroCreditMonthly", "Conditional monthly credit", "month"],
  ["IntroCreditMonths", "Credit duration", "months"],
  ["FreeUsageWeeklyLimitKWh", "Free usage weekly limit", "kWh/week"],
];

// Match the reviewed backfill shape exactly, including schedules and GST.
// The caller never learns new public text from a private quote.
export function projectSample(sid, rates, baseline) {
  const known = baseline.find((x) => x.id === sid);
  if (!known || !Array.isArray(rates) || !rates.length) {
    throw Error("No known source");
  }
  const expected = new Map(known.facts.map((f) => [key(f), f]));
  const result = new Map();
  const add = (
    plan,
    component,
    unit,
    amount,
    gst = "inclusive",
    start = null,
    end = null,
    days = "",
  ) => {
    const f = { plan, component, unit, amount, gst, start, end, days };
    const k = key(f),
      approved = expected.get(k);
    if (
      !approved ||
      approved.gst !== gst ||
      !numeric(amount) ||
      result.has(k)
    ) {
      throw Error("Unknown or invalid fact");
    }
    result.set(k, { ...approved, amount: Number(amount.toFixed(8)) });
  };
  const names = new Set();

  for (const r of rates) {
    const plan = r.Name;
    if (
      names.has(plan) ||
      r.ExactICP !== true ||
      r.PublishedComplete !== true
    ) {
      throw Error("Incomplete qualification");
    }
    names.add(plan);
    if (![r.Daily, r.Peak, r.OffPeak].every(numeric)) {
      throw Error("Invalid rate");
    }
    add(plan, "Daily charge", "day", r.Daily);
    if (r.Peak === r.OffPeak && !r.Bands?.length) {
      add(plan, "Anytime usage", "kWh", r.Peak);
    } else {
      add(plan, "Peak usage", "kWh", r.Peak);
      add(plan, "Off-peak usage", "kWh", r.OffPeak);
      if (sid !== "snapshot-ecotricity") {
        for (const b of r.Bands ?? []) {
          if (b.Months?.length) {
            throw Error("Seasonal band requires review");
          }
          add(
            plan,
            "Scheduled usage",
            "kWh",
            b.Rate,
            "inclusive",
            b.Start,
            b.End,
            [...(b.Days?.length ? b.Days : [0, 1, 2, 3, 4, 5, 6])]
              .sort()
              .join(""),
          );
        }
      }
    }
    for (const [field, component, unit] of fields) {
      if (typeof r[field] === "number") {
        add(
          plan,
          component,
          unit,
          r[field],
          ["months", "kWh/week"].includes(unit) ? "unknown" : "inclusive",
        );
      }
    }
  }

  if (result.size !== expected.size) {
    throw Error("Incomplete reviewed source");
  }
  return {
    id: sid,
    status: "verified-components",
    facts: [...result.values()],
  };
}

async function main(path) {
  const ICP = process.env.TARIFF_SAMPLE_ICP;
  delete process.env.TARIFF_SAMPLE_ICP;
  if (!ICP) {
    console.log("Sample refresh not configured");
    return;
  }
  if (!/^[A-Z0-9]{15}$/.test(ICP)) {
    throw Error("Invalid sample configuration");
  }
  const h = { ICP },
    date = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Pacific/Auckland",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  const baseline = await load("reviewed-tariff-backfill.json");
  const jobs = [
    ["snapshot-genesis", (p) => liveGenesis(p, h, date)],
    ["snapshot-octopus", (p) => liveOctopus(p, h)],
    ["snapshot-meridian", (p) => liveMeridian(p, h)],
    ["snapshot-ecotricity", (p) => liveEcotricity(p, h, date)],
    ["snapshot-nova", (p) => liveNova(p, h)],
    ["snapshot-nau", (p) => liveNau(p, h)],
  ];
  const browser = await chromium.launch({ headless: true });
  const updates = new Map();

  try {
    const queue = [...jobs];
    const retryQueue = [];
    async function worker(queue, retry = false) {
      while (queue.length) {
        const [sid, fetchRates] = queue.shift();
        const context = await browser.newContext({ acceptDownloads: false });
        const page = await context.newPage();
        page.setDefaultTimeout(12000);
        const deadline = setTimeout(
          () => void context.close().catch(() => {}),
          retry ? 40000 : 75000,
        );
        let stage = "fetch";
        try {
          const raw = await fetchRates(page);

          stage = "projection";
          const result = projectSample(
            sid,
            Array.isArray(raw) ? raw : raw.ConditionalRates,
            baseline,
          );
          updates.set(sid, result);
          console.log(
            "Sample source " + sid + ": " + result.facts.length + " components",
          );
        } catch {
          if (stage === "fetch" && !retry) {
            retryQueue.push([sid, fetchRates]);
            continue;
          }
          updates.set(sid, {
            id: sid,
            status: "source-unavailable-or-changed",
            facts: [],
          });
          console.log("Sample source " + sid + ": retained previous data");
          console.log("Sample diagnostic " + sid + ": " + stage);
        } finally {
          clearTimeout(deadline);
          await context.close().catch(() => {});
        }
      }
    }
    await Promise.all(Array.from({ length: 3 }, () => worker(queue)));
    await Promise.all(
      Array.from({ length: 3 }, () => worker(retryQueue, true)),
    );
    const rows = JSON.parse(await readFile(path, "utf8")).map(
      (r) => updates.get(r.id) ?? r,
    );
    const encoded = JSON.stringify(rows);
    if (encoded.toLowerCase().includes(ICP.toLowerCase())) {
      throw Error("Private value in projection");
    }
    await writeFile(path + ".sample-tmp", encoded, { mode: 0o600 });
    await rename(path + ".sample-tmp", path);
    console.log(
      "Sample refresh: " +
        [...updates.values()].filter((x) => x.facts.length).length +
        " of " +
        jobs.length +
        " reviewed sources",
    );
  } finally {
    await browser.close();
  }
}

if (process.argv[2]) {
  try {
    await main(process.argv[2]);
  } catch {
    console.log("Sample refresh unavailable; previous data retained");
    process.exitCode = 1;
  }
}
