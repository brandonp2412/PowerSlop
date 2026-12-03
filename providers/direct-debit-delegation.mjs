import { resolveCredentials } from "./credentials.mjs";
import { open, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import { resolve, relative, isAbsolute } from "node:path";
import { createHash } from "node:crypto";
import { requireCapability } from "./automation-policy.mjs";

export const agreementVersion = 1;

const fields = [
  "agreementVersion",
  "accepted",
  "acceptedAt",
  "expiresAt",
  "accountHolderAuthorized",
  "scope",
  "allowedProviders",
  "allowEmail",
  "bankDetailsFile",
];

const idPattern = /^[a-z0-9][a-z0-9-]{0,79}$/;

const exactDate = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) &&
  Number.isFinite(Date.parse(value));

export function validateDelegation(value, now = new Date()) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !fields.includes(k))
  ) {
    throw Error("Invalid direct debit delegation");
  }
  if (
    value.agreementVersion !== agreementVersion ||
    value.accepted !== true ||
    value.accountHolderAuthorized !== true ||
    value.scope !== "confirmed-authorized-switches"
  ) {
    throw Error("Direct debit delegation not accepted");
  }
  if (
    !exactDate(value.acceptedAt) ||
    !exactDate(value.expiresAt) ||
    Date.parse(value.acceptedAt) > now.getTime() ||
    Date.parse(value.expiresAt) <= now.getTime() ||
    Date.parse(value.expiresAt) <= Date.parse(value.acceptedAt)
  ) {
    throw Error("Direct debit delegation not currently valid");
  }
  if (
    !Array.isArray(value.allowedProviders) ||
    value.allowedProviders.some(
      (x) => typeof x !== "string" || !idPattern.test(x),
    ) ||
    new Set(value.allowedProviders).size !== value.allowedProviders.length ||
    typeof value.allowEmail !== "boolean" ||
    typeof value.bankDetailsFile !== "string" ||
    !value.bankDetailsFile
  ) {
    throw Error("Invalid direct debit scope");
  }
  return value;
}

// Only data/ files are accepted, with owner-only permissions. No secrets in env/argv.
export async function readPrivateJSON(root, file) {
  const dir = resolve(root, "data"),
    path = resolve(root, file),
    rel = relative(dir, path);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
    throw Error("Private configuration must be inside data/");
  }
  const realDir = await realpath(dir),
    realPath = await realpath(path);
  const realRel = relative(realDir, realPath);
  if (!realRel || realRel.startsWith("..") || isAbsolute(realRel)) {
    throw Error("Private configuration must remain inside data/");
  }
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);

  try {
    const st = await handle.stat();
    if (!st.isFile() || st.mode & 0o077) {
      throw Error("Private configuration requires owner-only permissions");
    }
    return JSON.parse(await handle.readFile("utf8"));
  } finally {
    await handle.close();
  }
}

export function authorizeDelegatedDirectDebit({
  policy,
  delegation,
  application,
  submission,
  confirmation,
  adapter,
  now = new Date(),
}) {
  requireCapability(policy, "allowDirectDebit");
  const d = validateDelegation(delegation, now);
  const providerId = application?.providerId,
    auth = application?.authorization;
  if (
    !idPattern.test(providerId ?? "") ||
    auth?.providerId !== providerId ||
    auth.switchApproved !== true ||
    auth.termsAccepted !== true ||
    !auth.applicationId ||
    submission?.providerId !== providerId ||
    !["application-received", "submission-uncertain"].includes(
      submission?.state,
    ) ||
    confirmation?.state !== "supply-switched" ||
    !confirmation.accountNumber
  ) {
    throw Error("Confirmed independently authorized switch required");
  }
  if (d.allowedProviders.length && !d.allowedProviders.includes(providerId)) {
    throw Error("Provider outside direct debit delegation");
  }
  if (
    adapter?.id !== providerId ||
    adapter.status !== "verified" ||
    !adapter.termsURL ||
    adapter.debitScope !== "actual-invoice-due-date" ||
    !["secure-form", "approved-email"].includes(adapter.channel)
  ) {
    return { state: "manual-secure-setup-required" };
  }
  if (adapter.channel === "approved-email" && !d.allowEmail) {
    return { state: "email-consent-required" };
  }
  // Stable across restarts, independent of application retries; no PII in journal filenames.
  const authorityId =
    "dd-" +
    createHash("sha256")
      .update(JSON.stringify([providerId, confirmation.accountNumber]))
      .digest("hex");
  return {
    state: "authorized",
    authorization: {
      providerId,
      customerAccount: confirmation.accountNumber,
      authorityId,
      directDebitApproved: true,
      authorityTermsURL: adapter.termsURL,
    },
  };
}

export async function loadDelegatedBankDetails(root, delegation) {
  const d = validateDelegation(delegation);
  const value = resolveCredentials(
    await readPrivateJSON(root, d.bankDetailsFile),
    root,
  );
  if (
    !value ||
    typeof value.accountHolder !== "string" ||
    !value.accountHolder.trim() ||
    typeof value.accountNumber !== "string" ||
    !/^\d{2}-\d{4}-\d{7}-\d{2,3}$/.test(value.accountNumber) ||
    Object.keys(value).some(
      (k) => !["accountHolder", "accountNumber"].includes(k),
    )
  ) {
    throw Error("Invalid nominated bank details");
  }
  return value;
}
