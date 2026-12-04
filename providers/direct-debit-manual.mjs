// Explicit one-account manual request; never called by unattended onboarding.
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { credentialRoot, powerslopBinary } from "./credentials.mjs";
import { requireCapability } from "./automation-policy.mjs";
import { validateDelegation } from "./direct-debit-delegation.mjs";

const contacts = Object.freeze({
  "local-energy": Object.freeze({
    name: "Local Energy",
    email: "hello@local.energy",
  }),
});

const emailPattern =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

function plain(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 200 &&
    // biome-ignore lint/suspicious/noControlCharactersInRegex: Reject control characters in request fields.
    !/[\x00-\x1f\x7f]/.test(value)
  );
}

export function manualRequest({
  policy,
  delegation,
  config,
  now = new Date(),
}) {
  requireCapability(policy, "allowDirectDebit");
  const d = validateDelegation(delegation, now);
  if (!d.allowEmail) {
    throw Error("Email disclosure not authorized");
  }
  if (
    !config ||
    typeof config !== "object" ||
    Object.keys(config).some(
      (k) =>
        ![
          "providerId",
          "customerAccount",
          "from",
          "smtpAccount",
          "signoff",
        ].includes(k),
    )
  ) {
    throw Error("Invalid manual account configuration");
  }
  const contact = Object.hasOwn(contacts, config.providerId)
    ? contacts[config.providerId]
    : null;
  if (
    !contact ||
    !plain(config.customerAccount) ||
    !/^[A-Za-z0-9-]+$/.test(config.customerAccount) ||
    !emailPattern.test(config.from ?? "") ||
    !plain(config.smtpAccount) ||
    !plain(config.signoff)
  ) {
    throw Error("Invalid manual account configuration");
  }
  if (
    d.allowedProviders.length &&
    !d.allowedProviders.includes(config.providerId)
  ) {
    throw Error("Provider outside direct debit delegation");
  }
  const authorityId =
    "dd-" +
    createHash("sha256")
      .update(JSON.stringify([config.providerId, config.customerAccount]))
      .digest("hex");
  return { contact, authorityId, config };
}

export function composeManualEmail(request, details) {
  const { contact, config } = request;
  if (
    !plain(details?.accountHolder) ||
    typeof details.accountNumber !== "string" ||
    !/^\d{2}-\d{4}-\d{7}-\d{2,3}$/.test(details.accountNumber)
  ) {
    throw Error("Invalid nominated bank details");
  }
  const subject = "Direct debit authority - " + config.customerAccount;
  const body = [
    "Hi " + contact.name + " team,",
    "",
    "I authorise " +
      contact.name +
      " to directly debit the nominated bank account below for the full amount of my monthly electricity invoices on their notified due dates.",
    "",
    "Customer account: " + config.customerAccount,
    "Bank account holder: " + details.accountHolder,
    "Bank account number: " + details.accountNumber,
    "",
    "I confirm that I am authorised to establish direct debits from this account. Please confirm once the direct debit is active, or let me know if you require a separate authority form.",
    "",
    "Thanks,",
    config.signoff,
    "",
  ].join("\r\n");
  return [
    "From: " + config.from,
    "To: " + contact.email,
    "Subject: " + subject,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    "" + body,
  ].join("\r\n");
}

// Offline configuration validation. Never print msmtp output (it can contain secrets).
export async function checkSMTP(request) {
  await new Promise((resolve, reject) => {
    const child = spawn(
      powerslopBinary,
      [
        "credentials",
        "check-smtp",
        "--root",
        credentialRoot,
        "--account",
        request.config.smtpAccount,
      ],
      { stdio: ["pipe", "ignore", "ignore"] },
    );
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(Error("SMTP configuration preflight timed out"));
    }, 45000);
    child.once("error", () => {
      clearTimeout(timer);
      reject(Error("SMTP executable unavailable"));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
      } else {
        reject(
          Error(
            "SMTP configuration or credential command failed offline; no message submitted",
          ),
        );
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(
      "From: nobody@example.invalid\r\nTo: nobody@example.invalid\r\nSubject: Configuration check\r\n\r\nTest\r\n",
    );
  });
}

export async function deliverEmail(request, message) {
  await new Promise((resolve, reject) => {
    const child = spawn(
      powerslopBinary,
      [
        "credentials",
        "send",
        "--root",
        credentialRoot,
        "--account",
        request.config.smtpAccount,
        "--recipient",
        request.contact.email,
      ],
      { stdio: ["pipe", "ignore", "ignore"] },
    );
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(Error("SMTP outcome uncertain"));
    }, 90000);
    child.once("error", () => {
      clearTimeout(timer);
      reject(Error("SMTP launch failed"));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
      } else {
        reject(Error("SMTP outcome uncertain"));
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(message);
  });
}

export async function runManualRequest({
  policy,
  delegation,
  config,
  loadBankDetails,
  journal,
  send = false,
  deliver = deliverEmail,
  preflight = checkSMTP,
}) {
  const request = manualRequest({ policy, delegation, config });
  if (send) {
    await preflight(request);
  }
  const details = await loadBankDetails();
  const message = composeManualEmail(request, details);
  if (!send) {
    return { state: "dry-run", recipient: request.contact.email };
  }
  // Local Energy acknowledged receipt of an authority using this template on
  // 2026-12-04, but its direct debit facility was still being set up.
  // Sending is not activation; keep unattended setup disabled until verified.
  await journal.reserve(request.authorityId, config.providerId);

  try {
    await deliver(request, message);
    await journal.record(
      request.authorityId,
      "authority-email-sent-unconfirmed",
    );
    return {
      state: "authority-email-sent-unconfirmed",
      recipient: request.contact.email,
    };
  } catch {
    await journal.record(request.authorityId, "authority-uncertain");
    throw Error("Email outcome uncertain; reconcile before retry");
  }
}
