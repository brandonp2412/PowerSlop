import { createHash } from "node:crypto";
import { refreshAssigned } from "../providers/assigned-auckland.mjs";
import { liveGenesis, genesisSource } from "../providers/genesis-exact.mjs";
import { liveOctopus, octopusSource } from "../providers/octopus.mjs";
import {
  livePowershopJoin,
  powershopJoinSource,
} from "../providers/powershop-join.mjs";
import { liveContact, contactSource } from "../providers/contact.mjs";
import {
  liveToastRates,
  liveToastRegionalTariffs,
  toastRatesSource,
} from "../providers/toast-rates.mjs";
import { liveMeridian, meridianSource } from "../providers/meridian.mjs";
import { liveEcotricity, ecotricitySource } from "../providers/ecotricity.mjs";
import { liveMercury, mercurySource } from "../providers/mercury.mjs";
import { liveElectricKiwi, kiwiSource } from "../providers/electric-kiwi.mjs";
import { liveNova, novaSource } from "../providers/nova.mjs";
import { livePulsePreview, pulseSource } from "../providers/pulse.mjs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { access, readFile, writeFile, rename } from "node:fs/promises";
import {
  billyRatesSnapshot,
  captureBillyFromBill,
  captureCards,
  captureDetails,
  importBilly,
} from "../providers/billy-browser.mjs";
import { captureEMI } from "../providers/emi-browser.mjs";
import {
  globugURL,
  globugJoinURL,
  localURL,
  wiseURL,
  globugAreaForProperty,
  globugJoinStatus,
  selectGlobugArea,
  captureGlobug,
  captureLocal,
  captureWise,
} from "../providers/direct-browser.mjs";

const root = new URL("../data/", import.meta.url),
  read = async (n) => JSON.parse(await readFile(new URL(n, root), "utf8"));

const atomic = async (n, obj) => {
  const f = new URL(n, root),
    tmp = new URL(n + ".tmp", root);
  await writeFile(tmp, JSON.stringify(obj, null, 2) + "\n", { mode: 0o600 });
  await rename(tmp, f);
};

const household = await read("household.json");

let billy;

try {
  const config = await read("billy-discovery/config.json"),
    prior = await read("market-comparison.json");
  const url = new URL(config.resultsURL);
  if (
    url.origin !== "https://billy.govt.nz" ||
    !/^\/compare\/[^/]+\/plans\/[^/]+$/.test(url.pathname) ||
    url.searchParams.get("interval") !== "annually"
  ) {
    throw Error("Expected user-owned annual Billy result URL");
  }
  billy = { url, prior };
} catch (e) {
  console.error(
    "Billy cross-validation is unavailable. Independent adapters will still run. Details: " +
      String(e.message).split("\n")[0],
  );
}

const require = createRequire(import.meta.url);

let chromium;

try {
  ({ chromium } = require("patchright"));
} catch {
  ({ chromium } = require(
    join(
      homedir(),
      ".config/npm-global/lib/node_modules/patchright-mcp/node_modules/patchright",
    ),
  ));
}

const browser = await chromium.connectOverCDP(
  process.env.WATTSNIPE_CDP ?? "http://127.0.0.1:9223",
);

const context = browser.contexts()[0],
  session = await browser.newBrowserCDPSession();

let page;

const target = (
  await session.send("Target.createTarget", {
    url: "about:blank",
    background: true,
  })
).targetId;

try {
  for (let i = 0; i < 40 && !page; i++) {
    for (const p of context.pages()) {
      let s;
      try {
        s = await context.newCDPSession(p);
        if (
          (await s.send("Target.getTargetInfo")).targetInfo.targetId === target
        ) {
          page = p;
        }
      } catch {
        /* another owned tab may close concurrently */
      } finally {
        if (s) {
          await s.detach().catch(() => {});
        }
      }
      if (page) {
        break;
      }
    }
    if (!page) {
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  if (!page) {
    throw Error("Owned browser tab unavailable");
  }
  const now = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Pacific/Auckland",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  if (billy) {
    try {
      await page.goto(billy.url.href, {
        waitUntil: "domcontentloaded",
        timeout: 25000,
      });
      await page
        .locator('main [data-slot=card-title][aria-level="3"]')
        .first()
        .waitFor({ timeout: 25000 });
      const capture = await page.evaluate(captureCards);
      await captureDetails(page, capture.plans);
      const next = importBilly(capture, billy.prior, household, now);
      await atomic("market-comparison.json", next);
      console.log(
        "Billy cross-validation: " +
          next.Plans.length +
          " plans, " +
          new Set(next.Plans.map((p) => p.Retailer)).size +
          " retailers; " +
          next.ForecastKWh +
          " modelled kWh",
      );
    } catch (e) {
      console.error(
        "Billy cross-validation refresh failed; keeping the previous dated snapshot: " +
          String(e.message).split("\n")[0],
      );
    }
  }

  // Billy's modelled rates for this ICP fill in retailers no exact adapter
  // could price. A bill for this ICP drives it; the retailer on it is irrelevant.
  try {
    const bill = new URL("../data/billy-recent-bill.pdf", import.meta.url)
      .pathname;
    await access(bill);
    const snapshot = billyRatesSnapshot(
      await captureBillyFromBill(page, bill),
      now,
    );
    if (snapshot.ICP !== household.ICP) {
      throw Error("Billy read a different ICP from the bill");
    }
    await atomic("billy-rates.json", snapshot);
    console.log(
      "Billy rates: " +
        snapshot.Plans.length +
        " plans, " +
        new Set(snapshot.Plans.map((p) => p.Retailer)).size +
        " retailers",
    );
  } catch (e) {
    console.error(
      "Billy rates unavailable; keeping the previous snapshot: " +
        String(e.message).split("\n")[0].replaceAll(household.ICP, "[ICP]"),
    );
  }

  try {
    // Regulator publishes monthly counts with a lag. Use the report's default latest month.
    const emi =
      "https://www.emi.ea.govt.nz/Retail/Reports/HR5D1V?MarketSegment=Res&ParentCompany=N&RegionType=REG_COUNCIL&Show=ICPs";
    await page.goto(emi, { waitUntil: "domcontentloaded", timeout: 25000 });
    await page.locator("table").first().waitFor({ timeout: 25000 });
    const coverage = await page.evaluate(captureEMI);
    const date = await page
      .locator("input")
      .evaluateAll((es) =>
        es
          .map((e) => e.value)
          .find((s) =>
            /^\d{2} [A-Za-z]{3} \d{4} - \d{2} [A-Za-z]{3} \d{4}$/.test(s),
          ),
      );
    if (!date) {
      throw Error("Missing market report date");
    }
    coverage.period = new Date(date.split(" - ")[1] + " 12:00 UTC")
      .toISOString()
      .slice(0, 10);
    coverage.source = emi;
    await atomic("retailer-coverage.json", coverage);
    console.log(
      "EMI: " + coverage.traders.length + " active residential traders",
    );
  } catch (e) {
    console.error(
      "Registry refresh unavailable; dated snapshot retained: " +
        String(e.message).split("\n")[0],
    );
  }

  const direct = {
    VerifiedOn: now,
    Region: "Auckland",
    ICPHash: createHash("sha256").update(household.ICP).digest("hex"),
    Rates: [],
    Catalogues: [],
  };
  // Refresh each provider independently. A failed fetch contributes no rates.
  const jobs = [
    [
      "Glo-Bug",
      async () => {
        const area = globugAreaForProperty(household.Property);
        await page.goto(globugURL, {
          waitUntil: "domcontentloaded",
          timeout: 25000,
        });
        await page.locator("select").first().waitFor({ timeout: 15000 });
        await page.evaluate(selectGlobugArea, area.name);
        await page.waitForTimeout(350);
        const rate = await page.evaluate(captureGlobug, area);
        await page.goto(globugJoinURL, {
          waitUntil: "domcontentloaded",
          timeout: 25000,
        });
        const availability = globugJoinStatus(
          await page.locator("body").innerText(),
        );
        rate.Note += " " + availability;
        direct.Rates.push(rate);
        direct.Catalogues.push({
          Retailer: "Glo-Bug",
          Source: globugJoinURL,
          Status: availability,
        });
      },
    ],
    [
      "Local Energy",
      async () => {
        await page.goto(localURL, {
          waitUntil: "domcontentloaded",
          timeout: 25000,
        });
        await page.locator("main").waitFor({ timeout: 15000 });
        direct.Rates.push(await page.evaluate(captureLocal));
      },
    ],
    [
      "Wise Prepay Energy",
      async () => {
        await page.goto(wiseURL, {
          waitUntil: "domcontentloaded",
          timeout: 25000,
        });
        await page.locator("table").first().waitFor({ timeout: 15000 });
        direct.Catalogues.push(await page.evaluate(captureWise));
      },
    ],
  ];

  for (const [name, job] of jobs) {
    try {
      await job();
    } catch (e) {
      console.error(
        name + " public adapter unavailable: " + e.message.split("\n")[0],
      );
      direct.Catalogues.push({ Retailer: name, Status: "Refresh failed" });
    }
  }

  await refreshAssigned(page, direct);

  try {
    direct.Catalogues.push(await liveGenesis(page, household, now));
    console.log("Genesis: exact-ICP offer prices refreshed");
  } catch (e) {
    console.error(
      "Genesis public quote unavailable: " +
        String(e.message).split("\n")[0].replaceAll(household.ICP, "[ICP]"),
    );
    direct.Catalogues.push({
      Retailer: "Genesis Energy",
      Source: genesisSource,
      Status: "Genesis exact quote refresh failed; no prices inferred",
    });
  }

  try {
    direct.Catalogues.push(await livePowershopJoin(page, household));
    console.log("Powershop: exact-ICP join prices refreshed");
  } catch (e) {
    console.error(
      "Powershop join quote unavailable: " +
        String(e.message).split("\n")[0].replaceAll(household.ICP, "[ICP]"),
    );
    direct.Catalogues.push({
      Retailer: "Powershop",
      Source: powershopJoinSource,
      Status: "Powershop join price preview failed",
    });
  }

  try {
    direct.Catalogues.push(await liveOctopus(page, household));
    console.log("Octopus: exact-ICP rates refreshed");
  } catch (e) {
    console.error(
      "Octopus public quote unavailable: " +
        String(e.message).split("\n")[0].replaceAll(household.ICP, "[ICP]"),
    );
    direct.Catalogues.push({
      Retailer: "Octopus Energy",
      Source: octopusSource,
      Status: "Octopus rates-only refresh failed",
    });
  }

  try {
    const offers = await liveContact(browser, household, now);
    direct.Catalogues.push(offers);
    console.log(
      "Contact: " +
        offers.ConditionalRates.length +
        " exact-ICP price previews refreshed",
    );
  } catch (e) {
    console.error(
      "Contact public quote unavailable: " +
        String(e.message).split("\n")[0].replaceAll(household.ICP, "[ICP]"),
    );
    direct.Catalogues.push({
      Retailer: "Contact Energy",
      Source: contactSource,
      Status: "Contact quote refresh failed",
    });
  }

  let toastRegional = [];

  try {
    toastRegional = await liveToastRegionalTariffs(page);
    console.log(
      "Toast: " +
        toastRegional.length +
        " published network-area rate cards refreshed",
    );
  } catch (e) {
    console.error(
      "Toast regional rate cards unavailable: " +
        String(e.message).split("\n")[0].replaceAll(household.ICP, "[ICP]"),
    );
  }

  try {
    const quote = await liveToastRates(page, household, now);
    direct.Catalogues.push({
      ...quote,
      Status:
        quote.Status +
        "; " +
        toastRegional.length +
        " published regional areas; Auckland/Vector rates not listed",
      RegionalTariffs: toastRegional,
    });
    console.log("Toast exact-ICP price preview refreshed");
  } catch (e) {
    console.error(
      "Toast price preview unavailable: " +
        String(e.message).split("\n")[0].replaceAll(household.ICP, "[ICP]"),
    );
    direct.Catalogues.push({
      Retailer: "Toast Electric",
      Source: toastRatesSource,
      Status:
        "Toast exact-ICP preview failed; published regional rate cards retained",
      RegionalTariffs: toastRegional,
    });
  }

  try {
    direct.Catalogues.push(await liveMeridian(page, household));
    console.log("Meridian: exact-ICP rates refreshed");
  } catch (e) {
    console.error(
      "Meridian price preview unavailable: " +
        String(e.message).split("\n")[0].replaceAll(household.ICP, "[ICP]"),
    );
    direct.Catalogues.push({
      Retailer: "Meridian Energy",
      Source: meridianSource,
      Status: "Meridian rate preview failed",
    });
  }

  try {
    direct.Catalogues.push(await liveEcotricity(page, household, now));
    console.log("Ecotricity: exact-ICP seasonal prices refreshed");
  } catch (e) {
    console.error(
      "Ecotricity price preview unavailable: " +
        String(e.message).split("\n")[0].replaceAll(household.ICP, "[ICP]"),
    );
    direct.Catalogues.push({
      Retailer: "Ecotricity",
      Source: ecotricitySource,
      Status: "Ecotricity rate preview failed",
    });
  }

  try {
    direct.Catalogues.push(await liveMercury(page, household));
    console.log("Mercury: exact-ICP Flat and Flex rates refreshed");
  } catch (e) {
    console.error(
      "Mercury price preview unavailable: " +
        String(e.message).split("\n")[0].replaceAll(household.ICP, "[ICP]"),
    );
    direct.Catalogues.push({
      Retailer: "Mercury",
      Source: mercurySource,
      Status: "Mercury rate preview failed",
    });
  }

  try {
    direct.Catalogues.push(await liveElectricKiwi(page, household, now));
    console.log("Electric Kiwi: exact-ICP prices refreshed");
  } catch (e) {
    console.error(
      "Electric Kiwi price preview unavailable: " +
        String(e.message).split("\n")[0].replaceAll(household.ICP, "[ICP]"),
    );
    direct.Catalogues.push({
      Retailer: "Electric Kiwi",
      Source: kiwiSource,
      Status: "Electric Kiwi rate preview failed",
    });
  }

  try {
    direct.Catalogues.push(await liveNova(page, household));
    console.log("Nova: exact-ICP residential tariff refreshed");
  } catch (e) {
    console.error(
      "Nova price preview unavailable: " +
        String(e.message).split("\n")[0].replaceAll(household.ICP, "[ICP]"),
    );
    direct.Catalogues.push({
      Retailer: "Nova Energy",
      Source: novaSource,
      Status: "Nova rate preview failed",
    });
  }

  try {
    const preview = await livePulsePreview(page, household);
    direct.Catalogues.push(preview);
    console.log("Pulse: " + preview.Status);
  } catch (e) {
    console.error(
      "Pulse price preview unavailable: " +
        String(e.message).split("\n")[0].replaceAll(household.ICP, "[ICP]"),
    );
    direct.Catalogues.push({
      Retailer: "Pulse Energy Alliance",
      Source: pulseSource,
      Status: "Pulse rate preview could not be checked",
    });
  }

  await atomic("direct-market.json", direct);
  console.log(
    "Direct: " +
      direct.Rates.length +
      " regional rates; " +
      direct.Catalogues.length +
      " catalogue statuses",
  );
} finally {
  if (page) {
    await page.close().catch(() => {});
  } else {
    await session
      .send("Target.closeTarget", { targetId: target })
      .catch(() => {});
  }
  await session.detach().catch(() => {});
}

process.exit(0);
