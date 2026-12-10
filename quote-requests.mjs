// Run by the daily report. Asks quote-by-request retailers for this
// household's exact price. Customer details stay in data/quote-customer.json.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { readFile, stat, writeFile } from "node:fs/promises";
import { resolveCredentials } from "./providers/credentials.mjs";
import { loadPolicy } from "./providers/automation-policy.mjs";
import { runQuoteRequests } from "./providers/quote-requests.mjs";

const args = process.argv.slice(2);

const dryRun = args.includes("--dry-run");

const onlyIndex = args.indexOf("--only");

const only = onlyIndex >= 0 ? args[onlyIndex + 1] : undefined;

const privateDir = new URL("./data/", import.meta.url);

const policy = await loadPolicy(new URL("automation.json", privateDir));

if (!policy.allowQuoteRequests) {
  console.log("Quote requests are disabled (allowQuoteRequests).");
  process.exit(0);
}

// The household's contact details live in an AliasVault note named
// PowerSlopCustomer whose notes field is JSON. When the vault is unlocked the
// note is read and cached in data/quote-customer.json (mode 0600), so an
// unattended host such as Nox keeps working between syncs.
const vaultItem = "PowerSlopCustomer";

const config = new URL("quote-customer.json", privateDir);

function readVault() {
  try {
    const notes = execFileSync("avc", ["get", "--field", "notes", vaultItem], {
      encoding: "utf8",
      timeout: 20000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return JSON.parse(notes);
  } catch {
    return undefined;
  }
}

let raw = readVault();

if (raw) {
  await writeFile(config, JSON.stringify(raw, null, 2), { mode: 0o600 });
} else {
  try {
    if ((await stat(config)).mode & 0o077) {
      throw Error("data/quote-customer.json must be mode 0600");
    }
    raw = JSON.parse(await readFile(config, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") {
      throw e;
    }
    console.error(
      "No customer details: unlock AliasVault with the " +
        vaultItem +
        " note, or provide data/quote-customer.json. No quote requests sent.",
    );
    process.exit(1);
  }
}

if (args.includes("--sync-only")) {
  console.log("Customer details cached.");
  process.exit(0);
}

const customer = resolveCredentials(raw);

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

// Hosts without Playwright's own browser (Nox) point this at the system Brave.
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.POWERSLOP_REFRESH_BRAVE || undefined,
  args: ["--class=hidden"],
});

let failed = false;

try {
  const context = await browser.newContext();
  const results = await runQuoteRequests({
    policy,
    customer,
    newPage: () => context.newPage(),
    statePath: new URL("quote-requests.json", privateDir).pathname,
    dryRun,
    only,
    log: (line) => console.error(line),
  });

  for (const r of results) {
    console.log(r.id + ": " + r.outcome);
    failed ||= r.outcome === "failed" || r.outcome === "unconfirmed";
  }
} finally {
  await browser.close();
}

process.exitCode = failed ? 1 : 0;
