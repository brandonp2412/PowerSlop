import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { readFile, writeFile, rename } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import {
  assignedPublicSources,
  parseCnergyPublicClient,
  captureStackRates,
  parseVectorTransmissionSchedule,
  parseRateGateAucklandBillBenchmarks,
  parseAoteaHardwareOptions,
} from "../providers/assigned-public-a.mjs";
import { adonisFeeDocument } from "../providers/seven-terms.mjs";
import {
  parseAoteaPolicy,
  parseICP,
  parseVector,
} from "../providers/wholesale-six.mjs";
import { livePulsePreview } from "../providers/pulse.mjs";
import {
  capturePowerEdge,
  capturePulse,
  captureAdonis,
  capturePowerHub,
  captureTelnetPublicPricing,
  captureAotea,
  publicScrapingEntry,
  adonisLiveValidation,
  powerHubLiveValidation,
  parseIntellihubMeteringSupport,
  extractPowerHubFaqAnswers,
  assignedPublicNames,
} from "../providers/assigned-public-a.mjs";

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
  process.env.POWERSLOP_CDP ?? "http://127.0.0.1:9223",
);

const context = browser.contexts()[0],
  session = await browser.newBrowserCDPSession();

async function owned(fn) {
  let page, target;

  try {
    target = (
      await session.send("Target.createTarget", {
        url: "about:blank",
        background: true,
      })
    ).targetId;
    for (let i = 0; i < 40 && !page; i++) {
      for (const candidate of context.pages()) {
        let cdp;
        try {
          cdp = await context.newCDPSession(candidate);
          if (
            (await cdp.send("Target.getTargetInfo")).targetInfo.targetId ===
            target
          ) {
            page = candidate;
          }
        } catch {
          /* an independently owned page may close */
        } finally {
          await cdp?.detach().catch(() => {});
        }
        if (page) {
          break;
        }
      }
      if (!page) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    if (!page) {
      throw Error("Patchright-owned public research tab unavailable");
    }
    return await fn(page);
  } finally {
    if (page) {
      await page.close().catch(() => {});
    } else if (target) {
      await session
        .send("Target.closeTarget", { targetId: target })
        .catch(() => {});
    }
  }
}

const pageText = async (page, url) => {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 25000 });
  await page.waitForFunction(
    () => Boolean(document.body?.innerText?.trim()),
    {},
    { timeout: 12000 },
  );
  await page.waitForTimeout(1200);
  return page.evaluate(() => document.body.innerText);
};

const pageLinks = async (page) =>
  page
    .locator("a")
    .evaluateAll((els) =>
      els
        .map((a) => ({ text: a.innerText.trim(), href: a.href }))
        .filter((x) => x.href.startsWith("https://")),
    );

// Raw order keeps table rows together; Telnet's policy parser reads the default.
const extractPdf = async (bytes, mode = "raw-text") => {
  const p = spawnSync(
    fileURLToPath(new URL("../bin/powerslop", import.meta.url)),
    ["pdf-text", mode],
    { input: bytes, encoding: "utf8", timeout: 30000, maxBuffer: 5000000 },
  );
  if (p.status !== 0) {
    throw Error("PDF text extraction failed");
  }
  return p.stdout;
};

const pdfText = async (page, url, mode) => {
  const u = new URL(url);
  if (u.protocol !== "https:") {
    throw Error("Non-HTTPS document refused");
  }
  const r = await page.request.get(url, { timeout: 25000 }),
    type = r.headers()["content-type"] ?? "";
  if (!r.ok() || !/application\/pdf/i.test(type)) {
    throw Error(
      "Official PDF unavailable: " + r.status() + " " + type + " " + url,
    );
  }
  return extractPdf(await r.body(), mode);
};

const rateSources = Object.fromEntries(
  assignedPublicNames.map((n) => [n, assignedPublicSources[n]]),
);

const result = {};

try {
  // Capture Pulse's published offer and fee schedule. Check eligibility separately
  // with the exact-ICP calculator. An error leaves eligibility unknown.
  try {
    const c = await owned(async (page) => {
      const plans = await pageText(
        page,
        assignedPublicSources["Pulse Energy Alliance"][0],
      );
      const powerShift = await pageText(
        page,
        assignedPublicSources["Pulse Energy Alliance"][1],
      );
      const priceInfo = await pageText(
        page,
        assignedPublicSources["Pulse Energy Alliance"][9],
      );
      const rateHelp = await pageText(
        page,
        assignedPublicSources["Pulse Energy Alliance"][10],
      );
      const residentialTerms = await pdfText(
        page,
        assignedPublicSources["Pulse Energy Alliance"][11],
      );
      const productSchedule = await pdfText(
        page,
        assignedPublicSources["Pulse Energy Alliance"][13],
      );
      const addressQuotePage = await pageText(
        page,
        assignedPublicSources["Pulse Energy Alliance"][14],
      );
      const selectraText = await pageText(
        page,
        assignedPublicSources["Pulse Energy Alliance"][15],
      );
      const selectraPageLastUpdated = await page.evaluate(
        () =>
          document
            .querySelector('meta[property="article:modified_time"]')
            ?.getAttribute("content") ?? null,
      );
      const kiwiSwitchText = await pageText(
        page,
        assignedPublicSources["Pulse Energy Alliance"][20],
      );
      const septemberRateNoticeText = await pageText(
        page,
        assignedPublicSources["Pulse Energy Alliance"][21],
      );
      const eligibilityHelp = await pageText(
        page,
        assignedPublicSources["Pulse Energy Alliance"][16],
      );
      let powerCompareText = "",
        powerCompareUnavailable = "",
        powerCompareHTTPStatus = null;
      try {
        powerCompareText = await (async () => {
          const url = assignedPublicSources["Pulse Energy Alliance"][17];
          const response = await page.goto(url, {
            waitUntil: "domcontentloaded",
            timeout: 25000,
          });
          powerCompareHTTPStatus = response?.status() ?? null;
          await page.waitForFunction(
            () => {
              const t = document.body?.innerText?.replace(/\s+/g, " ") ?? "";
              return (
                /Estimated price\s*\$[\d,.]+\s*\/\s*30 days/i.test(t) &&
                /Daily charge\s*\$[\d.]+\s*\/day/i.test(t) &&
                /Anytime\s*\$[\d.]+\s*\/kWh/i.test(t)
              );
            },
            {},
            { timeout: 15000 },
          );
          await page.waitForTimeout(300);
          return page.evaluate(() => document.body.innerText);
        })();
      } catch (error) {
        // A frozen page never answers evaluate, which has no timeout of its own.
        const observed = await Promise.race([
          page.evaluate(() => ({
            url: location.href,
            title: document.title,
            text: document.body?.innerText ?? "",
          })),
          new Promise((_, reject) =>
            setTimeout(() => reject(Error("page frozen")), 5000),
          ),
        ]).catch(() => ({ url: page.url(), title: "", text: "" }));
        if (/powercompare\.co\.nz/.test(observed.url)) {
          powerCompareUnavailable = `Patchright could not read the expected estimated-price disclosure on Power Compare (HTTP ${powerCompareHTTPStatus ?? "unknown"}; page title=${observed.title || "blank"}). This refresh omits the secondary reference.`;
        } else {
          throw new Error(
            `Power Compare page did not show its expected approximate-price disclosure (HTTP ${observed.status ?? "unknown"}): ${String(error)}`,
          );
        }
      }
      const pricePromiseScheduleText = await pdfText(
        page,
        assignedPublicSources["Pulse Energy Alliance"][18],
      );
      const electricityChangeNotice = await pageText(
        page,
        assignedPublicSources["Pulse Energy Alliance"][19],
      );
      const powerCompareContext = await page.evaluate(
        () =>
          [...document.scripts]
            .map((x) => x.textContent ?? "")
            .find(
              (x) =>
                x.includes("consumption_context") &&
                x.includes("usageIsDefault"),
            ) ?? "",
      );
      if (
        powerCompareText &&
        (!/consumption_context/.test(powerCompareContext) ||
          !/usageIsDefault/.test(powerCompareContext) ||
          !/region_id/.test(powerCompareContext))
      ) {
        powerCompareUnavailable =
          "Power Compare showed a third-party estimate. Patchright could not verify from the page whether its default usage and region apply to the Auckland comparison. The comparison leaves out the estimate to avoid assuming a network.";
        powerCompareText = "";
      }
      const rateContactText = await pageText(
        page,
        assignedPublicSources["Pulse Energy Alliance"][12],
      );
      const rateContactFields = await page.evaluate(() =>
        [...document.querySelectorAll("input")]
          .map((x) => x.name)
          .filter((x) => ["Name", "Phone", "Email"].includes(x)),
      );
      if (
        !["Name", "Phone", "Email"].every((x) => rateContactFields.includes(x))
      ) {
        throw Error("Pulse Our Rates public contact fields changed");
      }
      const rateContactPage =
        rateContactText +
        " Public form fields: " +
        rateContactFields.join(", ");
      const promo = await pageText(
        page,
        "https://signup.pulseenergy.co.nz/150off",
      );
      await pageText(
        page,
        "https://pulseenergy.co.nz/about-pulse/plans-and-pricing/schedule-of-fees/",
      );
      const fees = await page.evaluate(() =>
        [
          ...(document.querySelector("table")?.querySelectorAll("tr") ?? []),
        ].map((r) => [...r.cells].map((x) => x.innerText.trim())),
      );
      const feesPageText = await page.evaluate(() => document.body.innerText);
      if (
        /A 1\.0% credit card surcharge fee will be charged and added to payments made by Mastercard and Visa/i.test(
          feesPageText,
        )
      ) {
        fees.push([
          "Credit card surcharge (Mastercard/Visa)",
          "1.0% of payment",
        ]);
      }
      return {
        plans,
        powerShift,
        priceInfo,
        rateHelp,
        residentialTerms,
        productSchedule,
        addressQuotePage,
        selectraText,
        selectraPageLastUpdated,
        eligibilityHelp,
        powerCompareText,
        powerCompareUnavailable,
        powerCompareContext,
        pricePromiseScheduleText,
        electricityChangeNotice,
        rateContactPage,
        promo,
        fees,
        kiwiSwitchText,
        septemberRateNoticeText,
      };
    });
    const preview = await owned(async (page) => {
      const household = JSON.parse(
        await readFile(
          new URL("../data/household.json", import.meta.url),
          "utf8",
        ),
      );
      const x = await livePulsePreview(page, household);
      return x.Status;
    }).catch((e) => {
      if (!String(e).includes("parseSelectorString")) {
        throw e;
      }
      return {
        status: "automation_unavailable",
        reason:
          "Patchright selector engine failed while inspecting the ordinary ICP preview. The preview outcome is unknown. The check provides no basis for inferring a tariff or eligibility.",
      };
    });
    const captured = capturePulse(
      c.plans,
      c.promo,
      c.fees,
      preview,
      c.powerShift,
      c.rateHelp,
      c.residentialTerms,
      c.rateContactPage,
      c.productSchedule,
      c.addressQuotePage,
      c.selectraText,
      c.selectraPageLastUpdated,
      c.eligibilityHelp,
      c.priceInfo,
      c.powerCompareText,
      c.powerCompareContext,
      c.pricePromiseScheduleText,
      c.electricityChangeNotice,
      c.powerCompareUnavailable,
      c.kiwiSwitchText,
      c.septemberRateNoticeText,
    );
    const kiwiRate =
      captured.partial_components.kiwiswitch_comparable_reference;
    const kiwiSummary = kiwiRate
      ? `$${kiwiRate.daily_nzd_per_day.toFixed(3)}/day, ${(kiwiRate.weekday_peak_nzd_per_kwh * 100).toFixed(2)}c peak, ${(kiwiRate.weekday_off_peak_nzd_per_kwh * 100).toFixed(2)}c off-peak and ${(kiwiRate.weekday_night_nzd_per_kwh * 100).toFixed(2)}c night`
      : "unavailable";
    result["Pulse Energy Alliance"] = publicScrapingEntry(
      "Pulse Energy Alliance",
      captured,
      `Official Power Shift and Price Promise schedules publish components, discount duration and eligibility, but no numeric daily or usage rates. ${captured.partial_components.september_2026_rate_notice ? "September 2026 help notice says rates can be viewed from 1 September 2026 after entering the account number; the notice has no amounts. " : ""}KiwiSwitch's live Auckland reference cites Billy for an 18 October 2026 GST-inclusive Vector address and is used as a modelled comparison without treating it as a Pulse quote. Its published rates are ${kiwiSummary}; weekend rates are half. The official fee schedule captures ${captured.service_fees.length} GST-inclusive conditional/event entries across electricity, metering and payment categories, including two rows priced “As quoted”.`,
      rateSources["Pulse Energy Alliance"],
      {
        partial_components: captured.partial_components,
        selectra_comparable_reference:
          captured.partial_components.selectra_comparable_reference,
        kiwiswitch_comparable_reference:
          captured.partial_components.kiwiswitch_comparable_reference,
        power_compare_reference:
          captured.partial_components.power_compare_reference,
        power_compare_reference_status:
          captured.partial_components.power_compare_reference_status,
        price_promise_schedule:
          captured.partial_components.price_promise_schedule,
        electricity_price_change_notice:
          captured.partial_components.electricity_price_change_notice,
        rate_preview_result: captured.rate_preview_result,
        eligibility: captured.eligibility,
        service_fees: captured.service_fees,
        pricing_gaps: [
          "Official Pulse Price Promise schedule publishes component inclusion and signup-discount handling but no numeric daily or usage rates. KiwiSwitch/Billy supplies a sourced Auckland comparison scenario, not a retailer quote or current exact-ICP tariff.",
        ],
        investigation_evidence: {
          price_promise_schedule:
            captured.partial_components.price_promise_schedule,
          product_schedule:
            "Official Power Shift Product Schedule states energy rates include delivery charges, network services, metering, billing, administration and the EA levy; daily charge remains standard over the weekend. No numeric tariff is present.",
          current_eligibility_help:
            captured.partial_components.power_shift_current_eligibility,
          live_public_icp_preview: captured.rate_preview_result,
          existing_quote_attempt:
            "OpenJev and Patchright address lookup on the official Power Shift rates route made no numeric rates available; the public getICPFromEMI request failed and returned no address suggestions. No contact or plan-change form was submitted.",
          selectra_reference:
            "Selectra Energy Core public Pulse page displays a Vector/Auckland Power Shift reference. It is a secondary source and not a Pulse quote.",
          kiwiswitch_reference:
            "KiwiSwitch public page cites Billy, the Electricity Authority comparison site, for Auckland/Vector GST-inclusive rates checked 18 October 2026. The captured rates are a comparison scenario only, without an official Pulse tariff effective date.",
          power_compare_page:
            captured.partial_components.power_compare_reference,
          power_compare_page_status:
            captured.partial_components.power_compare_reference_status,
          our_rates_page:
            "Official Our Rates page requests name, phone and email for a staff comparison; numeric rates are not displayed before contact.",
          price_info_page:
            "OpenJev read the official account price page. It states there are no changes to current electricity rates and that its October 2026 rates apply to natural gas only; prices exclude GST and an account number is required. No numeric household electricity rates are exposed.",
          electricity_price_change_notice:
            captured.partial_components.electricity_price_change_notice,
          current_weekend_schedule:
            "Help Centre says Saturday 12am through Sunday 11:59pm is half price; the Product Schedule states midnight Friday to midnight Sunday.",
          compliance_disclosure:
            "Retailer states complete pricing schedules are obtained by email; no email sent.",
          public_backend:
            "home/getDataFromBackend returned UI/configuration and Power Shift footnotes, no numeric tariff.",
          client_bundle:
            "Public React bundle exposes callPriceCalculator and loadRates endpoints. Configured ICP callPriceCalculator returned success:false, empty data and “unable to find your rates”; no apiData was available for loadRates.",
          ordinary_signup:
            "Family signup accepts a public address or ICP to qualify location but exposes no plan price before application; no application was submitted.",
        },
      },
    );
  } catch (e) {
    console.error("Pulse public scrape: " + e.message);
  }

  // Adonis: scrape the advertised Auckland/general card and both explicit
  // regional selectors without submitting any offer request.
  try {
    const c = await owned(async (page) => {
      const base = "https://adonisenergy.net/electricity";
      await pageText(page, base);
      const accordionButtons = page.locator("button.accordion-header");
      const accordionNames = await accordionButtons.allTextContents();
      const generalIndex = accordionNames.findIndex(
        (x) =>
          x.trim() ===
          "General all areas except Aurora Energy and Network Tasman:",
      );
      const selector = accordionButtons.nth(generalIndex);
      if (generalIndex < 0 || (await accordionButtons.count()) < 3) {
        throw Error("Adonis general regional selector missing");
      }
      const generalButtonId = await selector.getAttribute("id");
      await selector.evaluate((el) => el.click());
      await page.waitForFunction(
        (id) =>
          document.getElementById(id)?.getAttribute("aria-expanded") === "true",
        generalButtonId,
        { timeout: 8000 },
      );
      const text = await page.evaluate(() => document.body.innerText);
      const link = (await pageLinks(page)).find(
        (x) => x.text === "Service Fees",
      )?.href;
      if (link !== "https://terms.adonisenergy.net/servicefees.pdf") {
        throw Error("Adonis official fee PDF link changed");
      }
      const feeBytes = await page.request.get(link, { timeout: 20000 });
      if (!feeBytes.ok()) {
        throw Error("Adonis fees PDF HTTP " + feeBytes.status());
      }
      const feeBytesBody = await feeBytes.body(),
        feeSummary = adonisFeeDocument(feeBytesBody),
        feeText = await extractPdf(feeBytesBody);
      const regional = [];
      for (const region of ["Aurora Energy", "Network Tasman"]) {
        await pageText(page, base);
        const accordionButtons = page.locator("button.accordion-header");
        const accordionNames = await accordionButtons.allTextContents();
        const regionIndex = accordionNames.findIndex(
          (x) => x.trim() === region,
        );
        const selector = accordionButtons.nth(regionIndex);
        if (regionIndex < 0) {
          throw Error("Adonis regional selector missing: " + region);
        }
        await selector.evaluate((el) => el.click());
        const buttonId = await selector.getAttribute("id");
        await page.waitForFunction(
          (id) =>
            document.getElementById(id)?.getAttribute("aria-expanded") ===
            "true",
          buttonId,
          { timeout: 8000 },
        );
        const panelId = await selector.getAttribute("aria-controls");
        const regionText = await page.locator("#" + panelId).innerText();
        regional.push({
          region,
          timeBands: regionText.replace(/\s+/g, " ").trim(),
        });
      }
      return { text, feeSummary, feeText, regional };
    });
    const captured = captureAdonis(c.text, c.feeText, c.regional);
    const src = [
      ...rateSources["Adonis Energy"],
      "https://terms.adonisenergy.net/servicefees.pdf",
    ];
    result["Adonis Energy"] = publicScrapingEntry(
      "Adonis Energy",
      captured,
      adonisLiveValidation(captured) +
        " Regional selectors live-checked: " +
        c.regional
          .map(
            (x) =>
              x.region + " (" + x.timeBands.replace(/\s+/g, " ").trim() + ")",
          )
          .join("; "),
      src,
      {
        rates: captured.rates,
        fees: captured.fees,
        regional_schedules: captured.regional_schedules,
        not_current_export_rate: captured.not_current_export_rate,
        pricing_gaps: [
          "The daily figures are as published. Adonis warns that new-customer rates and daily rates may vary by location. The price cards give no effective date.",
        ],
        research_fallback: {
          browser: "Patchright",
          jev_attempt:
            "OpenJev read the live selector and labels; its snapshot reference was parsed as CSS and a unique selector click timed out without activating the accordion.",
          reason:
            "Needed to reveal the normal published regional time bands. Patchright DOM click expanded the visible accordion; no authentication or access control was involved.",
        },
      },
    );
  } catch (e) {
    console.error("Adonis public scrape: " + e.message);
  }

  // PowerHub current plan page contains its fee schedule; bill explainer
  // confirms which at-cost pass-through amounts cannot be known until invoiced.
  try {
    const c = await owned(async (page) => {
      const plans = await pageText(page, assignedPublicSources.PowerHub[0]),
        bill = await pageText(page, assignedPublicSources.PowerHub[2]),
        home = await pageText(page, assignedPublicSources.PowerHub[8]);
      await pageText(page, assignedPublicSources.PowerHub[3]);
      const scheduleLink = (await pageLinks(page)).find(
        (x) => x.text === "Electricity price schedules from 1 April 2026",
      )?.href;
      if (scheduleLink !== assignedPublicSources.PowerHub[4]) {
        throw Error("Current Vector public transmission schedule link changed");
      }
      const vectorTransmissionText = await pdfText(page, scheduleLink);
      const intellihubSupport = await pageText(
          page,
          assignedPublicSources.PowerHub[5],
        ),
        intellihubAudit = await pdfText(
          page,
          assignedPublicSources.PowerHub[6],
        );
      const household = JSON.parse(
        await readFile(
          new URL("../data/household.json", import.meta.url),
          "utf8",
        ),
      );
      const connectionResponse = await page.request.post(
        assignedPublicSources.PowerHub[7],
        {
          form: {
            action: "eri_get_icp_details_ajax",
            icp_number: household.ICP,
          },
          headers: { Referer: "https://poweredge.nz/joinnow/" },
          timeout: 15000,
        },
      );
      if (!connectionResponse.ok()) {
        throw Error(
          "Read-only public ICP connection metadata HTTP " +
            connectionResponse.status(),
        );
      }
      const connection = parseICP(
          await connectionResponse.json(),
          household.ICP,
        ),
        gxpCode = connection.POC.slice(0, 3);
      await pageText(page, assignedPublicSources.PowerHub[1]);
      const questions = [
        "What do I actually pay each month?",
        "What is the Refundable Prudential, and how much is it?",
        "What is the 10%, and when does it apply?",
        "Are there charges that are not on the fee schedule?",
        "Do you add a markup to the wholesale price?",
      ];
      for (const question of questions) {
        const button = page.getByRole("button", {
          name: question,
          exact: true,
        });
        await button.click({ timeout: 8000 });
      }
      const faqBody = await page.evaluate(() => document.body.innerText),
        answers = extractPowerHubFaqAnswers(faqBody, questions);
      return {
        plans,
        bill,
        home,
        answers,
        vectorTransmissionText,
        scheduleLink,
        intellihubSupport,
        intellihubAudit,
        connection,
        gxpCode,
      };
    });
    const captured = capturePowerHub(c.plans, c.bill, c.answers, c.home);
    const transmission = parseVectorTransmissionSchedule(
        c.vectorTransmissionText,
        c.scheduleLink,
      ),
      gxpRate = transmission.rates.find((x) => x.gxp_code === c.gxpCode),
      mep = parseIntellihubMeteringSupport(
        c.intellihubSupport,
        c.intellihubAudit,
      ),
      asOf = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Pacific/Auckland",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date()),
      vectorDistribution = parseVector(
        [c.vectorTransmissionText],
        c.connection.PriceCategory,
        c.connection.Network,
        asOf,
      );
    if (!gxpRate) {
      throw Error("Configured ICP GXP is not in current Vector schedule");
    }
    result.PowerHub = publicScrapingEntry(
      "PowerHub",
      captured,
      powerHubLiveValidation(captured) +
        ` Public pricing guidance says membership starts to pay at about $${captured.membership_guidance.membership_break_even_spend_nzd_per_month}/month and battery subscription at about $${captured.membership_guidance.battery_subscription_break_even_spend_nzd_per_month}/month; these are approximate spend thresholds, not additional tariff charges or guaranteed savings. Current Vector ${c.connection.PriceCategory} distribution tariff: $${vectorDistribution.Daily.toFixed(4)}/day, peak $${vectorDistribution.Peak.toFixed(4)}/kWh, off-peak $${vectorDistribution.OffPeak.toFixed(4)}/kWh ex GST; wholesale loss factor ${vectorDistribution.LossFactor}. Current Vector GXP transmission schedule is ${transmission.effective_date}, GST-exclusive; configured GXP ${c.gxpCode} rate $${gxpRate.monthly_nzd_per_0_001_percent_gxp_share_ex_gst.toFixed(4)}/month per 0.001% GXP share. The invoice formula uses each trader’s historic GXP percentage share; that retailer allocation is not a household rate. The export deduction is ${captured.export_fee_rate_percent}% of GST-inclusive wholesale export value; customer retains ${captured.export_customer_share_percent}%.`,
      [...rateSources.PowerHub],
      {
        fees: captured.fees,
        fee_schedule_current_at: captured.fee_schedule_current_at,
        membership_nzd: captured.membership,
        optional_battery_monthly_nzd: captured.optionalBatteryMonthly,
        membership_guidance: captured.membership_guidance,
        billing_source: captured.billing_source,
        billing_component_terms: captured.billing_component_terms,
        configured_icp_network: {
          network: c.connection.Network,
          price_category: c.connection.PriceCategory,
          gxp_code: c.gxpCode,
          mep_identifier: c.connection.MEP,
          lookup_source: assignedPublicSources.PowerHub[7],
          lookup: "Read-only public connection metadata; raw ICP not retained",
        },
        configured_vector_distribution: {
          category: vectorDistribution.Category,
          daily_nzd_per_day_ex_gst: vectorDistribution.Daily,
          peak_nzd_per_kwh_ex_gst: vectorDistribution.Peak,
          off_peak_nzd_per_kwh_ex_gst: vectorDistribution.OffPeak,
          loss_factor: vectorDistribution.LossFactor,
          effective_date: vectorDistribution.Effective,
          source: c.scheduleLink,
          loss_factor_source: c.scheduleLink,
        },
        wholesale_formula: {
          provider_statement:
            "Half-hour spot market price multiplied by the distribution loss factor; PowerHub service fee added separately.",
          loss_factor: vectorDistribution.LossFactor,
          service_fee_nzd_per_kwh_inc_gst: captured.fees.find(
            (x) => x.Label === "Consumption service",
          ).Amount,
          service_fee_tax_basis: "GST-inclusive per PowerHub fee page",
          formula:
            "(GXP half-hour spot price × Vector distribution loss factor) + PowerHub consumption service fee",
        },
        vector_transmission_schedule: transmission,
        configured_gxp_transmission_rate: gxpRate,
        metering_provider_evidence: mep,
        metering_proxy: {
          basis:
            "Comparable published metering pass-through from a Vector-area retailer; scenario only, not the configured Intellihub lease price.",
          daily_nzd_inc_gst: 0.4945,
          source: "https://www.ecosmart.co.nz/legal/rates/2026-09-01/",
          sensitivity:
            "Each $0.10/day difference in actual MEP charge changes a 30.4-day month by $3.04.",
        },
        prudential: captured.prudential,
        export_fee_terms: captured.export_fee_terms,
        export_fee_rate_percent: captured.export_fee_rate_percent,
        export_fee_basis: captured.export_fee_basis,
        export_customer_share_percent: captured.export_customer_share_percent,
        export_fee_source: captured.export_fee_source,
        monthly_charge_terms: captured.monthly_charge_terms,
        fee_schedule_complete_statement:
          captured.fee_schedule_complete_statement,
        pricing_gaps: [
          "Vector’s official schedule supplies the configured GXP monthly price and invoice formula, but not PowerHub’s GXP percentage share; that share is based on PowerHub’s historic ICP submissions and cannot be assigned to this household from the public schedule. The configured MEP’s New Zealand support page directs billing questions to the retailer and publishes no lease amount; PowerHub only says its meter charge is passed through at cost. The Ecosmart metering amount is a proxy only, not PowerHub’s actual MEP charge.",
        ],
        research_fallback: {
          browser: "OpenJev then Patchright",
          jev_attempt:
            "Jev followed the prior joinpowerhub.co.nz address, which redirects to the current PowerHub site, and read the homepage guidance: about $300/month for membership to start paying and about $450/month for the battery subscription.",
          reason:
            "Jev could read the homepage guidance. The refresh uses a hidden Patchright tab to capture all live tariff components and check the fee schedule. It enters no form details.",
        },
      },
    );
  } catch (e) {
    console.error("PowerHub public scrape: " + e.message);
  }

  // Fetch Aotea's mandatory equipment and service charges, its policy PDF and
  // every linked current regional schedule PDF from the official pricing page.
  try {
    const c = await owned(async (page) => {
      const text = await pageText(
        page,
        assignedPublicSources["Aotea Energy"][0],
      );
      const links = await pageLinks(page);
      const policy = links.find((x) => x.text === "OUR PRICING POLICY")?.href;
      if (
        !policy ||
        new URL(policy).hostname !== "offload-assets.framercoder.com"
      ) {
        throw Error("Aotea linked pricing policy missing");
      }
      const policyText = await pdfText(page, policy);
      const downloads = links.filter(
        (x) => x.text === "Download" && /\.pdf(?:$|\?)/i.test(x.href),
      );
      if (downloads.length < 3) {
        throw Error("Aotea regional download list changed");
      }
      const schedules = [];
      for (const x of downloads) {
        const extracted = await pdfText(page, x.href);
        const effectiveDate =
          extracted.match(/Effective\s+(\d{1,2} [A-Za-z]+ \d{4})/i)?.[1] ??
          null;
        schedules.push({ source: x.href, effectiveDate, extracted });
      }
      const faqText = await pageText(
        page,
        assignedPublicSources["Aotea Energy"][4],
      );
      const apiDocs = await pageText(
        page,
        assignedPublicSources["Aotea Energy"][5],
      );
      const productText = await pageText(
        page,
        assignedPublicSources["Aotea Energy"][6],
      );
      return {
        text,
        faqText,
        policy,
        policyText,
        schedules,
        apiDocs,
        productText,
      };
    });
    const policyFees = parseAoteaPolicy(c.policyText);
    const captured = captureAotea(
      c.text,
      c.policyText,
      c.schedules,
      c.faqText,
      c.apiDocs,
    );
    const hardware = parseAoteaHardwareOptions(c.productText),
      planInstallation = captured.fees.find((x) =>
        x.Label.startsWith("Advertised installation"),
      )?.Amount,
      faqInstallation = Number(
        c.faqText
          .match(/What's included in your \$([\d,]+) install fee\?/i)?.[1]
          ?.replaceAll(",", ""),
      );
    if (
      !Number.isFinite(planInstallation) ||
      hardware.installation_nzd !== planInstallation ||
      hardware.installation_nzd !== faqInstallation
    ) {
      throw Error(
        "Aotea standard installation prices conflict across live official pages",
      );
    }
    const src = [
      ...rateSources["Aotea Energy"],
      c.policy,
      ...c.schedules.map((x) => x.source),
      assignedPublicSources.PowerHub[3],
      assignedPublicSources.PowerHub[4],
    ];
    const auckland = captured.network_rate_tables.find((x) =>
      x.network.includes("Vector Electricity — Auckland Network"),
    );
    const configuredNetwork = result.PowerHub?.configured_icp_network;
    const configuredNetworkName =
      configuredNetwork?.network === "UNET"
        ? "Vector Electricity — Northern Network"
        : "Vector Electricity — Auckland Network";
    const configuredTable = captured.network_rate_tables.find((x) =>
      x.network.includes(configuredNetworkName),
    );
    const configuredNetworkRate =
      configuredTable?.rates.find(
        (x) => x.category === configuredNetwork?.price_category,
      ) ?? null;
    const configuredLossFactor =
      result.PowerHub?.configured_vector_distribution?.loss_factor ?? null;
    const regionalRates = auckland.rates
      .map(
        (x) =>
          `${x.category} ${x.daily_nzd_inc_gst.toFixed(3)}/day; peak ${x.peak_nzd_per_kwh_inc_gst.toFixed(5)}/kWh; off-peak ${x.off_peak_nzd_per_kwh_inc_gst.toFixed(5)}/kWh`,
      )
      .join("; ");
    const configuredRateText = configuredNetworkRate
      ? `${configuredTable.network}, category ${configuredNetwork?.price_category}: $${configuredNetworkRate.daily_nzd_ex_gst.toFixed(4)}/day, peak $${configuredNetworkRate.peak_nzd_per_kwh_ex_gst.toFixed(4)}/kWh, off-peak $${configuredNetworkRate.off_peak_nzd_per_kwh_ex_gst.toFixed(4)}/kWh ex GST, effective 1 April 2026; official Vector loss factor ${configuredLossFactor}. Aotea's API billing formula states wholesale GXP price plus network import rate; its treatment of loss adjustments is not stated.`
      : "Configured-ICP Vector delivery category not matched to the public regional schedule.";
    result["Aotea Energy"] = publicScrapingEntry(
      "Aotea Energy",
      captured,
      `Live public AE Power Plan: AE-1 from $${captured.fees.find((x) => x.Label === "Minimum battery").Amount.toFixed(0)} plus installation $${captured.fees.find((x) => x.Label.startsWith("Advertised installation")).Amount.toFixed(0)} is the published access prerequisite; the plan fee is $${captured.fees.find((x) => x.Label === "Power plan").Amount.toFixed(2)}/month. Its official Product page lists 16 kWh battery configurations with 6, 8 and 10 kW inverters; all three hardware prices and the $${hardware.installation_nzd.toFixed(0)} installation fee are captured separately. Its Power Plan page says the plan is optional and customers may keep their existing retailer, while its FAQ says a customer must switch to Aotea during setup; the public eligibility claims conflict. ${configuredRateText} Current Auckland Vector residential rates, GST-inclusive derived at 15% from the 1 April 2026 ex-GST schedule: ${regionalRates}. Pricing policy lists metering $${policyFees[0].Amount.toFixed(2)}/day and levy $${policyFees[1].Amount.toFixed(4)}/kWh; their effective date and GST basis are not stated. Public API docs expose billing formulas for account-key-authorized batteries, not an anonymous tariff catalogue: the billing-period formula includes wholesale GXP price, EDB network rates and EA levy; GST is added to imports and exports are GST-free. The API also says per-period market/network prices are before GST and levy; no account or battery access was used.`,
      src,
      {
        fees: [...captured.fees, ...policyFees],
        hardware_options: hardware,
        eligibility: captured.eligibility,
        billing_faq: captured.billing_faq,
        customer_api_access: captured.customer_api_access,
        configured_icp_network_rate: configuredNetworkRate,
        configured_loss_factor: configuredLossFactor,
        regional_network_schedules: captured.public_network_schedules,
        regional_rate_tables: captured.network_rate_tables,
        regulatory_levy_comparison: {
          source: assignedPublicSources["Aotea Energy"][2],
          gazette_source: assignedPublicSources["Aotea Energy"][3],
          effective_date: "2026-07-01",
          authority_purchaser_levy_nzd_per_mwh: {
            common_quality: 0.2561,
            market_operations: 0.6728,
            supply_reliability: 0.0982,
            EECA: 0.1925,
            other: 0.1382,
            total: 1.3578,
          },
          authority_retailer_levy_nzd_per_icp_year: {
            registry_and_consumer_operations: 0.6855,
            consumer_participation: 2.9,
            total: 3.5855,
          },
          treatment:
            "Industry levy schedule is not substituted for Aotea’s published consumer-facing 0.15c/kWh charge; no conversion or incidence formula is disclosed.",
        },
        pricing_gaps: [
          "Aotea publishes the wholesale GXP + EDB import-rate formula and GST/levy treatment, but does not disclose whether its wholesale input includes loss adjustment. Its API outputs require an account-created bearer key and are limited to batteries visible to that account, so no public configured-ICP response is available. Exact Intellihub MEP daily charge and Vector GXP transmission allocation remain unknown; Ecosmart transmission is only a sourced proxy. The published 0.15c/kWh levy and 29c/day metering have no stated effective date or GST basis. AE-1 dispatch changes household imports; this output does not simulate battery operation.",
        ],
        research_fallback: {
          browser: "OpenJev then Patchright",
          jev_attempt:
            "Jev read the live Product and Power Plan pages and official FAQ. Live public pages all show a $2,000 installation fee; the $1,500 search excerpt is stale.",
          reason:
            "The hidden Patchright refresh now cross-checks the Product, Power Plan and FAQ installation prices, and captures all public battery configurations; no application or account flow is used.",
        },
      },
    );
  } catch (e) {
    console.error("Aotea public scrape: " + e.message);
  }

  // The C+nergy public application client exposes its ICP rate preview as an
  // unauthenticated, read-only RPC. Retrieve applicable rates before personal
  // details or any application/quote submission.
  try {
    const c = await owned(async (page) => {
      const home = await pageText(page, "https://cnergy.co.nz/");
      const quote = await pageText(page, "https://app.cnergy.co.nz/quote");
      const apply = await pageText(page, "https://app.cnergy.co.nz/apply");
      const scripts = await page.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .map((x) => x.name)
          .filter(
            (x) =>
              x.startsWith(location.origin + "/_next/static/") &&
              /\.js(?:\?|$)/.test(x),
          ),
      );
      if (!scripts.length) {
        throw Error(
          "C+nergy first-party public pricing client scripts missing",
        );
      }
      const scriptTexts = await Promise.all(
        scripts.map(async (u) => {
          const r = await page.request.get(u, { timeout: 15000 });
          return r.ok() ? r.text() : "";
        }),
      );
      await page.goto("https://cnergy.co.nz/support.html#terms", {
        waitUntil: "domcontentloaded",
        timeout: 20000,
      });
      await page.waitForTimeout(500);
      await page.evaluate(() =>
        [...document.querySelectorAll("button")]
          .find((x) => x.innerText.trim() === "Terms & Conditions")
          ?.click(),
      );
      await page.waitForFunction(
        () => document.body?.innerText?.includes("Version 1.2"),
        {},
        { timeout: 15000 },
      );
      const terms = await page.locator("details").evaluateAll((ds) => {
        for (const d of ds) {
          if (
            /5\. Pricing and Plans|7\. Billing and Payment/.test(d.innerText)
          ) {
            d.open = true;
          }
        }
        return ds
          .filter((d) => d.open)
          .map((d) => d.innerText)
          .join("\n");
      });
      const client = parseCnergyPublicClient(scriptTexts);
      const household = JSON.parse(
        await readFile(
          new URL("../data/household.json", import.meta.url),
          "utf8",
        ),
      );
      const ICP = household.ICP;
      if (typeof ICP !== "string" || !ICP) {
        throw Error(
          "Configured ICP unavailable for C+nergy public rate lookup",
        );
      }
      const response = await page.request.post(
        client.projectUrl + "/rest/v1/rpc/get_public_intake_rates",
        {
          headers: {
            apikey: client.publishableKey,
            Authorization: "Bearer " + client.publishableKey,
            "Content-Type": "application/json",
          },
          data: { p_type: "R", p_icp: ICP },
          timeout: 20000,
        },
      );
      const payload = await response.json().catch(() => null);
      if (!response.ok()) {
        throw Error("C+nergy public ICP rate RPC HTTP " + response.status());
      }
      return { home, quote, apply, terms, scriptTexts, payload };
    });
    const captured = captureStackRates(
        c.home,
        c.terms,
        c.quote,
        c.apply,
        c.scriptTexts,
        c.payload,
      ),
      rate = captured.rates[0];
    result["Stack Energy"] = publicScrapingEntry(
      "Stack Energy",
      captured,
      `Live configured-ICP C+nergy plan: $${rate.Daily.toFixed(2)}/day; $${rate.Volume.toFixed(2)}/kWh; GST-exclusive per C+nergy quote, plus its EA levy; public RPC returned one applicable residential plan. Effective date and separate levy are not returned.`,
      rateSources["Stack Energy"],
      {
        captured_at: new Date().toISOString(),
        rates: captured.rates,
        public_rpc: captured.public_rpc,
        tax_basis: captured.tax_basis,
        rate_effective_date: captured.rate_effective_date,
        source_effective_date: captured.source_effective_date,
        pricing_gaps: captured.pricing_gaps,
        research_fallback: captured.research_fallback,
      },
    );
  } catch (e) {
    console.error("Stack public scrape: " + e.message);
  }

  // Power Edge imports are not published. Extract the separate solar export
  // offer and complimentary-meter terms, while retaining the solar restriction.
  try {
    const c = await owned(async (page) => ({
      home: await pageText(page, "https://poweredge.nz/"),
      join: await pageText(page, assignedPublicSources["Power Edge"][0]),
      fees: await pageText(page, assignedPublicSources["Power Edge"][3]),
      faq: await pageText(page, assignedPublicSources["Power Edge"][4]),
      alternateHome: await pageText(
        page,
        assignedPublicSources["Power Edge"][5],
      ),
      contractPdf: await pdfText(page, assignedPublicSources["Power Edge"][6]),
      solarOffer: await pageText(page, assignedPublicSources["Power Edge"][7]),
    }));
    const captured = capturePowerEdge(
      c.home,
      c.join,
      c.fees,
      c.faq,
      c.alternateHome,
      c.contractPdf,
      c.solarOffer,
    );
    const terms = await owned(async (page) =>
      pageText(page, "https://poweredge.nz/tc/"),
    );
    if (
      !/8\.2\. Our prices for electricity supply to your premises/i.test(
        terms,
      ) ||
      !/upon you becoming our customer we will provide to you a summary[\s\S]{0,500}our prices and fees for our services/i.test(
        terms,
      )
    ) {
      throw Error("Power Edge published contract price-notice terms changed");
    }
    result["Power Edge"] = publicScrapingEntry(
      "Power Edge",
      captured,
      `Live residential export offer: ${captured.export_rates.year_round_nzd_per_kwh * 100}c/kWh year-round and ${captured.export_rates.winter_peak_nzd_per_kwh * 100}c/kWh winter peak; a separate solar-package landing page advertises ${captured.additional_solar_export_offer.rate_cents_per_kwh}c/kWh export but no effective date, GST basis or associated import tariff; official fees page publishes ${captured.service_fees.filter((x) => x.gstInclusive === true).length} GST-inclusive conditional/event fees (no effective date displayed). FAQ states its EA levy is typically around $${captured.ea_levy_reference.typical_monthly_nzd.toFixed(2)}/month for an average household, charged on grid imports but not exports; the versioned contract states quoted prices are GST-exclusive unless otherwise stated; exact ICP levy amount is unstated. FAQ states night import periods are ${captured.time_schedule.general_night_hours} generally and ${captured.time_schedule.orion_and_wellington_night_hours} on Orion/Wellington. The alternate public homepage advertises peak/off-peak import options, but it and the public quote form publish no numeric import rates. The homepage says “NO exit fee”, while the fee schedule lists a $150 contract-breaking fee applicable for 24 months; public pages do not reconcile them. The quote form requests personal/contact and ICP details before any pricing is shown; no details were submitted.`,
      [...assignedPublicSources["Power Edge"]],
      {
        captured_at: new Date().toISOString(),
        export_rates: captured.export_rates,
        additional_solar_export_offer: captured.additional_solar_export_offer,
        export_rate_tax_basis: captured.export_rate_tax_basis,
        public_contract_pricing: captured.public_contract_pricing,
        exit_fee_disclosure_conflict: captured.exit_fee_disclosure_conflict,
        service_fees: captured.service_fees,
        time_schedule: captured.time_schedule,
        ea_levy_reference: captured.ea_levy_reference,
        free_meter_upgrade: captured.free_meter_upgrade,
        eligibility: captured.eligibility,
        terms_evidence: captured.public_contract_pricing,
        pricing_gaps: [
          "Power Edge publishes a 14.37c/kWh solar-package export amount without effective date, GST basis or associated import tariff. It publishes no numeric import rate; the public quote form requests personal/contact and ICP details before any price is shown. The approximate typical EA levy has no exact ICP formula. The “NO exit fee” homepage claim and 24-month $150 contract-breaking fee are unreconciled.",
        ],
        research_fallback: {
          browser: "OpenJev",
          jev_attempt:
            "Opened https://poweredge.nz/get-a-quote-lp/ and read its 14.37c/kWh headline and solar-owner package context; the public form asks for name, email and phone before further offer details.",
          reason:
            "The production adapter retrieves only the page’s public text in a hidden Patchright tab; no fields were entered and no form was submitted.",
        },
      },
    );
  } catch (e) {
    console.error("Power Edge public scrape: " + e.message);
  }

  // Capture the third-party Auckland bill benchmarks as cross-validation only.
  // RateGate does not expose the bill rate components, so these values are not
  // converted into a tariff or included in the half-hour ranking.
  try {
    const reference = await owned(async (page) => {
      await pageText(page, "https://rategate.nz/power/stats/");
      const titles = await page
        .locator("#place-auckland svg.stats-strip title")
        .allTextContents();
      const mainText = await page.locator("main").innerText();
      return parseRateGateAucklandBillBenchmarks(titles, mainText);
    });
    for (const name of ["Pulse Energy Alliance", "Power Edge"]) {
      const records = reference.records.filter((x) => x.retailer === name);
      if (!result[name] || records.length === 0) {
        throw Error(`RateGate cross-validation data missing for ${name}`);
      }
      result[name].third_party_bill_benchmark = {
        ...reference,
        captured_at: new Date().toISOString(),
        records,
      };
    }
  } catch (e) {
    console.error("RateGate cross-validation scrape: " + e.message);
  }

  // Telnet now publishes numeric Auckland/Vector example rate cards on its
  // first-party Energy subdomain. Capture both tax-toggle states; never enter
  // the signup flow or infer an unlisted weekend price.
  try {
    const c = await owned(async (page) => {
      await pageText(page, assignedPublicSources["Telnet Energy"][0]);
      const cards = page.locator("#plans article");
      const before = await cards.evaluateAll((xs) =>
        xs.map((x) => x.innerText),
      );
      const fullPageBefore = await page.evaluate(() => document.body.innerText);
      if (before.length !== 4) {
        throw Error("Telnet public plan card set missing");
      }
      const clicked = await page.evaluate(() => {
        const label = [...document.querySelectorAll("label")].find((x) =>
          x.innerText.includes("With GST"),
        );
        if (!label) {
          return false;
        }
        label.click();
        return true;
      });
      if (!clicked) {
        throw Error("Telnet GST display control missing");
      }
      await page.waitForFunction(
        () =>
          document.body?.innerText?.includes("Prices shown include GST at 15%"),
        {},
        { timeout: 5000 },
      );
      const after = await cards.evaluateAll((xs) => xs.map((x) => x.innerText));
      const fullPageText = await page.evaluate(() => document.body.innerText);
      const termsText = await pdfText(
        page,
        assignedPublicSources["Telnet Energy"][2],
        "text",
      );
      const consumerPolicy = await pdfText(
        page,
        assignedPublicSources["Telnet Energy"][3],
        "text",
      );
      const accountResponse = await page.request.get(
        "https://energy.telnetnz.co.nz/api/account",
        { timeout: 12000 },
      );
      const accountBody = await accountResponse.text();
      return {
        before,
        after,
        fullPageText: fullPageBefore + "\n" + fullPageText,
        termsText,
        consumerPolicy,
        accountApi: {
          status: accountResponse.status(),
          contentType: accountResponse.headers()["content-type"] ?? "",
          containsPlanRates:
            /Anytime usage|Time of Use Saver|\d+\.\d+c\/kWh/i.test(accountBody),
        },
      };
    });
    const captured = captureTelnetPublicPricing(
      c.before,
      c.after,
      c.fullPageText,
      c.termsText,
      c.consumerPolicy,
    );
    if (c.accountApi.status !== 200 || c.accountApi.containsPlanRates) {
      throw Error("Telnet public account endpoint behavior changed");
    }
    result["Telnet Energy"] = publicScrapingEntry(
      "Telnet Energy",
      captured,
      "Live first-party Telnet plan cards returned four Auckland/Vector residential examples: standard Anytime $2.66/day + 23.2c/kWh; standard Time of Use $2.95/day + 27.3c daytime / 13.3c night; low-user Anytime $1.71/day + 27.5c/kWh; low-user Time of Use $1.71/day + 32.9c daytime / 16.4c night (all ex GST). The “With GST” toggle showed the corresponding prices including 15% GST. Terms say plan export credits are the applicable cents/kWh plus GST if any; the public cards provide no numeric export rate. The cards show regional examples only. The address page gave no suggestions for the configured ICP. The plan page advertises cheaper weekends but publishes day/night rates labelled every day and no distinct weekend rate.",
      rateSources["Telnet Energy"],
      {
        captured_at: new Date().toISOString(),
        network: captured.rates[0].network ?? "Vector",
        rates: captured.rates,
        tax_basis: captured.tax_basis,
        rate_effective_date: null,
        eligibility: captured.eligibility,
        export_rate: captured.export_rate,
        public_weekend_claim: captured.public_weekend_claim,
        fees: captured.fees,
        exact_address_lookup: captured.exact_address_lookup,
        pricing_gaps: captured.pricing_gaps,
        investigation_evidence: {
          public_rate_page:
            "The first-party Telnet Energy page labels its displayed figures “Example prices for Auckland (Vector network), before GST”, and the With GST toggle says it applies 15%. All four standard/low-user plan cards were scraped in both tax modes.",
          export_credit_terms:
            "Residential Energy Terms clause 5.6(h) says electricity supplied by the customer is credited at the pricing-plan rate per kWh plus GST (if any). No numerical export credit is displayed in the four public plan cards.",
          address_quote:
            "Jev entered the address and found no exact match in the address suggestions. Patchright also found no suggestions for the configured property. Neither check submitted a Find plans or application step.",
          public_frontend_api:
            "Page load called GET /api/account (HTTP 200); response contains account/session status and no plan prices. Numeric rates are rendered in first-party page plan cards, not that API.",
          fee_documents:
            "Current linked Energy terms say credit-card payment surcharges apply without an amount, allow pass-through regulatory/network/meter-owner fees, and refer special service fees to a schedule not linked from the plan page. Telnet’s Consumer Care Policy says no residential conditional discounts or early termination fees.",
          weekend_schedule:
            "Marketing says Time of Use Saver is cheaper at night and weekends; the only numeric schedule lists daytime 07:00–21:00 and night 21:00–07:00 “every day”. No separate weekend unit rate was published, so the adapter does not infer one.",
        },
      },
    );
  } catch (e) {
    console.error("Telnet public scrape: " + e.message);
  }

  const missing = assignedPublicNames.filter((n) => !result[n]);
  if (missing.length) {
    throw Error("Assigned live scraping incomplete: " + missing.join(", "));
  }
  const tmp = new URL("../public-scraping-a.json.tmp", import.meta.url),
    out = new URL("../public-scraping-a.json", import.meta.url);
  await writeFile(tmp, JSON.stringify(result, null, 2) + "\n", { mode: 0o644 });
  await rename(tmp, out);
  console.log(
    "Assigned public scraping A: " +
      assignedPublicNames.length +
      "/7; " +
      assignedPublicNames.map((n) => n + ": " + result[n].status).join("; "),
  );
} finally {
  await session.detach().catch(() => {});
}

// connectOverCDP can keep Node's event loop alive after all owned tabs close.
process.exit(0);
