// Provider onboarding is independent of pricing, supply confirmation and payment.
import { requireCapability } from "./automation-policy.mjs";
import { localEnergyOnboarding } from "./local-energy-onboarding.mjs";
import { stackOnboarding } from "./stack-onboarding.mjs";

const adapters = new Map(
  [localEnergyOnboarding, stackOnboarding].map((a) => [a.id, a]),
);

export function onboardingProviders() {
  return [...adapters.keys()];
}

export function onboardingAdapter(providerId) {
  const adapter = adapters.get(providerId);
  if (!adapter) {
    throw new Error("No onboarding adapter for requested provider");
  }
  return adapter;
}

// Caller owns a fresh private browser context and the verified customer data.
// Never log inputs, browser traces, screenshots or network payloads containing PII.
export async function prepareOnboarding(page, providerId, customer) {
  return onboardingAdapter(providerId).prepare(page, customer);
}

// Reserve the application in the journal before anything can change externally.
// Never retry automatically if the outcome is unknown.
export async function submitOnboarding(
  page,
  providerId,
  customer,
  authorization,
  journal,
  policy,
) {
  requireCapability(policy, "allowSwitch");
  if (customer.creditCheckConsent === true) {
    requireCapability(policy, "allowCreditCheck");
  }
  const adapter = onboardingAdapter(providerId);
  if (
    authorization?.switchApproved !== true ||
    authorization?.termsAccepted !== true ||
    authorization.termsURL !== adapter.termsURL ||
    authorization.providerId !== providerId
  ) {
    throw Error("Explicit switch and terms authorization required");
  }
  if (
    !authorization.applicationId ||
    typeof authorization.applicationId !== "string"
  ) {
    throw Error("Application ID required");
  }
  if (
    customer.creditCheckConsent === true &&
    authorization.creditCheckApproved !== true
  ) {
    throw Error("Explicit credit-check authorization required");
  }
  await adapter.prepare(page, customer);
  await journal.reserve(authorization.applicationId, providerId);

  try {
    const result = await adapter.submit(page, customer);
    await journal.record(authorization.applicationId, result.state);
    return result;
  } catch {
    await journal.record(authorization.applicationId, "submission-uncertain");
    throw Error(
      "Submission outcome uncertain; reconcile with retailer before retry",
    );
  }
}
