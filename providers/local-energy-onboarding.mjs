const url = "https://switch.local.energy/en_NZ/sign-up";

const textFields = {
  fullName: "name",
  email: "email",
  phone: "phone",
  dateOfBirth: "x_studio_date_of_birth_internal",
  icp: "x_studio_icp_",
  street: "street",
  suburb: "street2",
  city: "city",
  postcode: "zip",
};

const required = [
  "fullName",
  "email",
  "phone",
  "dateOfBirth",
  "icp",
  "street",
  "city",
];

const radioFields = {
  propertyType: "Is your property residential or commercial",
  tariffType: "x_studio_tariff_type",
  billingFrequency: "x_studio_billing_freq",
};

const terms = "Agree to Term & Conditions";

const credit = "x_studio_credit_check_approved";

export function validateLocalEnergyApplication(customer) {
  if (!customer || typeof customer !== "object") {
    throw Error("Customer configuration required");
  }

  for (const key of required) {
    if (typeof customer[key] !== "string" || !customer[key].trim()) {
      throw Error("Missing field: " + key);
    }
  }

  for (const key of Object.keys(textFields)) {
    if (customer[key] !== undefined && typeof customer[key] !== "string") {
      throw Error("Invalid field: " + key);
    }
  }

  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(customer.dateOfBirth)) {
    throw Error("Date of birth must use DD/MM/YYYY");
  }
  if (!/^[0-9A-Z]{15}$/i.test(customer.icp)) {
    throw Error("Expected verified 15-character ICP");
  }
  if (customer.propertyType !== "Residential") {
    throw Error("Only residential onboarding verified");
  }
  if (!["Low User", "Standard"].includes(customer.tariffType)) {
    throw Error("Select verified tariff category");
  }
  if (!["Weekly", "Monthly"].includes(customer.billingFrequency)) {
    throw Error("Select billing frequency");
  }
  if (
    customer.creditCheckConsent !== undefined &&
    typeof customer.creditCheckConsent !== "boolean"
  ) {
    throw Error("Invalid credit consent");
  }
}

export const localEnergyOnboarding = Object.freeze({
  id: "local-energy",
  url,
  termsURL: "https://www.local.energy/terms-conditions",
  paymentSetup: "separate-unverified",
  async prepare(page, customer) {
    validateLocalEnergyApplication(customer);
    const response = await page.goto(url, { waitUntil: "domcontentloaded" });
    if (!response?.ok() || page.url() !== url) {
      throw Error("Signup unavailable or redirected");
    }
    const form = page.locator("main form");
    const field = (name) => form.locator("[name=" + JSON.stringify(name) + "]");
    // Use visible controls only. Terms remain unchecked during preparation.
    // Odoo hydrates the form asynchronously and can replace early selections.
    // Reapply only local form controls, never the submission, until stable.
    let stable = false;
    for (let attempt = 0; attempt < 4 && !stable; attempt++) {
      for (const [key, name] of Object.entries(textFields)) {
        if (customer[key] === undefined) {
          continue;
        }
        const control = field(name);
        if (!(await control.isVisible())) {
          throw Error("Expected visible field: " + key);
        }
        if ((await control.inputValue()) !== customer[key]) {
          await control.fill(customer[key]);
        }
      }
      for (const [key, name] of Object.entries(radioFields)) {
        const radio = field(name).and(
          form.locator("[value=" + JSON.stringify(customer[key]) + "]"),
        );
        if (!(await radio.isChecked())) {
          await radio.click();
        }
      }
      const consent = field(credit);
      if (customer.creditCheckConsent === true) {
        await consent.check();
      } else {
        await consent.uncheck();
      }
      await field(terms).uncheck();
      await page.waitForTimeout(1200);
      stable =
        !(await field(terms).isChecked()) &&
        (await consent.isChecked()) === (customer.creditCheckConsent === true);
      for (const [key, name] of Object.entries(radioFields)) {
        stable =
          stable &&
          (await field(name)
            .and(form.locator("[value=" + JSON.stringify(customer[key]) + "]"))
            .isChecked());
      }
      for (const [key, name] of Object.entries(textFields)) {
        if (customer[key] !== undefined) {
          stable = stable && (await field(name).inputValue()) === customer[key];
        }
      }
    }
    if (!stable) {
      throw Error("Form controls reset after hydration");
    }
    if (
      !(await form
        .getByRole("button", { name: "Submit", exact: true })
        .isVisible())
    ) {
      throw Error("Submit control missing");
    }
    return {
      providerId: "local-energy",
      state: "review-required",
      termsAccepted: false,
      creditCheckConsent: customer.creditCheckConsent === true,
      paymentSetup: "separate-unverified",
    };
  },
  async submit(page, customer) {
    // Called only by the explicitly authorised, journalled runner.
    if (page.url() !== url) {
      throw Error("Not on official signup form");
    }
    const form = page.locator("main form");
    const field = (name) => form.locator("[name=" + JSON.stringify(name) + "]");
    await field(terms).check();
    if (!(await field(terms).isChecked())) {
      throw Error("Terms selection did not persist");
    }
    for (const [key, name] of Object.entries(radioFields)) {
      if (
        !(await field(name)
          .and(form.locator("[value=" + JSON.stringify(customer[key]) + "]"))
          .isChecked())
      ) {
        throw Error("Radio reset: " + key);
      }
    }
    for (const [key, name] of Object.entries(textFields)) {
      if (
        customer[key] !== undefined &&
        (await field(name).inputValue()) !== customer[key]
      ) {
        throw Error("Field reset: " + key);
      }
    }
    if (
      (await field(credit).isChecked()) !==
      (customer.creditCheckConsent === true)
    ) {
      throw Error("Credit consent changed");
    }
    await form.getByRole("button", { name: "Submit", exact: true }).click();
    await page.waitForURL(
      "https://switch.local.energy/en_NZ/contactus-thank-you",
      { timeout: 30000 },
    );
    return this.receipt(page);
  },
  async receipt(page) {
    // Never infer retailer acceptance or completed switching from a web receipt.
    const actual = new URL(page.url());
    if (
      actual.origin !== new URL(url).origin ||
      actual.pathname !== "/en_NZ/contactus-thank-you"
    ) {
      return { state: "unconfirmed" };
    }
    const body = await page.locator("main").innerText();
    return {
      state: /Your message has been sent/i.test(body)
        ? "application-received"
        : "unconfirmed",
    };
  },
});
