export const toastRatesSource =
  "https://www.toastelectric.nz/electricity-pricing";

const preview = "https://signup.toastelectric.nz/address/setselectedaddress";

const money = (value) => {
  if (!/^\$\d+\.\d{4}$/.test(value)) {
    throw Error("Unexpected Toast public price");
  }
  return Number(value.slice(1));
};

// The published regional card is independent of ICP eligibility. Keep every
// meter/register component so an out-of-area ICP cannot hide public rates.
export function parseToastRegionalTariffs({ disclosure, tabs, panels }) {
  if (
    !/All prices include GST and apply to new customers signing up with Toast Electric\./i.test(
      disclosure,
    ) ||
    !Array.isArray(tabs) ||
    !Array.isArray(panels) ||
    tabs.length !== 4 ||
    panels.length !== 4
  ) {
    throw Error("Toast regional rate card structure changed");
  }
  const areas = tabs.map((label, i) => {
    const network = label.match(/\(([^()]+ area)\)/i)?.[1];
    if (
      !network ||
      !/\b(?:Wellington Electricity|Electra|PowerCo|Orion) area\b/i.test(
        network,
      )
    ) {
      throw Error("Toast network area missing");
    }
    const panel = panels[i];
    if (!panel || !Array.isArray(panel.plans) || panel.plans.length !== 2) {
      throw Error("Toast plan cards missing");
    }
    const plans = panel.plans.map((plan) => {
      const isLow = /^low user$/i.test(plan.name);
      if (!isLow && !/^standard user$/i.test(plan.name)) {
        throw Error("Toast user category changed");
      }
      const rows = new Map(
        (plan.rows ?? []).map((row) => [
          row.name
            .replace(/[\u200b\u200d]/g, "")
            .replace(/\s+/g, " ")
            .trim()
            .replace(/^(Day|Night)\s*\(Day\/Night\)$/, "$1 (Day/Night)"),
          row.value,
        ]),
      );
      const required = [
        "Daily charge",
        "Uncontrolled",
        "Controlled",
        "Composite",
        "Day (Day/Night)",
        "Night (Day/Night)",
        "Night Boost",
        "Solar BuyBack*",
      ];
      for (const key of required) {
        if (!rows.has(key)) {
          throw Error("Toast price component missing: " + key);
        }
      }
      const description = String(plan.description ?? "").replace(/\s+/g, " ");
      const limit = description.match(
        /using (?:less than|more than|\+)\s*([\d,]+)\s*kWh\/year/i,
      );
      if (!limit) {
        throw Error("Toast user threshold missing");
      }
      return {
        name: plan.name.trim(),
        annualThresholdKWh: Number(limit[1].replaceAll(",", "")),
        restriction: isLow ? "Low-user usage and residence requirements" : "",
        description,
        daily: money(rows.get("Daily charge")),
        uncontrolled: money(rows.get("Uncontrolled")),
        controlled: money(rows.get("Controlled")),
        composite: money(rows.get("Composite")),
        day: money(rows.get("Day (Day/Night)")),
        night: money(rows.get("Night (Day/Night)")),
        nightBoost: money(rows.get("Night Boost")),
        solarBuyback: money(rows.get("Solar BuyBack*")),
      };
    });
    return {
      area: label.replace(/\s+/g, " ").trim(),
      network,
      plans,
      gstInclusive: true,
      dayNightSchedule: "Every day: day 07:00–21:00; night 21:00–07:00",
      nightBoostEligibility: "Existing Night Boost meters only",
      solarBuybackNote:
        "Advertised for electricity exported through the meter to the grid; $0.1250/kWh.",
    };
  });
  return areas;
}

export async function liveToastRegionalTariffs(page) {
  const response = await page.goto(toastRatesSource, {
    waitUntil: "domcontentloaded",
    timeout: 20000,
  });
  if (!response?.ok() || new URL(page.url()).href !== toastRatesSource) {
    throw Error("Toast public rate card unavailable");
  }
  const observed = await page.evaluate(() => {
    const normalize = (s) =>
      s
        .replace(/[\u200b\u200d]/g, "")
        .replace(/\s+/g, " ")
        .trim();
    const cards = (section) =>
      [...section.querySelectorAll("[role=listitem].pricing-item")].map(
        (card) => ({
          name: card.querySelector("h4")?.innerText ?? "",
          description: card.querySelector("p")?.innerText ?? "",
          rows: [...card.querySelectorAll(".pricing-row")].map((row) => ({
            name: normalize(row.querySelector(".title-col")?.innerText ?? ""),
            value: row.querySelector(".value-col")?.innerText.trim() ?? "",
          })),
        }),
      );
    return {
      disclosure:
        document.body.innerText.match(/All prices include GST[^\n]*/i)?.[0] ??
        "",
      tabs: [...document.querySelectorAll("[role=tab]")].map((tab) =>
        normalize(tab.innerText),
      ),
      panels: [...document.querySelectorAll("[role=tabpanel]")].map(
        (panel) => ({ plans: cards(panel) }),
      ),
    };
  });
  return parseToastRegionalTariffs(observed);
}

export function toastRates({ text, tables }, icp, verifiedOn) {
  if (
    /unfortunately we don[’']t supply electricity to your address right now/i.test(
      text,
    )
  ) {
    return null;
  }
  if (
    !text.split("\n").some((line) => line.trim() === "ICP " + icp) ||
    !/yes, we can supply electricity to your address/i.test(text) ||
    tables.length !== 2
  ) {
    throw Error("Toast property tariff did not qualify");
  }
  return tables.map(({ label, rows }, i) => {
    const layout = rows.map((row) => row[0]).join(",");
    const effective = label.match(
      /All prices include GST and are valid from (\d{1,2} [A-Za-z]+ \d{4})\./i,
    )?.[1];
    const date = effective && new Date(effective + " 00:00 UTC");
    const kind = i === 0 ? "Low User" : "Standard User";
    if (
      (!effective &&
        !/All prices include GST and apply to new customers signing up with Toast Electric\./i.test(
          label,
        )) ||
      (effective &&
        (!Number.isFinite(date.getTime()) ||
          date.toISOString().slice(0, 10) > verifiedOn)) ||
      layout !== "Type,Daily Charge,Uncontrolled" ||
      !(
        i === 0
          ? /using less than \d+ kWh\/year/i
          : /using more than \d+ kWh\/year/i
      ).test(label)
    ) {
      throw Error("Unsupported Toast tariff, charge or effective date");
    }
    const amount = (row, unit) => {
      if (row.length !== 3 || !/^\$\d+\.\d+$/.test(row[1]) || row[2] !== unit) {
        throw Error("Unexpected Toast rate units");
      }
      return Number(row[1].slice(1));
    };
    const rate = amount(rows[2], "/kWh");
    return {
      Name: "Uncontrolled — " + kind,
      Daily: amount(rows[1], "/day"),
      Peak: rate,
      OffPeak: rate,
      PeakSchedule: "Anytime",
      ExactICP: true,
      PublishedComplete: true,
      Restriction: i === 0 ? "Low-user usage and residence requirements" : "",
      Note:
        "Published daily and uncontrolled charges for the exact ICP, including GST" +
        (date ? ", effective " + date.toISOString().slice(0, 10) : "") +
        ".",
    };
  });
}

export async function liveToastRates(page, { ICP }, date) {
  const url = new URL(preview);
  url.searchParams.set("Icp", ICP);
  url.searchParams.set("SelectedSearchOption", "Address");
  const response = await page.goto(url.href, {
    waitUntil: "domcontentloaded",
    timeout: 15000,
  });
  if (!response?.ok() || new URL(page.url()).pathname !== url.pathname) {
    throw Error("Toast rate preview failed");
  }
  const profile = await page.evaluate(() => ({
    text: document.body.innerText,
    tables: [...document.querySelectorAll("table")].map((table) => ({
      label: table.parentElement.innerText,
      rows: [...table.rows].map((row) =>
        [...row.cells].map((cell) => cell.innerText.trim()),
      ),
    })),
  }));
  const rows = toastRates(profile, ICP, date);
  return {
    Retailer: "Toast Electric",
    Source: toastRatesSource,
    Status: rows
      ? "Exact ICP residential rate preview"
      : "ICP outside Toast’s supply area",
    ConditionalRates: rows ?? [],
  };
}
