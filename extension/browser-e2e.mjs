import assert from "node:assert/strict";
import { chromium } from "patchright";
import { readFile, mkdtemp, rm, readdir } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const profile = await mkdtemp(
  path.join(os.tmpdir(), "wattsnipe-extension-test-"),
);

const ctx = await chromium.launchPersistentContext(profile, {
  channel: "chromium",
  headless: true,
  args: [
    "--disable-extensions-except=" + path.join(root, "extension/dist"),
    "--load-extension=" + path.join(root, "extension/dist"),
  ],
  viewport: { width: 1100, height: 1000 },
});

try {
  const worker =
    ctx.serviceWorkers()[0] ??
    (await ctx.waitForEvent("serviceworker", { timeout: 15000 }));
  const id = new URL(worker.url()).host;
  const icp = "0000000000XX001";
  const stamp = new Date().toLocaleDateString("en-CA", {
    timeZone: "Pacific/Auckland",
  });
  const date = new Date(stamp + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() - 2);
  const dateStr = date.toISOString().slice(0, 10);
  const offset = new Intl.DateTimeFormat("en-NZ", {
    timeZone: "Pacific/Auckland",
    timeZoneName: "longOffset",
  })
    .formatToParts(date)
    .find((p) => p.type === "timeZoneName")
    .value.slice(3);
  const start = Date.parse(dateStr + "T00:00:00" + offset);
  const nodes = Array.from({ length: 48 }, (_, i) => ({
    node: {
      value: "0.5",
      unit: "kWh",
      startAt: new Date(start + i * 1800000).toISOString(),
      endAt: new Date(start + (i + 1) * 1800000).toISOString(),
      metaData: { utilityFilters: { readingQuality: "ACTUAL" } },
    },
  }));
  let queryCount = 0;
  await ctx.route("https://app.powershop.nz/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<html><body>Test Powershop session<script>localStorage.setItem("firebase:authUser:test",JSON.stringify({stsTokenManager:{accessToken:"test-token",expirationTime:Date.now()+3600000}}))</script></body></html>',
    }),
  );
  await ctx.route("https://api.powershop.nz/v1/graphql/", async (route) => {
    const headers = {
      "access-control-allow-origin": "https://app.powershop.nz",
      "access-control-allow-headers": "authorization,content-type",
      "access-control-allow-methods": "POST,OPTIONS",
    };
    if (route.request().method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers });
    }
    const { query, variables } = route.request().postDataJSON();
    queryCount++;
    assert.equal(route.request().headers().authorization, "Bearer test-token");
    let data;
    if (query.includes("GetAccounts")) {
      data = {
        viewer: {
          accounts: [
            {
              number: "test",
              properties: [
                { id: "test", meterPoints: [{ marketIdentifier: icp }] },
              ],
            },
          ],
        },
      };
    } else if (query.includes("ReadingFrequencies")) {
      data = { __type: { enumValues: [{ name: "THIRTY_MIN_INTERVAL" }] } };
    } else if (query.includes("GetMeasurements")) {
      data = {
        account: {
          property: {
            measurements: {
              edges: variables.endOn === dateStr ? nodes : [],
              pageInfo: { hasNextPage: false },
            },
          },
        },
      };
    } else if (query.includes("GetAccountPropertyAgreements")) {
      data = {
        account: {
          property: {
            meterPoints: [
              {
                marketIdentifier: icp,
                networkHistory: {
                  edges: [{ node: { distributor: { code: "UNET" } } }],
                },
              },
            ],
          },
        },
      };
    } else {
      throw Error("unexpected operation");
    }
    await route.fulfill({ json: { data }, headers });
  });
  const assets = await readdir(path.join(root, "site/dist/assets"));
  await ctx.route(
    (url) =>
      url.origin === "https://brandonp2412.github.io" &&
      url.pathname.startsWith("/WattSnipe/"),
    async (route) => {
      let pathname =
        new URL(route.request().url()).pathname.slice("/WattSnipe/".length) ||
        "index.html";
      // Chromium may begin extension-created navigation before Patchright installs routing.
      // Serve the new bundle even if an older deployed HTML started loading.
      if (
        pathname.startsWith("assets/") &&
        !assets.includes(path.basename(pathname))
      ) {
        pathname =
          "assets/" +
          assets.find((name) => name.endsWith(path.extname(pathname)));
      }
      const type = pathname.endsWith(".js")
        ? "application/javascript"
        : pathname.endsWith(".css")
          ? "text/css"
          : pathname.endsWith(".json")
            ? "application/json"
            : pathname.endsWith(".svg")
              ? "image/svg+xml"
              : "text/html";
      await route.fulfill({
        body: await readFile(path.join(root, "site/dist", pathname)),
        contentType: type,
      });
    },
  );
  const shop = await ctx.newPage();
  await shop.goto("https://app.powershop.nz/dashboard");
  await shop.waitForTimeout(600);
  const connect = await ctx.newPage();
  await connect.goto("chrome-extension://" + id + "/connect.html");
  await connect.locator("#find").click();
  await connect.waitForFunction(
    () => document.querySelector("#properties").value.length === 15,
    {},
    { timeout: 10000 },
  );
  await connect.locator("#read").click();
  await connect.waitForFunction(
    () => !document.querySelector("#send").disabled,
    {},
    { timeout: 60000 },
  );
  if (process.env.WATTSNIPE_SCREENSHOTS) {
    await connect.screenshot({
      path: path.join(
        process.env.WATTSNIPE_SCREENSHOTS,
        "wattsnipe-extension-connect.png",
      ),
    });
  }
  const incoming = ctx.waitForEvent("page");
  await connect.locator("#send").click();
  const site = await incoming;
  await site.waitForURL("https://brandonp2412.github.io/WattSnipe/");
  await site.waitForFunction(
    () => document.querySelector("#property")?.value === "0000000000XX001",
    {},
    { timeout: 20000 },
  );
  assert.equal(await site.locator("#annual").inputValue(), "24.0000");
  assert.equal(await site.locator("#network").inputValue(), "UNET");
  await site.locator(".sample-opt input").check();
  await site.getByRole("button", { name: "Compare plans" }).click();
  await site
    .getByRole("heading", { name: "Estimated costs for observed days" })
    .waitFor();
  if (process.env.WATTSNIPE_SCREENSHOTS) {
    await site.locator(".form-section").screenshot({
      path: path.join(
        process.env.WATTSNIPE_SCREENSHOTS,
        "wattsnipe-extension-site.png",
      ),
    });
  }
  console.log(
    "PASS browser end-to-end: " +
      queryCount +
      " read-only mock queries, extension transfer, ICP/network, partial-day cost comparison",
  );
} finally {
  await ctx.close();
  await rm(profile, { recursive: true, force: true });
}
