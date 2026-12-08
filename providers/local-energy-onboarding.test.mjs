import test from "node:test";
import assert from "node:assert/strict";
import {
  onboardingAdapter,
  onboardingProviders,
  prepareOnboarding,
  submitOnboarding,
} from "./onboarding.mjs";
import { validateLocalEnergyApplication } from "./local-energy-onboarding.mjs";

const sample = {
  fullName: "Example Customer",
  email: "customer@example.invalid",
  phone: "+64000000000",
  dateOfBirth: "01/01/1990",
  icp: "0000000000AA000",
  street: "Example Street",
  city: "Example City",
  propertyType: "Residential",
  tariffType: "Standard",
  billingFrequency: "Monthly",
};

test("generic adapter lookup and strict validation", () => {
  assert.deepEqual(onboardingProviders(), ["local-energy", "stack-energy"]);
  assert.throws(() => onboardingAdapter("unknown"));
  assert.doesNotThrow(() => validateLocalEnergyApplication(sample));
  for (const patch of [
    { icp: "" },
    { propertyType: "Commercial" },
    { billingFrequency: "unknown" },
    { creditCheckConsent: "true" },
    { dateOfBirth: "1990-01-01" },
  ]) {
    assert.throws(() =>
      validateLocalEnergyApplication({ ...sample, ...patch }),
    );
  }
});

function fakePage({ resetRadio = false, receipt = false } = {}) {
  const values = new Map(),
    checked = new Set();

  function control(selector) {
    return {
      locator: control,
      and: (other) => control(selector + other.key),
      key: selector,
      click: async () => {
        checked.add(selector);
      },
      check: async () => {
        checked.add(selector);
      },
      uncheck: async () => {
        checked.delete(selector);
        if (resetRadio) {
          checked.clear();
        }
      },
      isChecked: async () => checked.has(selector),
      isVisible: async () => true,
      fill: async (value) => {
        values.set(selector, value);
      },
      inputValue: async () => values.get(selector),
      getByRole: () => ({ isVisible: async () => true }),
      innerText: async () => "Your message has been sent",
    };
  }

  return {
    waitForTimeout: async () => {},
    goto: async () => ({ ok: () => true }),
    url: () =>
      receipt
        ? "https://switch.local.energy/en_NZ/contactus-thank-you"
        : "https://switch.local.energy/en_NZ/sign-up",
    locator: control,
    checked,
    values,
  };
}

test("prepares private data without submission or implicit consent", async () => {
  const page = fakePage();
  const result = await prepareOnboarding(page, "local-energy", sample);
  assert.equal(result.state, "review-required");
  assert.equal(result.termsAccepted, false);
  assert.equal(result.creditCheckConsent, false);
  assert.equal(JSON.stringify(result).includes(sample.email), false);
  assert.equal(page.checked.size, 3);
  assert.equal(
    (
      await prepareOnboarding(fakePage(), "local-energy", {
        ...sample,
        creditCheckConsent: true,
      })
    ).creditCheckConsent,
    true,
  );
});

test("detects reactive field reset and distinguishes receipt from switch", async () => {
  await assert.rejects(
    prepareOnboarding(fakePage({ resetRadio: true }), "local-energy", sample),
    /controls reset/,
  );
  const adapter = onboardingAdapter("local-energy");
  assert.deepEqual(await adapter.receipt(fakePage()), { state: "unconfirmed" });
  assert.deepEqual(await adapter.receipt(fakePage({ receipt: true })), {
    state: "application-received",
  });
});

test("authorized submission is journalled before clicking, with no blind retry", async () => {
  const page = fakePage();
  let submitted = 0,
    reserved = false,
    state;
  const original = page.locator;
  page.locator = (selector) => {
    const control = original(selector);
    control.getByRole = () => ({
      isVisible: async () => true,
      click: async () => {
        assert.equal(reserved, true);
        submitted++;
      },
    });
    return control;
  };
  page.waitForURL = async () => {
    page.url = () => "https://switch.local.energy/en_NZ/contactus-thank-you";
  };
  const journal = {
    reserve: async () => {
      if (reserved) {
        throw Error("Already attempted");
      }
      reserved = true;
    },
    record: async (_id, s) => {
      state = s;
    },
  };
  const auth = {
    providerId: "local-energy",
    applicationId: "test-id",
    switchApproved: true,
    termsAccepted: true,
    termsURL: "https://www.local.energy/terms-conditions",
  };
  await assert.rejects(
    submitOnboarding(page, "local-energy", sample, {}, journal, {
      allowSwitch: true,
    }),
    /authorization required/,
  );
  await assert.rejects(
    submitOnboarding(
      page,
      "local-energy",
      { ...sample, creditCheckConsent: true },
      auth,
      journal,
      { allowSwitch: true, allowCreditCheck: true },
    ),
    /credit-check authorization/,
  );
  assert.equal(submitted, 0);
  const result = await submitOnboarding(
    page,
    "local-energy",
    sample,
    auth,
    journal,
    { allowSwitch: true },
  );
  assert.equal(result.state, "application-received");
  assert.equal(state, "application-received");
  assert.equal(submitted, 1);
});

test("private journal refuses repeated IDs", async () => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { onboardingJournal } = await import("./onboarding-journal.mjs");
  const dir = await mkdtemp(join(tmpdir(), "onboard-test-"));
  try {
    const journal = onboardingJournal(dir);
    await journal.reserve("test-id", "local-energy");
    await journal.record("test-id", "submission-uncertain");
    await assert.rejects(
      journal.reserve("test-id", "local-energy"),
      /already attempted/,
    );
    await assert.rejects(
      journal.reserve("../escape", "local-energy"),
      /Invalid application ID/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
