import { readFile, writeFile, rename } from "node:fs/promises";
import { chromium } from "patchright";
import {
  captureCards,
  captureDetails,
  parseDetail,
  money,
} from "../providers/billy-browser.mjs";

const root = new URL("./", import.meta.url);

const read = async (name) =>
  JSON.parse(await readFile(new URL(name, root), "utf8"));

const key = (plan, component, unit) => JSON.stringify([plan, component, unit]);

const sidFor = (name) =>
  "billy-" +
  (name === "Mercury NZ" ? "Mercury" : name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export function projectBilly(cards, baseline) {
  const result = [];

  for (const source of baseline.filter((x) => x.id.startsWith("billy-"))) {
    // An entire source must reproduce the previously reviewed shape. A changed
    // layout, extra charge or missing plan requires review; retain last data.
    const expected = new Set(
      source.facts.map((f) => key(f.plan, f.component, f.unit)),
    );
    const observed = new Map();
    let valid = true;
    for (const card of cards.filter((c) => sidFor(c.retailer) === source.id)) {
      if (
        !card.text.includes("Includes GST") ||
        card.period !== "Next 12 months"
      ) {
        valid = false;
        break;
      }
      try {
        const detail = parseDetail(card.detail);
        if (
          Math.abs(detail.annual - money(card.price)) >= 1.01 ||
          !detail.charges.length
        ) {
          throw Error();
        }
        for (const c of detail.charges) {
          const unit =
            c.unit === "days" ? "day" : c.unit === "kWh" ? "kWh" : "";
          const k = key(card.name, c.label, unit);
          if (
            !expected.has(k) ||
            observed.has(k) ||
            !Number.isFinite(c.rate) ||
            c.rate < 0 ||
            c.rate > 1000
          ) {
            throw Error();
          }
          observed.set(k, {
            plan: card.name,
            component: c.label,
            unit,
            amount: Number(c.rate.toFixed(8)),
            gst: "inclusive",
            start: null,
            end: null,
            days: "",
          });
        }
      } catch {
        valid = false;
        break;
      }
    }
    if (valid && observed.size === expected.size && expected.size) {
      result.push({
        id: source.id,
        status: "verified-components",
        facts: [...observed.values()],
      });
    }
  }

  return result;
}

async function main(path) {
  const secret = process.env.BILLY_RESULTS_URL;
  delete process.env.BILLY_RESULTS_URL;
  if (!secret) {
    console.log("Billy refresh not configured; retained data unchanged.");
    return;
  }
  const url = new URL(secret);
  if (
    url.origin !== "https://billy.govt.nz" ||
    url.username ||
    url.password ||
    !/^\/compare\/[^/]+\/plans\/[^/]+$/.test(url.pathname) ||
    url.searchParams.get("interval") !== "annually"
  ) {
    throw Error();
  }
  const browser = await chromium.launch({ headless: true });

  try {
    const page = await browser.newPage({ acceptDownloads: false });
    await page.goto(url.href, {
      waitUntil: "domcontentloaded",
      timeout: 25000,
    });
    await page
      .locator('main [data-slot=card-title][aria-level="3"]')
      .first()
      .waitFor({ timeout: 25000 });
    const cards = (await page.evaluate(captureCards)).plans;
    if (cards.length > 100) {
      throw Error();
    }
    await captureDetails(page, cards);
    const updates = projectBilly(
      cards,
      await read("reviewed-tariff-backfill.json"),
    );
    const rows = JSON.parse(await readFile(path, "utf8"));
    const by = new Map(updates.map((r) => [r.id, r]));
    const safe = rows.map(
      (r) =>
        by.get(r.id) ??
        (r.id.startsWith("billy-")
          ? { id: r.id, status: "source-unavailable-or-changed", facts: [] }
          : r),
    );
    const encoded = JSON.stringify(safe);
    // Reject literal result URL or its opaque path identifiers in output.
    for (const value of [
      secret,
      ...url.pathname.split("/").filter((x) => x.length > 12),
    ]) {
      if (encoded.includes(value)) {
        throw Error();
      }
    }
    await writeFile(path + ".billy-tmp", encoded, { mode: 0o600 });
    await rename(path + ".billy-tmp", path);
    console.log(
      "Billy refresh:",
      updates.length,
      "reviewed sources,",
      updates.reduce((n, r) => n + r.facts.length, 0),
      "rate components",
    );
  } finally {
    await browser.close();
  }
}

if (process.argv[2]) {
  try {
    await main(process.argv[2]);
  } catch {
    console.log(
      "Billy refresh unavailable; no private diagnostics or unvalidated data published.",
    );
    process.exitCode = 1;
  }
}
