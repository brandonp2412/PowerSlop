import { createHash } from "node:crypto";
import {
  historyURL,
  historyStart,
  parseHistory,
} from "./providers/wholesale-history.mjs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import {
  urls,
  emi,
  capture,
  parseICP,
  finalLinks,
  parseFinalCSV,
  tradingPeriods,
  parseVector,
  parseAoteaPolicy,
  parseAoteaDistribution,
  parseHubBilling,
} from "./providers/wholesale-six.mjs";

const root = new URL("./data/", import.meta.url),
  h = JSON.parse(await readFile(new URL("household.json", root), "utf8"));

h.ICP = process.env.POWERSLOP_ICP ?? h.ICP;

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
  ),
  context = browser.contexts()[0],
  session = await browser.newBrowserCDPSession();

const result = {
  VerifiedOn: new Intl.DateTimeFormat("en-CA", {
    timeZone: "Pacific/Auckland",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date()),
  Region: "Auckland",
  Catalogues: [],
};

async function atomic(name, obj) {
  const file = new URL(name, root),
    tmp = new URL(name + "." + process.pid + ".tmp", root);
  await writeFile(tmp, JSON.stringify(obj, null, 2) + "\n", { mode: 0o600 });
  await rename(tmp, file);
}

async function owned(fn) {
  let page, id;

  try {
    id = (
      await session.send("Target.createTarget", {
        url: "about:blank",
        background: true,
      })
    ).targetId;
    for (let i = 0; i < 40 && !page; i++) {
      for (const p of context.pages()) {
        let s;
        try {
          s = await context.newCDPSession(p);
          if (
            (await s.send("Target.getTargetInfo")).targetInfo.targetId === id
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
        await new Promise((r) => setTimeout(r, 150));
      }
    }
    if (!page) {
      throw Error("Owned tab unavailable");
    }
    return await fn(page);
  } finally {
    if (page) {
      await page.close().catch(() => {});
    } else if (id) {
      await session
        .send("Target.closeTarget", { targetId: id })
        .catch(() => {});
    }
  }
}

async function visit(name) {
  try {
    return await owned(async (page) => {
      await page.goto(urls[name], {
        waitUntil: "domcontentloaded",
        timeout: 22000,
      });
      if (name === "Ecosmart") {
        const link = await page.evaluate(
          () =>
            [...document.links].find(
              (a) =>
                /Rates effective/i.test(a.innerText) &&
                /Current/i.test(a.parentElement?.innerText ?? ""),
            )?.href,
        );
        if (!link || new URL(link).origin !== new URL(urls[name]).origin) {
          throw Error("Current rate link missing");
        }
        await page.goto(link, {
          waitUntil: "domcontentloaded",
          timeout: 22000,
        });
      }
      let err;
      for (let i = 0; i < 5; i++) {
        try {
          const d = await page.evaluate(() => ({
            text: document.body.innerText,
            rows: [...document.querySelectorAll("table tr")].map((r) =>
              [...r.cells].map((c) => c.innerText.trim()),
            ),
            cards: [...document.querySelectorAll("#plans article")].map(
              (x) => x.innerText,
            ),
            url: location.href,
            schedules: [...document.links]
              .filter(
                (a) =>
                  a.innerText.trim() === "Download" && a.href.endsWith(".pdf"),
              )
              .map((a) => a.href),
          }));
          const captured = capture(name, d.text, d);
          if (name === "PowerHub") {
            const url = "https://www.powerhubgroup.com/billexplainer";
            try {
              await page.goto(url, {
                waitUntil: "domcontentloaded",
                timeout: 18000,
              });
              await page.waitForFunction(
                () =>
                  document.body.innerText.includes("wholesale purchase only"),
                {},
                { timeout: 10000 },
              );
              captured.BillingSource = parseHubBilling(
                await page.evaluate(() => document.body.innerText),
              );
              captured.Note =
                "Published GST-inclusive fees. Bill explainer confirms loss-adjusted wholesale, exact distributor pass-through and separate Vector transmission. Meter-specific charge and Vector transmission amount still unavailable; refundable prudential separate. Membership upfront; optional hardware excluded.";
            } catch {
              captured.Note +=
                " The bill explainer could not be refreshed, so loss treatment remains unverified.";
            }
          }
          if (name === "Aotea Energy") {
            const link = await page.evaluate(
              () =>
                [...document.links].find(
                  (a) => a.innerText.trim() === "OUR PRICING POLICY",
                )?.href,
            );
            if (
              !link ||
              new URL(link).hostname !== "offload-assets.framercoder.com"
            ) {
              throw Error("Pricing policy link missing");
            }
            const response = await context.request.get(link, {
              timeout: 20000,
            });
            if (!response.ok()) {
              throw Error("Pricing policy HTTP " + response.status());
            }
            const pdf = spawnSync(
              "uv",
              [
                "run",
                "--offline",
                "--no-project",
                "--with",
                "pypdf",
                "python",
                "-c",
                'import sys,io; from pypdf import PdfReader; print(" ".join(p.extract_text() for p in PdfReader(io.BytesIO(sys.stdin.buffer.read())).pages))',
              ],
              {
                input: await response.body(),
                encoding: "utf8",
                timeout: 20000,
                maxBuffer: 4000000,
              },
            );
            if (pdf.status !== 0) {
              throw Error("Pricing policy extraction failed");
            }
            captured.Fees.push(...parseAoteaPolicy(pdf.stdout));
            captured.Note +=
              " Linked 2025 pricing policy specifies metering and levy; current effective date and GST basis unverified. Transmission separately passed through.";
          }
          return captured;
        } catch (e) {
          err = e;
          await page.waitForTimeout(750);
        }
      }
      throw err;
    });
  } catch (e) {
    console.error(name + ": " + String(e.message).split("\n")[0]);
    return {
      Retailer: name,
      Source: urls[name],
      Status: "Refresh failed",
      Note: "No new price or eligibility inferred.",
      Fees: [],
    };
  }
}

try {
  for (let i = 0; i < Object.keys(urls).length; i += 3) {
    result.Catalogues.push(
      ...(await Promise.all(
        Object.keys(urls)
          .slice(i, i + 3)
          .map(visit),
      )),
    );
  }

  try {
    // The provider's form JavaScript uses this read-only public AJAX action for connection details only. It cannot request a quote or enrol a customer.
    const r = await context.request.post(
      "https://poweredge.nz/wp-admin/admin-ajax.php",
      {
        form: { action: "eri_get_icp_details_ajax", icp_number: h.ICP },
        headers: { Referer: urls["Power Edge"] },
        timeout: 15000,
      },
    );
    if (!r.ok()) {
      throw Error("ICP lookup HTTP " + r.status());
    }
    result.Connection = parseICP(await r.json(), h.ICP);
    result.ICPHash = createHash("sha256").update(h.ICP).digest("hex");
    const links = await owned(async (page) => {
      await page.goto(emi, { waitUntil: "domcontentloaded", timeout: 22000 });
      return await page.evaluate(() => [...document.links].map((a) => a.href));
    });
    const latest = finalLinks(links)[0];
    if (!latest) {
      throw Error("No final price file");
    }
    const rawDate = latest
      .match(/\/(\d{4})(\d{2})(\d{2})_FinalEnergyPrices\.csv$/)
      .slice(1)
      .join("-");
    const priceResponse = await context.request.get(latest, { timeout: 20000 });
    if (!priceResponse.ok()) {
      throw Error("Final file HTTP " + priceResponse.status());
    }
    const prices = parseFinalCSV(
      await priceResponse.text(),
      result.Connection.POC,
      rawDate,
      tradingPeriods(rawDate),
    );
    result.FinalPrice = {
      Date: rawDate,
      Source: latest,
      Periods: prices.length,
    };
    await mkdir(new URL("wholesale-final/", root), { recursive: true });
    await atomic(
      "wholesale-final/" + result.Connection.POC + "-" + rawDate + ".json",
      {
        Date: rawDate,
        POC: result.Connection.POC,
        Source: latest,
        Prices: prices,
      },
    );
    const start = historyStart(rawDate),
      historySource = historyURL(result.Connection.POC, start, rawDate);
    const hr = await context.request.get(historySource, { timeout: 35000 });
    if (!hr.ok()) {
      throw Error("Node history HTTP " + hr.status());
    }
    const history = parseHistory(
      await hr.text(),
      result.Connection.POC,
      start,
      rawDate,
    );
    const periods = history.reduce((n, d) => n + d.Prices.length, 0);
    await atomic("wholesale-final/history-" + result.Connection.POC + ".json", {
      POC: result.Connection.POC,
      Start: start,
      End: rawDate,
      Source: historySource,
      Days: history,
    });
    result.History = {
      Start: start,
      End: rawDate,
      Periods: periods,
      Source: historySource,
    };
  } catch (e) {
    console.error("Wholesale inputs: " + String(e.message).split("\n")[0]);
    result.InputError = "Connection or final-price refresh incomplete";
  }

  if (result.Connection) {
    try {
      const source = await owned(async (page) => {
        await page.goto(
          "https://www.vector.co.nz/our-services/electricity/electricity-pricing",
          { waitUntil: "domcontentloaded", timeout: 22000 },
        );
        return await page.evaluate(
          () =>
            [...document.links].find((a) =>
              /electricitypricescheduleseffectivefrom1april\d{4}\.pdf/i.test(
                a.href,
              ),
            )?.href,
        );
      });
      if (!source || new URL(source).hostname !== "media.vector.co.nz") {
        throw Error("Current distributor PDF not found");
      }
      const response = await context.request.get(source, { timeout: 20000 });
      if (!response.ok()) {
        throw Error("Distributor HTTP " + response.status());
      }
      const pdf = spawnSync(
        "uv",
        [
          "run",
          "--offline",
          "--no-project",
          "--with",
          "pypdf",
          "python",
          "-c",
          "import sys,io,json; from pypdf import PdfReader; print(json.dumps([p.extract_text() for p in PdfReader(io.BytesIO(sys.stdin.buffer.read())).pages]))",
        ],
        {
          input: await response.body(),
          encoding: "utf8",
          timeout: 20000,
          maxBuffer: 4000000,
        },
      );
      if (pdf.status !== 0) {
        throw Error("PDF extraction failed");
      }
      result.Distribution = {
        ...parseVector(
          JSON.parse(pdf.stdout),
          result.Connection.PriceCategory,
          result.Connection.Network,
          result.VerifiedOn,
        ),
        Source: source,
      };
    } catch (e) {
      console.error("Distribution: " + String(e.message).split("\n")[0]);
      result.InputError = "Distributor or wholesale inputs incomplete";
    }
  }
  const aotea = result.Catalogues.find((x) => x.Retailer === "Aotea Energy");
  if (result.Distribution && aotea?.Schedules?.length) {
    try {
      const evidence = [];
      for (const link of new Set(aotea.Schedules)) {
        const source = new URL(link);
        if (
          source.protocol !== "https:" ||
          source.hostname !== "framerusercontent.com"
        ) {
          continue;
        }
        const response = await context.request.get(link, { timeout: 8000 });
        if (!response.ok()) {
          continue;
        }
        const pdf = spawnSync(
          "uv",
          [
            "run",
            "--offline",
            "--no-project",
            "--with",
            "pypdf",
            "python",
            "-c",
            "import sys,io; from pypdf import PdfReader; print(chr(10).join(p.extract_text() for p in PdfReader(io.BytesIO(sys.stdin.buffer.read())).pages))",
          ],
          {
            input: await response.body(),
            encoding: "utf8",
            timeout: 8000,
            maxBuffer: 4000000,
          },
        );
        if (pdf.status !== 0) {
          continue;
        }
        const row = parseAoteaDistribution(pdf.stdout, result.Distribution);
        if (row) {
          evidence.push({ link, agrees: row.agrees });
        }
      }
      if (evidence.length === 1) {
        const { link, agrees } = evidence[0];
        aotea.Note += agrees
          ? " [Aotea’s network schedule](" +
            link +
            ") matches Vector’s published distribution row for this ICP."
          : " [Aotea’s network schedule](" +
            link +
            ") differs from Vector’s published distribution row for this ICP.";
      }
    } catch (e) {
      console.error(
        "Aotea network schedule: " + String(e.message).split("\n")[0],
      );
    }
  }
  await atomic("wholesale-six-market.json", result);
  console.log(
    "Six retailer evidence: " +
      result.Catalogues.filter((x) => x.Status !== "Refresh failed").length +
      "/6; ICP metadata " +
      (result.Connection ? "verified" : "unverified") +
      "; final price periods " +
      (result.FinalPrice?.Periods ?? 0),
  );
  if (
    result.InputError ||
    result.Catalogues.some((x) => x.Status === "Refresh failed")
  ) {
    process.exitCode = 1;
  }
} finally {
  await session.detach().catch(() => {});
}

process.exit(process.exitCode ?? 0);
