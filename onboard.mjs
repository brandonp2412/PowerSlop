import { resolveCredentials } from "./providers/credentials.mjs";
// Run locally and keep customer data out of arguments, logs, source and public CI.
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { readFile, stat } from "node:fs/promises";
import {
  onboardingAdapter,
  prepareOnboarding,
  submitOnboarding,
} from "./providers/onboarding.mjs";
import {
  loadPolicy,
  requireCapability,
} from "./providers/automation-policy.mjs";
import { onboardingJournal } from "./providers/onboarding-journal.mjs";

const mode = process.argv[2];

if (!["--prepare", "--submit"].includes(mode) || process.argv.length !== 3) {
  throw Error("Usage: node onboard.mjs --prepare|--submit");
}

const privateDir = new URL("./data/", import.meta.url);

const policy = await loadPolicy(new URL("automation.json", privateDir));

requireCapability(policy, "allowSwitch");

const config = new URL("onboarding.json", privateDir);

if ((await stat(config)).mode & 0o077) {
  throw Error("Private configuration must be mode 0600");
}

const {
  providerId,
  customer: rawCustomer,
  authorization,
} = JSON.parse(await readFile(config, "utf8"));

const customer = resolveCredentials(rawCustomer);

if (customer.creditCheckConsent === true) {
  requireCapability(policy, "allowCreditCheck");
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

const browser = await chromium.launch({ headless: mode === "--submit" });

try {
  const context = await browser.newContext();
  const page = await context.newPage();
  if (mode === "--prepare") {
    // Only the explicitly authorised mode can submit an application.
    // Besides reads, allow only the lookups the adapter names.
    const { lookups } = onboardingAdapter(providerId);
    await page.route("**/*", (route) => {
      const request = route.request();
      return request.method() === "GET" ||
        request.method() === "OPTIONS" ||
        lookups?.test(new URL(request.url()).pathname)
        ? route.continue()
        : route.abort();
    });
    await prepareOnboarding(page, providerId, customer);
    console.log(
      "Review the prepared application in the private browser window. Press Enter to close.",
    );
    process.stdin.resume();
    await new Promise((resolve) => process.stdin.once("data", resolve));
  } else {
    const result = await submitOnboarding(
      page,
      providerId,
      customer,
      authorization,
      onboardingJournal(new URL("onboarding-journal/", privateDir).pathname),
      policy,
    );
    console.log(result.state);
  }
} catch {
  console.error(
    "Onboarding failed. Check the private journal and reconcile any attempted submission.",
  );
  process.exitCode = 1;
} finally {
  await browser.close();
}
