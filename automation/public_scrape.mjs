import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "patchright";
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

const context = await browser.newContext({ acceptDownloads: false });

const results = [];

try {
  for (const source of sources) {
    const page = await context.newPage();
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
    try {
      const response = await page.goto(source.url, {
        waitUntil: "domcontentloaded",
        timeout: 25000,
      });
      if (
        !response?.ok() ||
        new URL(page.url()).hostname.replace(/^www\./, "") !==
          new URL(source.url).hostname.replace(/^www\./, "")
      ) {
        throw Error("unexpected public page");
      }
      await page.waitForTimeout(1200);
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
            document.body.innerText.includes("Prices shown include GST at 15%"),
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
        for (const p of adonisPublicRates(text).rates) {
          // Location-dependent daily figures are examples only, not verified Vector prices.
          add(p.Name, "Advertised daily charge", "day", p.Daily, "inclusive");
          add(p.Name, "Peak including levy", "kWh", p.Peak, "inclusive");
          add(p.Name, "Off peak including levy", "kWh", p.OffPeak, "inclusive");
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
          if (f.Label.endsWith("UNET")) {
            continue;
          }
          add(
            "Published components",
            f.Label,
            f.Unit,
            f.Amount,
            source.id === "aotea" ? "unknown" : "inclusive",
          );
        }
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
      results.push({
        id: source.id,
        status: facts.length ? "verified-components" : "no-numeric-components",
        facts,
      });
    } catch {
      results.push({
        id: source.id,
        status: "source-unavailable-or-changed",
        facts: [],
      });
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}

await writeFile(
  process.argv[2] ?? "website-tariffs.json",
  JSON.stringify(results),
);

console.log(
  `Public scrape: ${results.filter((r) => r.facts.length).length}/${sources.length} sources returned numeric components`,
);
