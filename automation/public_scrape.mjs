import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "patchright";
import { canUseByparr, publicHtml } from "./byparr.mjs";
import {
  parseDeep,
  parseHanergy,
  parsePlusDonation,
} from "../providers/assigned-auckland.mjs";
import { liveFreedom } from "../providers/seven-followup.mjs";
import {
  captureLocal,
  selectGlobugArea,
  captureGlobug,
  globugJoinStatus,
  captureWise,
} from "../providers/direct-browser.mjs";
import {
  parsePauaFees,
  parseTensorServiceCharges,
  parseLodestoneBillExample,
} from "../providers/remaining-nine.mjs";
import { liveToastRegionalTariffs } from "../providers/toast-rates.mjs";
import { simplySpot } from "../providers/seven-terms.mjs";
import { switchPowerDiscount } from "../providers/seven-exact.mjs";
import {
  parsePowerEdgeSolarOffer,
  parsePowerEdgeFeeSchedule,
} from "../providers/assigned-public-a.mjs";
import { parseTerms } from "../providers/major-terms.mjs";
import { parseHub, parseEco, parseAotea } from "../providers/wholesale-six.mjs";
import {
  adonisPublicRates,
  captureTelnetPublicPricing,
} from "../providers/assigned-public-a.mjs";

const sources = JSON.parse(
  await readFile(new URL("scraper-sources.json", import.meta.url), "utf8"),
);

const browser = await chromium.launch({ headless: true });

// Public read-only sources only; private quote adapters use separate strict contexts.
const context = await browser.newContext({
  acceptDownloads: false,
  ignoreHTTPSErrors: true,
});

const results = [];

let fallbackAttempts = 0,
  fallbackRecoveries = 0;

const selected = new Set(process.argv.slice(3));

if ([...selected].some((id) => !sources.some((source) => source.id === id))) {
  throw Error("Unknown source ID");
}

try {
  const queue = [...sources];

  async function worker() {
    for (;;) {
      const source = queue.shift();
      if (!source) {
        return;
      }
      if (source.snapshot_only || (selected.size && !selected.has(source.id))) {
        results.push({ id: source.id, status: "not-attempted", facts: [] });
        continue;
      }
      const useByparr =
        process.env.POWERSLOP_BYPARR === "1" && canUseByparr(source);
      const maxAttempts = useByparr ? 3 : 2;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const fallback = useByparr && attempt === 0;
        const isolated = fallback
          ? await browser.newContext({
              javaScriptEnabled: false,
              serviceWorkers: "block",
              acceptDownloads: false,
            })
          : null;
        const page = await (isolated ?? context).newPage();
        page.setDefaultTimeout(12000);
        const deadline = setTimeout(() => {
          void page.close().catch(() => {});
        }, 45000);
        const facts = [];
        const add = (
          plan,
          component,
          unit,
          amount,
          gst = "unknown",
          start = null,
          end = null,
          days = "",
        ) => {
          if (
            amount !== null &&
            (!Number.isFinite(amount) || Math.abs(amount) > 1000000)
          ) {
            throw Error("invalid amount");
          }
          facts.push({ plan, component, unit, amount, gst, start, end, days });
        };
        let stage = "navigation";
        try {
          if (fallback) {
            fallbackAttempts++;
            await page.route("**/*", (route) => route.abort());
            await page.setContent(await publicHtml(source), {
              waitUntil: "domcontentloaded",
            });
          } else {
            const response = await page.goto(source.url, {
              waitUntil: "domcontentloaded",
              timeout: 25000,
            });
            if (
              !response?.ok() ||
              (!(
                source.id === "nova" &&
                new URL(page.url()).origin ===
                  "https://novaenergy.my.salesforce-sites.com" &&
                new URL(page.url()).pathname === "/WebResApplication"
              ) &&
                new URL(page.url()).hostname.replace(/^www\./, "") !==
                  new URL(source.url).hostname.replace(/^www\./, ""))
            ) {
              throw Error("unexpected public page");
            }
            await page.waitForTimeout(1200);
          }
          if (source.id === "ecosmart") {
            const link = await page.evaluate(
              () =>
                [...document.links].find(
                  (a) =>
                    /Rates effective/i.test(a.innerText) &&
                    /Current/i.test(a.parentElement?.innerText ?? ""),
                )?.href,
            );
            if (!link || new URL(link).origin !== new URL(source.url).origin) {
              throw Error("current rate link missing");
            }
            const response = await page.goto(link, {
              waitUntil: "domcontentloaded",
              timeout: 22000,
            });
            if (
              !response?.ok() ||
              new URL(page.url()).origin !== new URL(source.url).origin
            ) {
              throw Error("current rate page unavailable");
            }
            await page.waitForTimeout(1200);
          }
          stage = "extraction";
          if (!fallback && source.id === "terms-7") {
            await page.waitForFunction(
              () =>
                /3 (?:free hours|hours of free power)/i.test(
                  document.body.innerText,
                ),
              {},
              { timeout: 10000 },
            );
          }
          const text = await page.locator("body").innerText({ timeout: 10000 });
          if (source.id === "telnet") {
            const cards = page.locator("#plans article");
            await cards.first().waitFor({ timeout: 8000 });
            const before = await cards.allInnerTexts();
            const pre = await page.locator("body").innerText();
            await page
              .locator("label")
              .filter({ hasText: "With GST" })
              .click({ timeout: 5000 });
            await page.waitForFunction(
              () =>
                document.body.innerText.includes(
                  "Prices shown include GST at 15%",
                ),
              {},
              { timeout: 5000 },
            );
            const plans = captureTelnetPublicPricing(
              before,
              await cards.allInnerTexts(),
              pre + "\n" + (await page.locator("body").innerText()),
            ).rates;
            for (const p of plans) {
              const key = p.user_class + " " + p.mode;
              add(
                key,
                "Daily charge",
                "day",
                p.daily_nzd_per_day_ex_gst,
                "exclusive",
              );
              if (p.mode === "anytime") {
                add(
                  key,
                  "Anytime usage",
                  "kWh",
                  p.anytime_nzd_per_kwh_ex_gst,
                  "exclusive",
                );
              } else {
                add(
                  key,
                  "Daytime usage",
                  "kWh",
                  p.daytime_nzd_per_kwh_ex_gst,
                  "exclusive",
                  420,
                  1260,
                  "0123456",
                );
                add(
                  key,
                  "Night usage",
                  "kWh",
                  p.night_nzd_per_kwh_ex_gst,
                  "exclusive",
                  1260,
                  1440,
                  "0123456",
                );
                add(
                  key,
                  "Night usage",
                  "kWh",
                  p.night_nzd_per_kwh_ex_gst,
                  "exclusive",
                  0,
                  420,
                  "0123456",
                );
              }
            }
          } else if (source.id === "adonis") {
            await page
              .getByText(
                "General all areas except Aurora Energy and Network Tasman:",
                { exact: true },
              )
              .click({ timeout: 10000 });
            await page.waitForFunction(
              () => document.body.innerText.includes("Weekends: All Times"),
              {},
              { timeout: 5000 },
            );
            for (const p of adonisPublicRates(
              await page.locator("body").innerText(),
            ).rates) {
              // Location-dependent daily figures are examples only, not verified Vector prices.
              const plan =
                p.Name === "Go Green (Solar and alternative Generation)"
                  ? "Go Green (solar)"
                  : p.Name;
              add(plan, "Advertised daily charge", "day", p.Daily, "inclusive");
              add(plan, "Peak including levy", "kWh", p.Peak, "inclusive");
              add(
                plan,
                "Off peak including levy",
                "kWh",
                p.OffPeak,
                "inclusive",
              );
              if (
                plan !== "Go Green (solar)" &&
                p.PeakSchedule.includes("0700 to 1100 and 1700 to 2100") &&
                p.OffPeakSchedule.includes("1100 to 1700 and 2100 to 0700") &&
                p.WeekendSchedule.includes("All Times")
              ) {
                for (const [start, end] of [
                  [420, 660],
                  [1020, 1260],
                ]) {
                  add(
                    plan,
                    "Scheduled usage",
                    "kWh",
                    p.Peak,
                    "inclusive",
                    start,
                    end,
                    "12345",
                  );
                }
                for (const [start, end] of [
                  [0, 420],
                  [660, 1020],
                  [1260, 1440],
                ]) {
                  add(
                    plan,
                    "Scheduled usage",
                    "kWh",
                    p.OffPeak,
                    "inclusive",
                    start,
                    end,
                    "12345",
                  );
                }
                add(
                  plan,
                  "Scheduled usage",
                  "kWh",
                  p.OffPeak,
                  "inclusive",
                  0,
                  1440,
                  "06",
                );
              }
            }
          } else if (["ecosmart", "powerhub", "aotea"].includes(source.id)) {
            const fees =
              source.id === "ecosmart"
                ? parseEco(
                    await page
                      .locator("tr")
                      .evaluateAll((rs) =>
                        rs.map((r) =>
                          [...r.querySelectorAll("td,th")].map((c) =>
                            c.innerText.trim(),
                          ),
                        ),
                      ),
                    text,
                  )
                : source.id === "powerhub"
                  ? parseHub(text)
                  : parseAotea(text);
            for (const f of fees) {
              add(
                "Published components",
                f.Label,
                f.Unit,
                f.Amount,
                source.id === "aotea" ? "unknown" : "inclusive",
              );
            }
          } else if (source.id === "deep") {
            for (const r of parseDeep(text).Rates) {
              add(r.Name, "Daily charge", "day", r.Daily, "inclusive");
              add(r.Name, "Usage including levy", "kWh", r.Flat, "inclusive");
            }
          } else if (source.id === "hanergy-bundle") {
            if (
              /Hanergy 12-Month Fixed-Price Electricity \+ Broadband Bundle/i.test(
                text,
              ) &&
              !/Daily Charge:|Usage Rate:|Vector Network Only/i.test(text)
            ) {
              // The promotion exists but no longer publishes tariff amounts.
              // No numerical facts may be inferred from the previous offer.
            } else {
              for (const r of parseHanergy(text).Catalogues[0]
                .ConditionalRates) {
                add(r.Name, "Daily charge", "day", r.Daily, "inclusive");
                add(r.Name, "Usage", "kWh", r.Peak, "inclusive");
                add(
                  r.Name,
                  "Broadband first year",
                  "year",
                  r.BroadbandFirstYear,
                );
              }
            }
          } else if (source.id === "hanergy-freedom") {
            for (const r of await liveFreedom(page, "Vector")) {
              add(r.Name, "Daily charge", "day", r.Daily, "inclusive");
              add(r.Name, "Anytime including levy", "kWh", r.Peak, "inclusive");
              add(
                r.Name,
                "Controlled including levy",
                "kWh",
                r.ControlledRate,
                "inclusive",
              );
            }
          } else if (source.id === "local") {
            const r = await page.evaluate(captureLocal);
            add(
              "Auckland advertised rate",
              "Daily charge",
              "day",
              r.Daily,
              "inclusive",
            );
            add(
              "Auckland advertised rate",
              "Usage",
              "kWh",
              r.Flat,
              "inclusive",
            );
          } else if (source.id === "globug") {
            for (const name of [
              "Auckland North/West",
              "Auckland Central/Manukau",
              "Counties",
            ]) {
              await page.evaluate(selectGlobugArea, name);
              await page.waitForFunction(
                (n) =>
                  document.querySelector("#area-header")?.innerText.trim() ===
                  n,
                name,
                { timeout: 6000 },
              );
              const r = await page.evaluate(captureGlobug, {
                name,
                evidence: "",
              });
              add(name, "Standard daily", "day", r.Daily, "inclusive");
              add(name, "Standard usage", "kWh", r.Flat, "inclusive");
            }
          } else if (source.id === "globug-join") {
            globugJoinStatus(text);
            add(
              "New customer availability",
              "New enrolments paused",
              "boolean",
              1,
            );
          } else if (source.id === "paua") {
            const r = parsePauaFees(text);
            for (const user of ["standard", "low"]) {
              add(
                user,
                "Metering and administration daily",
                "day",
                r[user].daily,
              );
              add(
                user,
                "Retailer components including levy",
                "kWh",
                r[user].variable,
              );
            }
          } else if (source.id === "plus") {
            // The donation terms are inside a collapsed accordion.
            const heading = page.getByText(
              "5. Donations And Donation Amounts",
              { exact: true },
            );
            let donationText = text;
            if (
              !/For residential consumers,\s*1 cent per kilowatt hour/i.test(
                text,
              )
            ) {
              if (fallback) {
                // Static rendering can only read the existing DOM; do not execute scripts.
                donationText = await page.locator("body").textContent();
              } else {
                await heading.click({ timeout: 8000 });
                await page.waitForFunction(
                  () =>
                    /For residential consumers,\s*1 cent per kilowatt hour/i.test(
                      document.body.innerText,
                    ),
                  {},
                  { timeout: 8000 },
                );
                donationText = await page.locator("body").innerText();
              }
            }
            const r = parsePlusDonation(donationText);
            add("Residential", "Donation included in rate", "kWh", r.Amount);
          } else if (source.id === "simply") {
            simplySpot(text);
            const fee =
              Number(text.match(/This is set at ([\d.]+) c\/kWh/i)[1]) / 100;
            add("Commercial spot formula", "Spot fee", "kWh", fee);
          } else if (source.id === "switch") {
            add(
              "Broadband required",
              "Electricity discount",
              "fraction",
              switchPowerDiscount(text),
            );
          } else if (source.id === "poweredge-export") {
            add(
              "Solar package",
              "Export credit",
              "kWh",
              parsePowerEdgeSolarOffer(text).rate_nzd_per_kwh,
            );
          } else if (source.id === "poweredge-fees") {
            const r = parsePowerEdgeFeeSchedule(text);
            for (const fee of r) {
              if (!/business|builder/i.test(fee.label ?? "")) {
                const units = {
                  "NZD/event": "event",
                  "NZD/bill": "bill",
                  "%/month": "fraction/month",
                  "at-cost pass-through": "at-cost",
                  "actual costs": "at-cost",
                };
                const unit = units[fee.unit];
                if (!unit) {
                  throw Error("Unknown public fee unit");
                }
                add(
                  "Service fees",
                  fee.label,
                  unit,
                  fee.unit === "%/month" ? fee.amount / 100 : fee.amount,
                  unit === "fraction/month"
                    ? "unknown"
                    : fee.gstInclusive === true
                      ? "inclusive"
                      : "unknown",
                );
              }
            }
          } else if (source.id === "tensor") {
            const rows = await page
              .locator("tr")
              .evaluateAll((rs) =>
                rs
                  .map((r) =>
                    [...r.querySelectorAll("td")].map((c) =>
                      c.innerText.trim(),
                    ),
                  )
                  .filter((r) => r.length > 1 && /^\$\d/.test(r.at(-1))),
              );
            for (const r of parseTensorServiceCharges(rows)) {
              add("Service fees", r.service, "event", r.amount, "inclusive");
            }
          } else if (source.id === "toast") {
            const r = await liveToastRegionalTariffs(page);
            for (const area of r) {
              for (const plan of area.plans) {
                const regions = {
                  "Wellington, Hutt Valley & Porirua (Wellington Electricity area)":
                    "Wellington Electricity",
                  "Kāpiti & Horowhenua (Electra area)": "Electra",
                  "Wairarapa (PowerCo area)": "Powerco",
                  "Christchurch & Central Canterbury (Orion area)": "Orion",
                };
                if (!regions[area.area]) {
                  throw Error("Unreviewed regional area");
                }
                const key = regions[area.area] + " " + plan.name.toLowerCase();
                for (const c of [
                  "daily",
                  "uncontrolled",
                  "controlled",
                  "composite",
                  "day",
                  "night",
                  "nightBoost",
                  "solarBuyback",
                ]) {
                  add(
                    key,
                    c,
                    c === "daily" ? "day" : "kWh",
                    plan[c],
                    "inclusive",
                  );
                }
              }
            }
          } else if (source.id === "lodestone") {
            const r = parseLodestoneBillExample(text);
            add(
              "Illustrative bill only",
              "Fixed daily charge",
              "day",
              r.fixedDailyChargeNZD,
            );
            add(
              "Illustrative bill only",
              "Annual allocation",
              "kWh/year",
              r.annualAllocationKWh,
            );
          } else if (source.id === "wise") {
            await page.evaluate(captureWise);
          } else if (source.scope === "catalogue-only") {
            // Discovery-only pages do not qualify as numeric coverage. Never invent a rate from marketing copy.
          } else {
            const terms = parseTerms(source.retailer, text);
            for (const rule of terms.rules) {
              for (const w of rule.windows) {
                add(
                  source.retailer,
                  rule.label,
                  "multiplier",
                  w.multiplier,
                  "unknown",
                  w.start,
                  w.end,
                  [...w.days].sort().join(""),
                );
              }
            }
            for (const c of terms.credits) {
              add(source.retailer, c.label, "month", c.monthly);
              add(source.retailer, c.label, "months", c.months);
            }
          }
          if (fallback && facts.length) {
            fallbackRecoveries++;
          }
          results.push({
            id: source.id,
            status: facts.length
              ? "verified-components"
              : "no-numeric-components",
            facts,
          });
          break;
        } catch {
          if (attempt + 1 < maxAttempts) {
            await new Promise((resolve) =>
              setTimeout(resolve, 500 * (attempt + 1)),
            );
            continue;
          }
          console.log("Public diagnostic " + source.id + ": " + stage);
          results.push({
            id: source.id,
            status: "source-unavailable-or-changed",
            facts: [],
          });
        } finally {
          clearTimeout(deadline);
          await page.close().catch(() => {});
          await isolated?.close().catch(() => {});
        }
      }
    }
  }

  await Promise.all(Array.from({ length: 5 }, worker));
} finally {
  await browser.close();
}

await writeFile(
  process.argv[2] ?? "website-tariffs.json",
  JSON.stringify(results.sort((a, b) => a.id.localeCompare(b.id))),
);

console.log(
  `Public scrape: ${results.filter((r) => r.facts.length).length}/${sources.length} sources returned numeric components`,
);

console.log(
  "Byparr fallback: " +
    fallbackAttempts +
    " attempted, " +
    fallbackRecoveries +
    " recovered",
);
