import { readFile, stat } from "node:fs/promises";

export const defaultPolicy = Object.freeze({
  notificationChannel: "email",
  allowSwitch: false,
  allowQuoteRequests: false,
  allowCreditCheck: false,
  allowDirectDebit: false,
  allowPurchases: false,
});

export function parsePolicy(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw Error("Invalid automation policy");
  }

  for (const key of Object.keys(input)) {
    if (!Object.hasOwn(defaultPolicy, key)) {
      throw Error("Unknown automation policy field");
    }
  }

  const policy = { ...defaultPolicy, ...input };
  if (!["email", "matrix", "none"].includes(policy.notificationChannel)) {
    throw Error("Invalid notification channel");
  }

  for (const key of [
    "allowSwitch",
    "allowQuoteRequests",
    "allowCreditCheck",
    "allowDirectDebit",
    "allowPurchases",
  ]) {
    if (typeof policy[key] !== "boolean") {
      throw Error("Invalid capability setting");
    }
  }

  return Object.freeze(policy);
}

export async function loadPolicy(path) {
  try {
    if ((await stat(path)).mode & 0o077) {
      throw Error("Automation policy must be private");
    }
    return parsePolicy(JSON.parse(await readFile(path, "utf8")));
  } catch (e) {
    if (e.code === "ENOENT") {
      return defaultPolicy;
    }
    throw e;
  }
}

export function requireCapability(policy, key) {
  if (parsePolicy(policy)[key] !== true) {
    throw Error("Automation capability is disabled: " + key);
  }
}
