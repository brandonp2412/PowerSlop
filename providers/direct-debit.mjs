// Payment authority is separate from identity data and supplier switching.
import { requireCapability } from "./automation-policy.mjs";

const adapters = new Map([
  [
    "local-energy",
    Object.freeze({
      id: "local-energy",
      status: "secure-form-not-discovered",
      contact: "https://www.local.energy/contact",
    }),
  ],
]);

export function directDebitCapability(providerId) {
  return adapters.get(providerId) ?? { id: providerId, status: "unsupported" };
}

export async function setupDirectDebit({
  page,
  providerId,
  accountNumber,
  authorization,
  policy,
  loadBankDetails,
  journal,
}) {
  requireCapability(policy, "allowDirectDebit");
  if (
    !authorization ||
    authorization.providerId !== providerId ||
    authorization.customerAccount !== accountNumber ||
    authorization.directDebitApproved !== true ||
    !authorization.authorityId ||
    typeof authorization.authorityTermsURL !== "string" ||
    !accountNumber
  ) {
    throw Error("Provider-specific direct debit authority required");
  }
  const adapter = directDebitCapability(providerId);
  // Never load banking data until a verified provider-specific workflow exists.
  if (
    adapter.status !== "verified" ||
    typeof adapter.prepare !== "function" ||
    typeof adapter.submit !== "function"
  ) {
    return { state: "manual-secure-setup-required", contact: adapter.contact };
  }
  if (authorization.authorityTermsURL !== adapter.termsURL) {
    throw Error("Payment authority terms mismatch");
  }
  const details = await loadBankDetails();
  if (
    typeof details?.accountHolder !== "string" ||
    !details.accountHolder.trim() ||
    typeof details?.accountNumber !== "string" ||
    !/^\d{2}-\d{4}-\d{7}-\d{2,3}$/.test(details.accountNumber)
  ) {
    throw Error("Invalid bank account details");
  }
  await adapter.prepare(page, accountNumber, details);
  await journal.reserve(authorization.authorityId, providerId);

  try {
    const result = await adapter.submit(page);
    const state =
      result?.state === "authority-confirmed"
        ? "authority-confirmed"
        : "authority-unconfirmed";
    await journal.record(authorization.authorityId, state);
    return { state };
  } catch {
    await journal.record(authorization.authorityId, "authority-uncertain");
    throw Error("Payment authority outcome uncertain; reconcile before retry");
  }
}
