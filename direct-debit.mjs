// Run after verified switch confirmation. No bank data is read for unsupported providers.
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import {
  loadPolicy,
  requireCapability,
} from "./providers/automation-policy.mjs";
import {
  readPrivateJSON,
  authorizeDelegatedDirectDebit,
  loadDelegatedBankDetails,
} from "./providers/direct-debit-delegation.mjs";
import {
  directDebitCapability,
  setupDirectDebit,
} from "./providers/direct-debit.mjs";
import {
  runManualRequest,
  manualRequest,
  checkSMTP,
} from "./providers/direct-debit-manual.mjs";
import { onboardingJournal } from "./providers/onboarding-journal.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));

async function main() {
  const policy = await loadPolicy(join(root, "data", "automation.json"));
  if (!policy.allowDirectDebit) {
    console.log("Direct debit automation disabled");
    return;
  }
  requireCapability(policy, "allowDirectDebit");
  const delegation = await readPrivateJSON(
    root,
    "data/direct-debit-delegation.json",
  );
  const args = process.argv.slice(2);
  if (args.includes("--manual")) {
    if (
      args.length !== 2 ||
      !["--dry-run", "--send", "--check-smtp"].includes(args[1]) ||
      args[0] !== "--manual"
    ) {
      throw Error(
        "Usage: node direct-debit.mjs --manual --dry-run|--check-smtp|--send",
      );
    }
    const config = await readPrivateJSON(root, "data/direct-debit-manual.json");
    if (args[1] === "--check-smtp") {
      await checkSMTP(manualRequest({ policy, delegation, config }));
      console.log(
        "The offline SMTP configuration check passed. No message was submitted.",
      );
      return;
    }
    const result = await runManualRequest({
      policy,
      delegation,
      config,
      loadBankDetails: () => loadDelegatedBankDetails(root, delegation),
      journal: onboardingJournal(join(root, "data", "direct-debit-journal")),
      send: args[1] === "--send",
    });
    console.log(result.state + "; recipient: " + result.recipient);
    return;
  }
  if (args.length) {
    throw Error("Unknown arguments");
  }
  const application = await readPrivateJSON(root, "data/onboarding.json");
  const id = application?.authorization?.applicationId;
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(id)) {
    throw Error("Invalid application ID");
  }
  const submission = await readPrivateJSON(
    root,
    "data/onboarding-journal/" + id + ".json",
  );
  const confirmation = await readPrivateJSON(
    root,
    "data/onboarding-journal/" + id + ".mail.json",
  );
  const adapter = directDebitCapability(application.providerId);
  const decision = authorizeDelegatedDirectDebit({
    policy,
    delegation,
    application,
    submission,
    confirmation,
    adapter,
  });
  if (decision.state !== "authorized") {
    console.log(decision.state);
    return;
  }

  try {
    const prior = await readPrivateJSON(
      root,
      "data/direct-debit-journal/" +
        decision.authorization.authorityId +
        ".json",
    );
    console.log("Existing direct debit attempt: " + prior.state);
    return;
  } catch (e) {
    if (e.code !== "ENOENT") {
      throw e;
    }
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

  const browser = await chromium.launch({ headless: true });

  try {
    const page = await (await browser.newContext()).newPage();
    const result = await setupDirectDebit({
      page,
      providerId: application.providerId,
      accountNumber: confirmation.accountNumber,
      authorization: decision.authorization,
      policy,
      loadBankDetails: () => loadDelegatedBankDetails(root, delegation),
      journal: onboardingJournal(join(root, "data", "direct-debit-journal")),
    });
    console.log(result.state);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  const allowed = new Set([
    "SMTP configuration preflight timed out",
    "SMTP executable unavailable",
    "SMTP configuration or credential command failed offline; no message submitted",
    "Application already attempted; reconcile rather than retry",
    "Email outcome uncertain; reconcile before retry",
  ]);
  console.error(
    allowed.has(error.message)
      ? error.message
      : "Direct debit setup stopped. Check the private configuration and journal.",
  );
  process.exitCode = 1;
});
