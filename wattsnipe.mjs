import { resolveCredentials } from "./providers/credentials.mjs";
import {
  loadPolicy,
  requireCapability,
} from "./providers/automation-policy.mjs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdir, writeFile, readFile, open, chmod } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import assert from "node:assert/strict";

const root = new URL(".", import.meta.url);

const home = homedir();

const app = "https://app.powershop.nz";

const household = await readFile(new URL("data/household.json", root), "utf8")
  .then(JSON.parse)
  .catch((error) => {
    if (error.code === "ENOENT") {
      return {};
    }
    throw error;
  });

const property = process.env.WATTSNIPE_PROPERTY ?? household.Property;

const args = process.argv.slice(2);

const pay = args.includes("--pay");

const inspect = args.includes("--inspect");

const selfTest = args.includes("--self-test");

const capArg = args.find((x) => x.startsWith("--max-price="));

const cap = capArg ? cents(capArg.split("=")[1]) : 0;

const require = createRequire(import.meta.url);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const check = (condition, message) => {
  if (!condition) {
    throw new Error(message);
  }
};

function cents(value) {
  const match = /^\$?(\d+)\.(\d{2})$/.exec(String(value).trim());
  if (!match) {
    throw new Error("Invalid currency amount; use decimal dollars, e.g. 70.00");
  }
  const n = Number(match[1]) * 100 + Number(match[2]);
  if (!Number.isSafeInteger(n)) {
    throw new Error("Invalid amount");
  }
  return n;
}

const money = (n) => (n / 100).toFixed(2);

function monthKey(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Pacific/Auckland",
    year: "numeric",
    month: "2-digit",
  }).format(date);
}

function expirationKey(text) {
  const m = /Available until:\s*(\d{1,2}) ([A-Za-z]{3}) (\d{4})/.exec(text);
  check(m, "Missing pack expiry");
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const index = months.indexOf(m[2]);
  check(index >= 0, "Invalid expiry month");
  const day = Number(m[1]),
    year = Number(m[3]);
  check(
    day === new Date(Date.UTC(year, index + 1, 0)).getUTCDate(),
    "Expiry is not month-end",
  );
  return m[3] + "-" + String(index + 1).padStart(2, "0");
}

function packPrice(label) {
  const m =
    /^View details for Staying Power\. Available\. Value: \$([\d.]+)\. (\d+)% off\. Save: \$([\d.]+)\. Price: \$([\d.]+)$/.exec(
      label,
    );
  check(m, "Staying Power is not available or the offer format changed");
  const value = cents(m[1]),
    discount = Number(m[2]),
    saved = cents(m[3]),
    price = cents(m[4]);
  check(
    discount >= 20 &&
      discount <= 25 &&
      value - price === saved &&
      Math.abs(saved - (value * discount) / 100) <= 1,
    "Unexpected discount or price breakdown",
  );
  return { value, discount, saved, price };
}

function command(file, argv) {
  try {
    return execFileSync(file, argv, {
      encoding: "utf8",
      timeout: 45000,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    throw new Error(file + " failed; check local configuration");
  }
}

function vaultEmail() {
  const configured = process.env.WATTSNIPE_POWERSHOP_EMAIL;
  if (configured) {
    return configured;
  }
  if (household.PowershopEmailRef) {
    return resolveCredentials({ secretRef: household.PowershopEmailRef });
  }
  const matches = command("rbw", ["list", "--fields", "name,user"])
    .split("\n")
    .map((x) => x.split("\t"))
    .filter(([name, user]) => name === "secure.powershop.co.nz" && user);
  check(matches.length === 1, "Expected exactly one Powershop vault entry");
  return matches[0][1];
}

function plainBodies(obj, output = []) {
  if (Array.isArray(obj)) {
    for (const child of obj) {
      plainBodies(child, output);
    }
  } else if (obj && typeof obj === "object") {
    if (
      obj["content-type"] === "text/plain" &&
      typeof obj.content === "string"
    ) {
      output.push(obj.content);
    }
    for (const child of Object.values(obj)) {
      if (typeof child === "object") {
        plainBodies(child, output);
      }
    }
  }
  return output;
}

function extractLink(text) {
  const urls =
    text.match(/https:\/\/t\.team\.powershop\.co\.nz\/ls\/click\?[^\s<>]+/g) ??
    [];
  return [...new Set(urls)].length === 1 ? urls[0] : null;
}

async function freshLoginLink(email, since) {
  const config = "--config=" + join(home, ".config/notmuch-config");
  const query =
    'from:hello@team.powershop.co.nz and to:"' +
    email +
    '" and subject:"Your secure Powershop login" and date:@' +
    since +
    "..";

  for (let i = 0; i < 12; i++) {
    command("mbsync", ["-c", join(home, ".config/mbsync/config"), email]);
    command("notmuch", [config, "new", "--quiet"]);
    const ids = command("notmuch", [
      config,
      "search",
      "--output=messages",
      "--limit=2",
      query,
    ])
      .trim()
      .split("\n")
      .filter(Boolean);
    check(
      ids.length <= 1,
      "Found multiple new login emails and could not identify the correct token.",
    );
    if (ids.length === 1) {
      const data = JSON.parse(
        command("notmuch", [
          config,
          "show",
          "--format=json",
          "--body=true",
          ids[0],
        ]),
      );
      const link = extractLink(plainBodies(data).join("\n"));
      if (link) {
        return link;
      }
      throw new Error(
        "The new Powershop email did not contain exactly one matching sign-in link",
      );
    }
    await sleep(5000);
  }

  throw new Error("Fresh login email did not arrive");
}

async function one(locator, description) {
  await locator.first().waitFor({ state: "visible", timeout: 20000 });
  check((await locator.count()) === 1, "Expected one " + description);
  return locator;
}

async function viewClick(locator) {
  if (inspect) {
    check(
      (await locator.isVisible()) && (await locator.isEnabled()),
      "Navigation control is not available",
    );
    await locator.evaluate((el) => el.click());
  } else {
    await locator.click();
  }
}

async function authenticate(page) {
  await page.goto(app + "/dashboard", { waitUntil: "domcontentloaded" });
  await page
    .getByRole("button", { name: "Shop", exact: true })
    .or(page.getByRole("textbox", { name: "Email address" }))
    .first()
    .waitFor({ timeout: 30000 });
  if (await page.getByRole("textbox", { name: "Email address" }).isVisible()) {
    const email = vaultEmail();
    const since = Math.floor(Date.now() / 1000);
    await page.getByRole("textbox", { name: "Email address" }).fill(email);
    await viewClick(
      page.getByRole("button", { name: "Continue", exact: true }),
    );
    await page
      .getByRole("textbox", { name: "Enter login code" })
      .waitFor({ timeout: 20000 });
    const link = await freshLoginLink(email, since);
    // Do not output link, email contents, browser tracing or raw exceptions.
    try {
      await page.goto(link, { waitUntil: "domcontentloaded" });
    } catch {
      throw new Error(
        "Magic-link navigation failed; request a fresh login manually",
      );
    }
    await page.waitForURL(
      (url) => url.origin === app && url.pathname === "/dashboard",
      { timeout: 60000 },
    );
  }
  await page
    .getByRole("heading", { name: "Must-have Packs", exact: true })
    .waitFor({ timeout: 30000 });
}

async function verifyProperty(page) {
  await one(page.getByText(property, { exact: true }), "configured property");
}

async function checkoutSummary(page) {
  await page
    .getByRole("heading", { name: "Checkout", exact: true })
    .waitFor({ timeout: 20000 });
  await verifyProperty(page);
  const lines = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { level: 3 }) });
  const line = await one(lines, "checkout line item");
  await one(
    line.getByRole("heading", { name: "Staying Power", exact: true }),
    "Staying Power line",
  );
  await one(line.getByText("1", { exact: true }), "quantity one");
  await one(line.getByText("MAX", { exact: true }), "maximum quantity");
  const lineText = await line.innerText();
  const cost = /Cost:\s*\$([\d.]+)/i.exec(lineText);
  const value = /Value:\s*\$([\d.]+)/i.exec(lineText);
  check(cost && value, "Missing checkout cost or value");
  const price = cents(cost[1]);
  const total = page.getByRole("region", { name: "Checkout total summary" });
  const totalText = await total.innerText();
  const amount = /Total to pay:\s*\$([\d.]+)/i.exec(totalText);
  check(
    amount && cents(amount[1]) === price,
    "Checkout total does not equal pack cost",
  );
  const saved = cents(value[1]) - price;
  check(
    saved > 0 &&
      Math.round((saved / cents(value[1])) * 100) >= 20 &&
      Math.round((saved / cents(value[1])) * 100) <= 25,
    "Unexpected checkout discount",
  );
  const payment = await one(
    page.getByRole("radio", { name: /^Pay Now Direct Debit/ }),
    "Pay Now direct debit option",
  );
  check(
    (await payment.getAttribute("aria-checked")) === "true" ||
      (await payment.isChecked()),
    "Pay Now direct debit must already be selected",
  );
  const button = await one(
    page.getByRole("button", {
      name: "Pay $" + money(price) + " Now",
      exact: true,
    }),
    "final Pay Now button",
  );
  check(await button.isEnabled(), "Pay Now is disabled");
  return { price, value: cents(value[1]), button };
}

async function main() {
  if (!inspect && !selfTest) {
    requireCapability(
      await loadPolicy(new URL("data/automation.json", root)),
      "allowPurchases",
    );
  }
  check(!(pay && inspect), "Cannot combine --pay and --inspect");
  check(inspect || cap > 0, "Provide --max-price=NN.NN");
  check(
    args.every(
      (x) =>
        ["--pay", "--inspect", "--self-test"].includes(x) ||
        x.startsWith("--max-price="),
    ),
    "Unknown argument",
  );
  const installed = join(
    home,
    ".config/npm-global/lib/node_modules/patchright-mcp/node_modules/patchright",
  );
  let chromium;

  try {
    ({ chromium } = require("patchright"));
  } catch {
    ({ chromium } = require(installed));
  }

  const browser = await chromium.connectOverCDP(
    process.env.WATTSNIPE_CDP ?? "http://127.0.0.1:9223",
  );
  const context = browser.contexts()[0];
  check(context, "No Brave browser context");
  // Open an owned tab in the background, preserving the user's active tab.
  const cdp = await browser.newBrowserCDPSession();
  const target = await cdp.send("Target.createTarget", {
    url: "about:blank",
    background: true,
  });
  let page;

  for (let i = 0; i < 40 && !page; i++) {
    for (const candidate of context.pages()) {
      const session = await context.newCDPSession(candidate);
      try {
        const info = await session.send("Target.getTargetInfo");
        if (info.targetInfo.targetId === target.targetId) {
          page = candidate;
        }
      } finally {
        await session.detach();
      }
      if (page) {
        break;
      }
    }
    if (!page) {
      await sleep(250);
    }
  }

  check(page, "Could not resolve owned background tab");
  if (!inspect) {
    await page.bringToFront();
  }
  const month = monthKey();
  const dir = new URL("runs/" + month + "/", root);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const journal = new URL("payment-attempt.json", dir);
  if (!inspect) {
    try {
      await readFile(journal);
      throw new Error(
        "Payment attempt already recorded this month; reconcile receipt manually before any retry",
      );
    } catch (e) {
      if (e.code !== "ENOENT") {
        throw e;
      }
    }
  }
  await authenticate(page);
  await verifyProperty(page);
  const card = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: "Staying Power", exact: true }),
  });
  const detail = await one(
    card.getByRole("button", {
      name: /^View details for Staying Power\. Available\./,
    }),
    "available Staying Power pack",
  );
  const offer = packPrice(
    (await detail.getAttribute("aria-label")) ??
      (await detail.getAttribute("title")) ??
      "",
  );
  await viewClick(detail);
  const dialog = page.getByRole("dialog", { name: "Staying Power" });
  await dialog.waitFor({ timeout: 10000 });
  const details = await dialog.innerText();
  check(/Purchase limit:\s*1\b/.test(details), "Unexpected purchase limit");
  check(
    expirationKey(details) === month,
    "Pack expiry does not match current Auckland month",
  );
  await viewClick(
    dialog.getByRole("button", { name: "Close Powerpack details" }),
  );
  console.log(
    "Staying Power " +
      month +
      ": $" +
      money(offer.price) +
      " for $" +
      money(offer.value) +
      " (" +
      offer.discount +
      "% off)",
  );
  if (!inspect) {
    check(offer.price <= cap, "Offer exceeds maximum price");
  }
  const empty = page.getByRole("button", {
    name: "Shopping cart, 0 items",
    exact: true,
  });
  const full = page.getByRole("button", {
    name: "Shopping cart, 1 item",
    exact: true,
  });
  await empty.or(full).waitFor({ timeout: 10000 });
  if (await empty.isVisible()) {
    if (inspect) {
      console.log("Empty cart; inspection did not add anything.");
      return;
    }
    await (
      await one(
        card.getByRole("button", { name: "Add to cart", exact: true }),
        "Staying Power add button",
      )
    ).click();
    await full.waitFor({ timeout: 15000 });
  }
  await viewClick(full);
  const summary = await checkoutSummary(page);
  check(
    summary.price === offer.price && summary.value === offer.value,
    "Checkout differs from advertised offer",
  );
  if (!inspect) {
    check(summary.price <= cap, "Checkout exceeds maximum price");
  }
  const shot = new URL("checkout-" + Date.now() + ".png", dir);
  await page.screenshot({ path: decodeURIComponent(shot.pathname) });
  await chmod(shot, 0o600);
  console.log(
    "Verified checkout: one Staying Power, $" +
      money(summary.price) +
      ", Pay Now direct debit. Screenshot: " +
      decodeURIComponent(shot.pathname),
  );
  if (!pay) {
    console.log("Preview only: no payment submitted.");
    return;
  }
  check(stdin.isTTY, "Payment requires interactive terminal");
  const rl = createInterface({ input: stdin, output: stdout });
  const phrase = "PAY " + money(summary.price);
  let response;

  try {
    response = await rl.question(
      "Type " + phrase + " to submit this purchase: ",
    );
  } finally {
    rl.close();
  }

  check(response === phrase, "Payment cancelled");
  check(monthKey() === month, "Month changed during confirmation");
  const recheck = await checkoutSummary(page);
  check(
    recheck.price === summary.price && recheck.value === summary.value,
    "Checkout changed during confirmation",
  );
  const record = {
    month,
    pack: "Staying Power",
    price: money(summary.price),
    status: "pending/unknown",
    startedAt: new Date().toISOString(),
  };
  // Exclusive create prevents concurrent duplicate submissions.
  const handle = await open(journal, "wx", 0o600);

  try {
    await handle.writeFile(JSON.stringify(record, null, 2) + "\n");
    await handle.sync();
  } finally {
    await handle.close();
  }

  try {
    // The Pay Now button label includes the verified checkout total.
    await recheck.button.click({ timeout: 15000 });
    record.status = "submitted; confirmation not verified";
    await writeFile(journal, JSON.stringify(record, null, 2) + "\n", {
      mode: 0o600,
    });
    console.log(
      "Payment button clicked once. Verify the result in Brave and the invoice email. Do not rerun if uncertain.",
    );
  } catch {
    console.error(
      "Payment outcome unknown. Do not retry; check Activity and invoice email.",
    );
    process.exitCode = 1;
  }

  await sleep(3000);
  const resultShot = new URL("after-payment-" + Date.now() + ".png", dir);

  try {
    await page.screenshot({ path: decodeURIComponent(resultShot.pathname) });
    await chmod(resultShot, 0o600);
  } catch {}
}

if (selfTest) {
  assert.equal(cents("66.70"), 6670);
  assert.equal(monthKey(new Date("2026-11-30T12:00:00Z")), "2026-12");
  assert.equal(
    expirationKey("Purchase limit: 1\nAvailable until: 31 Dec 2026"),
    "2026-12",
  );
  assert.deepEqual(
    packPrice(
      "View details for Staying Power. Available. Value: $83.37. 20% off. Save: $16.67. Price: $66.70",
    ),
    { value: 8337, discount: 20, saved: 1667, price: 6670 },
  );
  assert.throws(() => packPrice("View details for Staying Power. Purchased."));
  assert.equal(
    extractLink(
      "Go to https://t.team.powershop.co.nz/ls/click?upn=test to login.",
    ),
    "https://t.team.powershop.co.nz/ls/click?upn=test",
  );
  assert.equal(extractLink("https://example.com/"), null);
  console.log("Self-tests passed");
} else {
  try {
    await main();
  } catch (e) {
    // Browser errors may contain auth tokens or private account values.
    const msg = String(e.message ?? "Unknown failure").split("\n")[0];
    console.error(
      /https?:\/\/|oobCode|token/i.test(msg)
        ? "Browser/authentication error; inspect Brave without sharing secret URLs."
        : msg,
    );
    process.exitCode = 1;
  }
}

process.exit(process.exitCode ?? 0);
