import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { readFile, writeFile, rename } from "node:fs/promises";
import {
  sources,
  captureProvider,
  retainRecentConfirmedExclusions,
} from "../providers/remaining-nine.mjs";
import { captureSwitching } from "../providers/switching-audit.mjs";

const root = new URL("../data/", import.meta.url);

const registry = JSON.parse(
  await readFile(new URL("retailer-coverage.json", root), "utf8"),
);

const household = JSON.parse(
  await readFile(new URL("household.json", root), "utf8"),
);

let previous = null;

try {
  previous = JSON.parse(
    await readFile(new URL("remaining-nine-market.json", root), "utf8"),
  );
} catch {
  /* first refresh has no previous snapshot */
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

const result = {
  VerifiedOn: new Intl.DateTimeFormat("en-CA", {
    timeZone: "Pacific/Auckland",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date()),
  Region: "Auckland",
  ICP: household.ICP,
  Catalogues: [],
};

async function visit(name) {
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
            (await s.send("Target.getTargetInfo")).targetInfo.targetId ===
            target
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
      throw Error("Owned tab unavailable");
    }
    return await captureProvider(page, name, registry, household);
  } catch (e) {
    console.error(
      name +
        ": " +
        String(e.message).split("\n")[0].replaceAll(household.ICP, "[ICP]"),
    );
    return {
      Retailer: name,
      Source: sources[name],
      Status: "Refresh failed; pricing unavailable",
      Note: "The live source check failed, leaving price and eligibility unverified.",
    };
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

try {
  try {
    const evidence = await captureSwitching(
      browser,
      registry.period ?? registry.Period,
    );
    const file = new URL("switching-audit.json", root),
      tmp = new URL("switching-audit." + process.pid + ".tmp", root);
    await writeFile(
      tmp,
      JSON.stringify({ ...evidence, VerifiedOn: result.VerifiedOn }, null, 2) +
        "\n",
      { mode: 0o600 },
    );
    await rename(tmp, file);
    console.log(
      "EA switching audit: " +
        evidence.Traders.length +
        " traders with published rows",
    );
  } catch (e) {
    console.error(
      "Switching audit unavailable: " + String(e.message).split("\n")[0],
    );
    process.exitCode = 1;
  }

  const names = Object.keys(sources);

  for (let i = 0; i < names.length; i += 3) {
    result.Catalogues.push(
      ...(await Promise.all(names.slice(i, i + 3).map(visit))),
    );
  }

  const connection = result.Catalogues.find(
    (c) => c.Retailer === "Lodestone Energy",
  )?.Connection;
  const tensor = result.Catalogues.find((c) => c.Retailer === "Tensor NZ");
  if (
    connection?.ami === true &&
    tensor?.Status === "Smart meter; quote required"
  ) {
    tensor.Note +=
      " Configured ICP registry reports AMI-capable metering; daily remote reporting and acceptance are still unverified.";
  }
  const file = new URL("remaining-nine-market.json", root),
    tmp = new URL("remaining-nine-market.json." + process.pid + ".tmp", root);
  const merged = retainRecentConfirmedExclusions(result, previous);
  await writeFile(tmp, JSON.stringify(merged, null, 2) + "\n", { mode: 0o600 });
  await rename(tmp, file);

  for (const c of merged.Catalogues) {
    console.log(c.Retailer + ": " + c.Status);
  }

  if (merged.Catalogues.some((c) => c.Status.startsWith("Refresh failed"))) {
    process.exitCode = 1;
  }
} finally {
  await session.detach().catch(() => {});
}

process.exit(process.exitCode ?? 0);
