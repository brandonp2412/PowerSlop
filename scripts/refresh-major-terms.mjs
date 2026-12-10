import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { writeFile, rename } from "node:fs/promises";
import { sources, parseTerms } from "../providers/major-terms.mjs";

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

let page, target;

try {
  target = (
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
          (await s.send("Target.getTargetInfo")).targetInfo.targetId === target
        ) {
          page = p;
        }
      } catch {
      } finally {
        await s?.detach().catch(() => {});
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
    throw Error("Owned browser tab unavailable");
  }
  const offers = [],
    failures = [];

  for (const [name, url] of Object.entries(sources)) {
    try {
      const response = await page.goto(url, {
        waitUntil: "domcontentloaded",
        timeout: 10000,
      });
      if (
        !response?.ok() ||
        new URL(page.url()).origin !== new URL(url).origin
      ) {
        throw Error("Unexpected public page response");
      }
      let offer, lastError;
      for (let i = 0; i < 5 && !offer; i++) {
        try {
          offer = parseTerms(
            name,
            await page.evaluate(() => document.body.innerText),
          );
        } catch (e) {
          lastError = e;
          await page.waitForTimeout(500);
        }
      }
      if (!offer) {
        throw lastError;
      }
      offers.push(offer);
    } catch (e) {
      failures.push({
        name,
        source: url,
        error: String(e.message).split("\n")[0].slice(0, 180),
      });
    }
  }

  const verifiedOn = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Pacific/Auckland",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const file = new URL("../data/major-offer-terms.json", import.meta.url);
  const tmp = new URL("../data/major-offer-terms.json.tmp", import.meta.url);
  await writeFile(
    tmp,
    JSON.stringify({ verifiedOn, offers, failures }, null, 2) + "\n",
    { mode: 0o600 },
  );
  await rename(tmp, file);
  console.log(
    "Independent public offer terms: " +
      offers.length +
      "/" +
      Object.keys(sources).length +
      "; " +
      failures.length +
      " failed",
  );

  for (const f of failures) {
    console.log(f.name + ": " + f.error);
  }

  if (failures.length) {
    process.exitCode = 1;
  }
} finally {
  if (page) {
    await page.close().catch(() => {});
  } else if (target) {
    await session
      .send("Target.closeTarget", { targetId: target })
      .catch(() => {});
  }
  await session.detach().catch(() => {});
}

process.exit(process.exitCode ?? 0);
