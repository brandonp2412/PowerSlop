// Read only the ordinary rendered comparison page. Never read session secrets,
// React internals, unpublished endpoints, or click switch/application controls.
export function captureCards() {
  const main = document.querySelector("main");
  const selected = [
    ...main.querySelectorAll("[role=radio][aria-checked=true]"),
  ].map((x) => x.innerText.trim());
  if (!selected.includes("Next 12 months")) {
    throw Error("Annual view required");
  }
  const plans = [
    ...main.querySelectorAll('[data-slot=card-title][aria-level="3"]'),
  ]
    .filter((h) => !h.closest("[role=dialog]"))
    .map((h) => {
      let e = h;
      while (e.parentElement && !e.innerText.includes("Add to comparison")) {
        e = e.parentElement;
      }
      return {
        name: h.textContent.trim(),
        retailer: e.querySelector("img[alt]")?.alt,
        text: e.innerText,
        price: e.querySelector('[aria-label^="Cost:"]')?.innerText,
        period: e.querySelector('[aria-label^="Cost period:"]')?.innerText,
      };
    });
  if (
    !plans.length ||
    plans.some((x) => !x.retailer || !x.price || x.period !== "Next 12 months")
  ) {
    throw Error("Unexpected comparison layout");
  }
  return { overview: main.innerText.split("Filter plans by")[0], plans };
}

export async function captureDetails(page, cards) {
  const preview = page
    .locator("main button")
    .filter({ hasText: "Preview plan pricing and details" });
  if ((await preview.count()) !== cards.length) {
    throw Error("Comparison/preview count mismatch");
  }

  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    await preview.nth(i).evaluate((b) => b.click(), null, { timeout: 7000 });
    const dialog = page.locator("[role=dialog][data-state=open]");
    try {
      await dialog
        .getByText("Estimated cost (inc. GST)", { exact: true })
        .waitFor({ timeout: 7000 });
    } catch {
      throw Error(
        "Missing preview " +
          i +
          " " +
          card.retailer +
          " / " +
          card.name +
          "; open dialogs " +
          (await dialog.count()) +
          "; preview " +
          (await dialog.allTextContents()).join(" ").slice(0, 300),
      );
    }
    if (
      (await dialog.locator('[aria-level="3"]').innerText()).trim() !==
        card.name ||
      (await dialog.locator("img[alt]").first().getAttribute("alt")) !==
        card.retailer
    ) {
      throw Error("Preview identity mismatch");
    }
    card.detail = await dialog.innerText();
    await dialog
      .getByRole("button", { name: "Close", exact: true })
      .evaluate((b) => b.click());
    await dialog.waitFor({ state: "hidden", timeout: 7000 });
    await page.waitForTimeout(300);
  }

  return cards;
}

export const money = (s) => {
  if (typeof s !== "string" || !/^\$[\d,]+(?:\.\d{1,4})?$/.test(s.trim())) {
    throw Error("Invalid currency");
  }
  return Number(s.trim().slice(1).replace(/,/g, ""));
};

const monthNames = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function civilDate(s) {
  const m = /^(\d{1,2}) ([A-Z][a-z]{2}) (\d{2})$/.exec(s.trim());
  if (!m || !monthNames.includes(m[2])) {
    throw Error("Invalid billing date");
  }
  return (
    "20" +
    m[3] +
    "-" +
    String(monthNames.indexOf(m[2]) + 1).padStart(2, "0") +
    "-" +
    m[1].padStart(2, "0")
  );
}

export function parseOverview(text) {
  const lines = text
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
  const field = (k) => {
    const i = lines.indexOf(k);
    if (i < 0 || !lines[i + 1]) {
      throw Error("Missing " + k);
    }
    return lines[i + 1];
  };
  const [a, z] = field("Billing period").split(" - ");
  const usage = /^([\d,.]+) kWh$/.exec(field("Usage"));
  if (!usage) {
    throw Error("Missing bill usage");
  }
  return {
    ICP: field("ICP"),
    BillStart: civilDate(a),
    BillEnd: civilDate(z),
    BillKWh: Number(usage[1].replace(/,/g, "")),
    BillPaid: money(field("Total including discounts")),
  };
}

export function parseDetail(detail) {
  const lines = detail
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
  const index = lines.indexOf("Estimated cost (inc. GST)");
  if (index < 0) {
    throw Error("Missing annual estimate");
  }
  const annual = money(lines[index + 1]);
  const charges = [];

  for (let i = 0; i < index; i++) {
    const m = /^([\d,.]+) (days|kWh)\s*×\s*(\$[\d,.]+)$/.exec(lines[i]);
    if (m) {
      charges.push({
        label: lines[i - 1],
        quantity: Number(m[1].replace(/,/g, "")),
        unit: m[2],
        rate: money(m[3]),
        cost: money(lines[i + 1]),
      });
    }
  }

  const days = charges.filter((x) => x.unit === "days"),
    usage = charges.filter((x) => x.unit === "kWh");
  const flat =
    days.length === 1 &&
    usage.length === 1 &&
    days[0].quantity === 365 &&
    Math.abs(charges.reduce((a, x) => a + x.cost, 0) - annual) < 0.05;
  return {
    annual,
    charges,
    forecastKWh: usage.reduce((a, x) => a + x.quantity, 0),
    daily: flat ? days[0].rate : null,
    flat: flat ? usage[0].rate : null,
  };
}

export function importBilly(capture, prior, household, now) {
  const bill = parseOverview(capture.overview);

  for (const [k, v] of Object.entries(bill)) {
    if (v !== prior[k] || (k === "ICP" && v !== household.ICP)) {
      throw Error("Saved comparison does not match household invoice: " + k);
    }
  }

  if (prior.CurrentRetailer !== household.CurrentRetailer) {
    throw Error("Current retailer changed; create new comparison");
  }
  const old = new Map(prior.Plans.map((x) => [x.Retailer + "|" + x.Name, x]));
  const seen = new Set();
  let forecast = 0;
  const plans = capture.plans.map((c) => {
    const key = c.retailer + "|" + c.name;
    if (seen.has(key)) {
      throw Error("Duplicate plan");
    }
    seen.add(key);
    if (c.period !== "Next 12 months" || !c.text.includes("Includes GST")) {
      throw Error("Wrong price scope");
    }
    const detail = parseDetail(c.detail);
    if (Math.abs(detail.annual - money(c.price)) >= 1.01) {
      throw Error("Card and detail estimate disagree");
    }
    if (detail.daily !== null && detail.forecastKWh > 0) {
      if (forecast && Math.abs(forecast - detail.forecastKWh) > 1) {
        throw Error("Conflicting flat-plan usage assumptions");
      }
      forecast = detail.forecastKWh;
    }
    const previous = old.get(key);
    const excluded =
      /\bEV required\b|\(Low User\)|battery homes exporting/i.test(c.text) ||
      /eligibility not confirmed/i.test(previous?.Terms ?? "") ||
      c.name === "ecoSOLAR";
    const current =
      c.retailer === prior.CurrentRetailer && c.name === prior.CurrentPlan;
    // Check whether the estimate already includes a promotion before deducting it.
    const intro =
      !current &&
      previous?.IntroCredit > 0 &&
      c.text.includes("$" + previous.IntroCredit) &&
      Math.abs(detail.annual - previous.Annual) < 0.01
        ? previous.IntroCredit
        : 0;
    const terms = c.text
      .split("\n")
      .map((x) => x.trim())
      .filter(
        (x) =>
          x &&
          x !== c.name &&
          ![
            "Next 12 months",
            "Includes GST",
            "Plan features and conditions",
            "Plan features",
            "Plan term",
            "Preview plan pricing and details",
            "?",
            "Add to comparison",
            "Switch",
          ].includes(x) &&
          !/^\$[\d,]+$/.test(x),
      )
      .join("; ")
      .replace(/\|/g, "/");
    return {
      Retailer: c.retailer,
      Name: c.name,
      Annual: detail.annual,
      IntroCredit: intro,
      Terms: terms,
      Daily: detail.daily,
      Flat: detail.flat,
      Signup: previous?.Signup ?? "",
      Excluded: excluded,
      Charges: detail.charges,
    };
  });
  if (
    !forecast ||
    !plans.some(
      (p) =>
        p.Retailer === prior.CurrentRetailer && p.Name === prior.CurrentPlan,
    )
  ) {
    throw Error("Missing baseline or annual consumption");
  }
  return {
    ...prior,
    ...bill,
    VerifiedOn: now,
    Method: "Billy rendered plan breakdowns",
    ForecastKWh: forecast,
    Plans: plans,
    PublicRate: null,
  };
}

// Sign-up credits Billy's own card text states. Credits that need a bundle or
// a term other than the plan's own are not counted here.
export function billyIntroCredit(text) {
  const once = /\$(\d+) credit for new customers/i.exec(text);
  if (once) {
    return Number(once[1]);
  }
  const monthly = /\$(\d+) monthly credit for 12 months/i.exec(text);
  return monthly ? Number(monthly[1]) * 12 : 0;
}

// Plan rates Billy models for one ICP, kept apart from the user's own saved
// comparison so any retailer's bill can drive it. Only the rates are used.
export function billyRatesSnapshot(capture, now) {
  const bill = parseOverview(capture.overview);
  const plans = capture.plans.map((c) => {
    if (c.period !== "Next 12 months" || !c.text.includes("Includes GST")) {
      throw Error("Wrong price scope");
    }
    const detail = parseDetail(c.detail);
    if (Math.abs(detail.annual - money(c.price)) >= 1.01) {
      throw Error("Card and detail estimate disagree");
    }
    return {
      Retailer: c.retailer,
      Name: c.name,
      Annual: detail.annual,
      IntroCredit: billyIntroCredit(c.text),
      Excluded:
        /\bEV required\b|\(Low User\)|battery homes exporting/i.test(c.text) ||
        c.name === "ecoSOLAR",
      Terms: c.text
        .split("\n")
        .map((x) => x.trim())
        .filter((x) => x && /contract|term|credit|discount/i.test(x))
        .join("; ")
        .replace(/\|/g, "/")
        .slice(0, 300),
      Charges: detail.charges,
    };
  });
  if (!plans.length) {
    throw Error("No Billy plans");
  }
  return {
    VerifiedOn: now,
    ICP: bill.ICP,
    Source: "https://billy.govt.nz/",
    ForecastKWh: plans[0].Charges.filter((x) => x.unit === "kWh").reduce(
      (a, x) => a + x.quantity,
      0,
    ),
    Plans: plans,
  };
}

// Upload a bill PDF to Billy, read the annual plan cards and their breakdowns.
export async function captureBillyFromBill(page, pdfPath) {
  await page.goto("https://billy.govt.nz/start", {
    waitUntil: "networkidle",
    timeout: 30000,
  });
  await page
    .getByRole("button", { name: /Upload a recent power bill/ })
    .click({ timeout: 10000 });
  await page.locator("input[type=file]").first().setInputFiles(pdfPath);
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await page.waitForURL(/\/compare\/[^/]+\/plans\/[^/]+/, { timeout: 60000 });
  await page
    .locator('main [data-slot=card-title][aria-level="3"]')
    .first()
    .waitFor({ timeout: 40000 });
  // An optional "add extra info" dialog opens over the results. Close it so the
  // plan previews below are the only dialogs.
  const optional = page
    .locator("[role=dialog][data-state=open]")
    .filter({ hasText: "These questions are optional" });

  for (let i = 0; i < 6 && (await optional.count()) === 0; i++) {
    await page.waitForTimeout(500);
  }

  if ((await optional.count()) > 0) {
    await page.keyboard.press("Escape");
    await optional.waitFor({ state: "hidden", timeout: 8000 });
  }
  await page.evaluate(() =>
    [...document.querySelectorAll("main [role=radio]")]
      .find((e) => e.innerText.trim() === "Next 12 months")
      .click(),
  );
  await page.waitForTimeout(5000);
  const capture = await page.evaluate(captureCards);
  await captureDetails(page, capture.plans);
  return capture;
}
