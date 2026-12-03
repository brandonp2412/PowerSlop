// Public retail pricing and catalogues. These rates apply by region and carry no ICP qualification.
export const globugURL = "https://www.globug.co.nz/pricing-plans/";

export const globugJoinURL = "https://www.globug.co.nz/join/";

export const localURL = "https://switch.local.energy/en_NZ";

export const wiseURL = "https://www.wiseprepay.co.nz/plans";

export const aucklandPostcodeMapSource =
  "https://www.nzpost.co.nz/sites/nz/files/2021-10/auckland-city.pdf#page=1";

export function globugAreaForProperty(address) {
  if (typeof address !== "string") {
    throw Error("Configured property address missing");
  }
  const postcode = address.match(/(?:^|\s)(\d{4})\s*$/)?.[1];
  // NZ Post's current postcode boundary map places 0622 in the North Shore ward;
  // GloBug's Auckland North/West tariff definition explicitly includes the North Shore.
  if (postcode === "0622") {
    return {
      name: "Auckland North/West",
      evidence: aucklandPostcodeMapSource,
      method: "configured property postcode mapped to GloBug area description",
    };
  }
  throw Error(
    "No verified GloBug Auckland area mapping for configured postcode",
  );
}

export function selectGlobugArea(areaName) {
  if (
    !["Auckland North/West", "Auckland Central/Manukau", "Counties"].includes(
      areaName,
    )
  ) {
    throw Error("Unverified GloBug area");
  }
  const selects = [...document.querySelectorAll("select")];
  const region = selects.find((s) =>
    [...s.options].some((o) => o.text === "Auckland"),
  );
  if (!region) {
    throw Error("GloBug region selector missing");
  }
  region.value = [...region.options].find((o) => o.text === "Auckland").value;
  region.dispatchEvent(new Event("change", { bubbles: true }));
  const area = selects.find((s) =>
    [...s.options].some((o) => o.text === areaName),
  );
  if (!area) {
    throw Error("GloBug area missing: " + areaName);
  }
  area.value = [...area.options].find((o) => o.text === areaName).value;
  area.dispatchEvent(new Event("change", { bubbles: true }));
}

export function captureGlobug({ name: areaName, evidence: areaEvidence }) {
  const selected = document.querySelector("#area-header")?.innerText.trim();
  const table = [...document.querySelectorAll("table")].find(
    (t) =>
      t.innerText.includes(areaName) &&
      t.innerText.includes("Daily Fixed Charge (cents per day)") &&
      t.innerText.includes("Variable Charge (cents per kWh)"),
  );
  if (
    !table ||
    !document.body.innerText.includes(
      "Prices include Electricity Authority Levy and GST",
    )
  ) {
    throw Error("GloBug rate units or GST missing");
  }
  if (selected !== areaName) {
    throw Error("GloBug area selection did not persist");
  }
  const row = [...table.rows]
    .map((r) => [...r.cells].map((c) => c.innerText.trim()))
    .find((c) => c[0] === "Standard user");
  if (
    row?.length !== 3 ||
    !row.slice(1).every((x) => /^\d+(?:\.\d+)?$/.test(x))
  ) {
    throw Error("GloBug standard rate row missing");
  }
  return {
    Retailer: "Glo-Bug",
    PublishedComplete: true,
    Restriction: "New enrolments paused",
    Name: "Standard user — " + areaName,
    Region: areaName,
    Daily: Number(row[1]) / 100,
    Flat: Number(row[2]) / 100,
    GSTInclusive: true,
    PropertyAreaEvidence: areaEvidence,
    Source: "https://www.globug.co.nz/pricing-plans/",
    Note:
      "Glo-Bug publishes this regional prepaid tariff. The [NZ Post postcode map](" +
      areaEvidence +
      ") and the area description from Glo-Bug match it to the configured North Shore area.",
  };
}

export function globugJoinStatus(text) {
  if (!/temporarily pausing GLOBUG joins and new applications/i.test(text)) {
    throw Error("GloBug new-join notice changed");
  }
  return "New GloBug joins and applications are temporarily paused; no new supply application can currently be completed.";
}

export function captureLocal() {
  const t = document.querySelector("main")?.innerText ?? "";
  if (
    !/AUCKLAND UNIT RATE \(INCL\. GST\)/i.test(t) ||
    !/AUCKLAND DAILY CHARGE \(INCL\. GST\)/i.test(t)
  ) {
    throw Error("Local Energy regional units missing");
  }
  const rates = [
    ...new Set(
      [...t.matchAll(/\b(\d+(?:\.\d+)?)C\s*\/\s*KWH\b/gi)].map(
        (x) => Number(x[1]) / 100,
      ),
    ),
  ];
  const daily = [
    ...new Set(
      [...t.matchAll(/\$(\d+(?:\.\d+)?)\s*\/\s*DAY\b/gi)].map((x) =>
        Number(x[1]),
      ),
    ),
  ];
  if (rates.length !== 1 || daily.length !== 1) {
    throw Error("Ambiguous Local Energy public rates");
  }
  return {
    Retailer: "Local Energy",
    PublishedComplete: true,
    Name: "Advertised Auckland rate",
    Region: "Auckland",
    Daily: daily[0],
    Flat: rates[0],
    GSTInclusive: true,
    Source: "https://switch.local.energy/en_NZ",
    Note: "Advertised regional rate; property-specific agreement may differ.",
  };
}

export function captureWise() {
  const table = [...document.querySelectorAll("table")].find((t) =>
    t.innerText.includes("Product identification code"),
  );
  const rows = [...(table?.rows ?? [])]
    .slice(1)
    .map((r) => [...r.cells].map((c) => c.innerText.trim()));
  const t = document.body.innerText;
  if (
    !rows.length ||
    !t.includes("Contact WISE Prepay Energy with your address or ICP number")
  ) {
    throw Error("Wise catalogue structure changed");
  }
  return {
    Retailer: "Wise Prepay Energy",
    Source: "https://www.wiseprepay.co.nz/plans",
    Status: "Quote required",
    Plans: rows.map((r) => ({ Name: r[0], ID: r[1] })),
  };
}
