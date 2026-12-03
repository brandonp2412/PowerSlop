// Read-only follow-up adapters. Never submit an application or mutate a cart.
import { readFile } from "node:fs/promises";
import { additionalEvidence } from "./seven-terms.mjs";
import {
  liveSwitchExact,
  liveNau,
  liveWiseExact,
  registrySuburb,
} from "./seven-exact.mjs";

async function config() {
  return JSON.parse(
    await readFile(new URL("../data/household.json", import.meta.url), "utf8"),
  );
}

const go = async (page, url) => {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 12000 });
  return page.locator("body").innerText({ timeout: 5000 });
};

export const plusCampaignURL = "https://communitypower.co.nz/trackpower/";

export function parsePlusCampaign(text) {
  const t = text.replace(/\u00a0/g, " ");
  if (
    !/Pay the same you pay now \(or less\)/i.test(t) ||
    !/Request a quote to find out how much your donation would be/i.test(t) ||
    !/attach this/i.test(t)
  ) {
    throw Error("Community Power campaign route changed");
  }
  if (
    /(?:\$\s*[\d.]+\s*\/\s*(?:day|kWh)|\b[\d.]+\s*(?:c|¢)\s*\/\s*kWh)/i.test(t)
  ) {
    throw Error(
      "Community Power campaign page now exposes numeric prices; review adapter",
    );
  }
  return "The Track Power campaign page repeats the conditional promise to match or beat your current price and links to a quote request that uses your bill. The page gives no standard daily or unit rate.";
}

const cash = (n) => "$" + n.toFixed(4);

const valid = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0;

const round = (n) => Number(n.toFixed(6));

export function freedomRates(plans, network, connection = null) {
  const p = plans.filter(
    (x) =>
      x.utilityType === "Electricity" &&
      x.subscriptionType === "Residential" &&
      x.planType === "Freedom",
  );
  if (
    p.length !== 1 ||
    p[0].priceUnit !== "kWh" ||
    typeof p[0].gstInclusive !== "boolean"
  ) {
    throw Error("Unexpected Freedom catalogue");
  }
  const plan = p[0],
    matches = plan.networkRates.filter(
      (x) =>
        x.networkName.toLowerCase() === network.toLowerCase() ||
        x.networkName.toLowerCase() === network.toLowerCase() + " limited",
    );
  if (!matches.length) {
    throw Error("No matching network tariff");
  }
  if (connection) {
    if (!connection.isResidential) {
      throw Error("Not residential");
    }
    const selected = matches.filter(
      (x) => x.networkId === connection.network.participantId,
    );
    if (selected.length !== 1) {
      throw Error("No unique ICP network tariff");
    }
    matches.splice(0, matches.length, ...selected);
  }
  const read = (x, key) => {
    const b = { ...plan[key] };
    for (const [k, v] of Object.entries(x[key])) {
      if (valid(v)) {
        b[k] = v;
      }
    }
    for (const k of [
      "fixed",
      "anytime",
      "controlled",
      "levy",
      "solarBuyBack",
    ]) {
      if (!valid(b[k])) {
        throw Error("Incomplete Freedom " + k);
      }
    }
    return b;
  };
  const mult = plan.gstInclusive ? 1 : 1.15;
  return ["standard", "low"].map((key) => {
    const b = read(matches[0], key);
    if (
      matches.some((x) => JSON.stringify(read(x, key)) !== JSON.stringify(b))
    ) {
      throw Error("Ambiguous network tariff");
    }
    const daily = round(b.fixed * mult),
      flat = round((b.anytime + b.levy) * mult);
    return {
      Name: "Freedom " + (key === "standard" ? "standard" : "low user"),
      Daily: daily,
      Peak: flat,
      OffPeak: flat,
      PeakSchedule: "Anytime; separate controlled register",
      ControlledRate: round((b.controlled + b.levy) * mult),
      ExactICP: Boolean(connection),
      Note:
        "[Freedom catalogue](https://hanergy.nz/join/), " +
        (connection
          ? "exact residential ICP; registry class " +
            (connection.isStandardUsage ? "standard" : "low") +
            ". "
          : "not ICP-confirmed. ") +
        "Controlled " +
        cash((b.controlled + b.levy) * mult) +
        "/kWh; catalogue levy " +
        cash(b.levy * mult) +
        "/kWh; export advertised " +
        cash(b.solarBuyBack) +
        "/kWh (export tax treatment unverified). No fixed term or break fee per catalogue. " +
        (key === "low" ? "Low-user eligibility unverified. " : "") +
        "The model excludes controlled consumption. The current catalogue lists the levy separately, and the historical levy notice differs. Welcome and prompt-payment discounts have not been quantified.",
    };
  });
}

// The application's public residential plan query is read-only. Read
// the current minified module ID from the delivered join bundle.
export async function liveFreedom(page, network, connection = null) {
  await go(page, "https://hanergy.nz/join/");
  const script = await page
    .locator('script[src*="/pages/join-"]')
    .getAttribute("src", { timeout: 5000 });
  const url = new URL(script, page.url());
  if (url.origin !== "https://hanergy.nz") {
    throw Error("Unexpected join bundle");
  }
  const response = await page.request.get(url.href, { timeout: 8000 });
  if (!response.ok()) {
    throw Error("Join bundle unavailable");
  }
  const source = await response.text();
  // Find the alias used for collection("plan"), then find its import.
  const alias = source.match(
    /\(0,([\w$]+)\.rJ\)\(\(0,\1\.aU\)\(\),"plan"\)/,
  )?.[1];
  const module =
    alias &&
    source.match(new RegExp("(?:^|[,;])" + alias + "=\\w+\\((\\d+)\\)"))?.[1];
  if (
    !module ||
    !source.includes("subscriptionType") ||
    !source.includes("Residential")
  ) {
    throw Error("Public plan query changed");
  }
  const cd = await page.context().newCDPSession(page);

  try {
    const expr =
      "(async()=>{let req;window.webpackChunk_N_E.push([[87654321],{},r=>req=r]);const m=req(" +
      Number(module) +
      ');const q=m.P(m.rJ(m.aU(),"plan"),m._M("subscriptionType","==","Residential"));const d=await Promise.race([m.GG(q),new Promise((_,r)=>setTimeout(()=>r(Error("timeout")),6500))]);return d.docs.map(x=>x.data())})()';
    const res = await cd.send("Runtime.evaluate", {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    });
    if (!Array.isArray(res.result?.value)) {
      throw Error("Public plan query returned no catalogue");
    }
    return freedomRates(res.result.value, network, connection);
  } finally {
    await cd.detach();
  }
}

export function wiseLookupStatus(data, icp) {
  if (data.status !== 200) {
    return "ICP lookup HTTP " + data.status + "; eligibility unknown.";
  }
  if (data.empty) {
    return "ICP lookup HTTP 200 returned an empty body; eligibility unknown.";
  }
  if (!Array.isArray(data.rows)) {
    return "ICP lookup returned no usable address records; eligibility unknown.";
  }
  if (!data.rows.some((x) => x.icp === icp)) {
    return "ICP lookup returned no exact ICP match; eligibility unknown.";
  }
  return "Exact ICP matched in address directory; pricing and service eligibility still unverified.";
}

export async function wiseFollowup(page, cat) {
  const h = await config();
  const text = await go(page, "https://www.wiseprepay.co.nz/switch_now");
  if (/not (?:taking|accepting) new customers/i.test(text)) {
    cat.Status = "Official switch page states new enrolment is closed.";
    return;
  }
  const data = await page.evaluate(async (icp) => {
    const token = document.querySelector("#csrfToken")?.value;
    const r = await fetch(
      "/find-address?" + new URLSearchParams({ q: icp, type: "icp" }),
      {
        headers: {
          "X-CSRF-TOKEN": token,
          "X-Requested-With": "XMLHttpRequest",
        },
      },
    );
    const t = await r.text();
    let rows;
    try {
      rows = JSON.parse(t);
    } catch {}
    return {
      status: r.status,
      empty: !t.trim(),
      rows,
      hidden: [...document.querySelectorAll("#searchAddr,#searchAddrMb")].every(
        (x) => !x.getBoundingClientRect().width,
      ),
    };
  }, h.ICP);
  cat.Status =
    "Prepaid catalogue; " +
    wiseLookupStatus(data, h.ICP) +
    (data.hidden ? " Both public address inputs are hidden." : "");

  try {
    cat.ConditionalRates = await liveWiseExact(page, h);
    cat.Status =
      cat.Status.replace(
        "eligibility unknown.",
        "address search unavailable.",
      ) +
      " Separate ICP service endpoint confirms service availability and price preview yields both exact GST-inclusive tariffs.";
  } catch {
    cat.Status += " Separate ICP price preview unavailable.";
  }

  const fees = await go(page, "https://www.wiseprepay.co.nz/service_fee");
  if (/All fees include GST/i.test(fees)) {
    const extract = (label) =>
      fees.match(
        new RegExp(label + "[^\\n]*\\n[^\\n]*\\n\\$([\\d.]+)", "i"),
      )?.[1];
    const card = extract("Credit/ debit card payment fee"),
      merchant = extract("Wise Top-up Card payment fee"),
      closure = extract("Account closure");
    if (
      card &&
      merchant &&
      closure &&
      /Internet banking payment fee\s+Free/i.test(fees)
    ) {
      for (const r of cat.ConditionalRates ?? []) {
        r.PaymentCardFee = Number(card);
        r.PaymentMerchantFee = Number(merchant);
        r.ClosureFee = Number(closure);
      }
      cat.Status +=
        " GST-inclusive fees: card $" +
        card +
        ", merchant $" +
        merchant +
        " per top-up, internet banking free, closure $" +
        closure +
        ". First top-up is credit, not a fee.";
    }
  }
}

export function adonisExtras(text) {
  if (
    !/Prices include GST/i.test(text) ||
    !/Broadband bundle plan is not available without electricity/i.test(text)
  ) {
    throw Error("Bundle terms missing");
  }
  const rates = ["Basic Fibre", "Fast Fibre", "Max Fibre", "Max Speed"].map(
    (name) => {
      const esc = name;
      const m = text.match(
        new RegExp(esc + " \\+ Power\\s*\\$\\s*([\\d.]+)\\s*/ month", "i"),
      );
      if (!m) {
        throw Error("Bundle price missing: " + name);
      }
      return name + " $" + Number(m[1]).toFixed(2) + "/month";
    },
  );
  return (
    " Broadband + power advertised GST-inclusive: " +
    rates.join(", ") +
    ". Mobile bundle requires additional mobile plan; modem and delivery may apply. Electricity bundle tariff not quoted."
  );
}

// Only address qualification and the anonymous plan preview are inspected.
// The temporary context keeps the user's existing cart/session untouched.
export function flatAddress(property) {
  const m = property.match(
    /^(?:F|Flat)\s+(\d+)\s+(\d+[a-z]?)\s+(.+?)\s+(Rd|Road|St|Street|Ave|Avenue)\s+(.+?)\s+(?:Auckland)\s+(\d{4})$/i,
  );
  if (!m) {
    return null;
  }
  const road = {
    rd: "Road",
    road: "Road",
    st: "Street",
    street: "Street",
    ave: "Avenue",
    avenue: "Avenue",
  }[m[4].toLowerCase()];
  return {
    search: m[2] + " " + m[3] + " " + road,
    unit: m[1] + "/" + m[2] + " " + m[3] + " " + road,
    suburb: m[5],
    postcode: m[6],
  };
}

export async function switchPreview(page, property) {
  const addr = flatAddress(property);
  if (!addr) {
    throw Error("Unsupported property address format");
  }
  const ctx = await page.context().browser().newContext();

  try {
    const p = await ctx.newPage();
    await go(
      p,
      "https://www.2degrees.nz/broadband/plans?discount=yes&origin=power&filter=allplans",
    );
    await p
      .locator("#AddressSearch-input")
      .fill(addr.search, { timeout: 5000 });
    const normalize = (t) => t.replace(/\s+/g, " ").trim().toLowerCase();
    const results = p.locator(".search-result");
    await results.first().waitFor({ timeout: 7000 });
    const labels = await results.allTextContents();
    const matches = labels
      .map((t, i) => ({ t: normalize(t), i }))
      .filter(
        (x) =>
          x.t.startsWith(normalize(addr.unit) + ",") &&
          x.t.includes(normalize(addr.suburb)) &&
          x.t.endsWith(addr.postcode),
      );
    if (matches.length !== 1) {
      return " No unambiguous unit address match; power eligibility unknown.";
    }
    await results.nth(matches[0].i).click({ timeout: 5000 });
    await p
      .getByText("Great! These plans are available at your address.", {
        exact: true,
      })
      .waitFor({ timeout: 7000 });
    const plan = p.locator(
      'button[id="BroadPlanCard-addToCart-button-UFB100/20"]',
    );
    if (!(await plan.isVisible())) {
      return " Exact unit qualified for broadband; electricity eligibility and tariff unknown.";
    }
    await plan.click({ timeout: 5000 });
    await p
      .getByText(
        "Let's grab your email address and speed you through the checkout process",
        { exact: false },
      )
      .waitFor({ timeout: 7000 });
    return " Exact unit qualified for broadband. Fibre plan preview requires a receipt email before checkout/Add Power; no email entered, no electricity tariff or eligibility confirmed.";
  } finally {
    await ctx.close();
  }
}

export function exactHanergyConnection(data, h) {
  const e = data?.electricity;
  if (e?.icp !== h.ICP) {
    return null;
  }
  if (
    e.isResidential !== true ||
    typeof e.isStandardUsage !== "boolean" ||
    !e.network?.participantId ||
    !e.network?.participantName
  ) {
    throw Error("Incomplete residential connection");
  }
  if (
    ![h.Network.toLowerCase(), h.Network.toLowerCase() + " limited"].includes(
      e.network.participantName.toLowerCase(),
    )
  ) {
    throw Error("ICP network mismatch");
  }
  return e;
}

export async function hanergyICP(page, h) {
  const addr = flatAddress(h.Property);
  if (!addr) {
    throw Error("Unsupported property format for Hanergy ICP");
  }
  const [number, ...words] = addr.search.split(" ");
  const endpoint =
    "https://australia-southeast1-hanergy.cloudfunctions.net/getICPList";
  let wrong = false;
  const lookup = async (town) => {
    const u = new URL(endpoint);
    for (const [k, v] of Object.entries({
      streetName: words.join(" "),
      streetNumber: number,
      suburbOrTown: town,
      region: "Auckland",
    })) {
      u.searchParams.set(k, v);
    }
    const resp = await page.request.get(u.href, { timeout: 5000 });
    if (!resp.ok()) {
      throw Error("ICP directory HTTP " + resp.status());
    }
    const d = await resp.json();
    if (d?.electricity?.icp && d.electricity.icp !== h.ICP) {
      wrong = true;
    }
    return exactHanergyConnection(d, h);
  };
  const postal = await lookup(addr.suburb);
  if (postal) {
    return {
      connection: postal,
      status: " Exact residential ICP matched by public directory.",
    };
  }
  const registry = await registrySuburb(page, h.ICP);
  if (registry.toLowerCase() !== addr.suburb.toLowerCase()) {
    const exact = await lookup(registry);
    if (exact) {
      return {
        connection: exact,
        status:
          " Exact residential ICP matched using verified registry suburb rather than postal suburb. Network " +
          exact.network.participantId +
          "; " +
          (exact.isStandardUsage ? "standard" : "low") +
          " usage class.",
      };
    }
  }
  return {
    connection: null,
    status: wrong
      ? " Address returned a different ICP; exact flat not qualified."
      : " Exact ICP not returned.",
  };
}

export async function enhanceSeven(page, name, r) {
  const c = r.Catalogues[0];

  try {
    if (name === "Hanergy") {
      const h = await config();
      let q;
      try {
        q = await hanergyICP(page, h);
      } catch {
        q = { connection: null, status: " Exact ICP lookup failed." };
      }
      const rates = await liveFreedom(page, h.Network, q.connection);
      c.ConditionalRates.push(...rates);
      c.Status =
        c.Status.replace(
          "Conditional Vector broadband bundle only",
          "Conditional Vector broadband bundle",
        ) +
        " Live residential Freedom catalogue additionally exposes unbundled network-specific rates (see conditional table).";
      c.Status += q.status;
    } else if (name === "Gallagher & Co Consultants") {
      const signup = await go(page, "https://adonisenergy.net/signup");
      if (
        /Request offer\/Application for Service/i.test(signup) &&
        /Recent Electricity Bill/i.test(signup)
      ) {
        c.Status +=
          " Signup is an application requiring a recent bill and ICP, not automated qualification.";
      }
      c.Status += adonisExtras(
        await go(page, "https://adonisenergy.net/broadband"),
      );
    } else if (name === "For Our Good") {
      c.ConditionalRates = await liveNau(page, await config());
      c.Source = "https://check.naumaira.nz/";
      c.Status =
        "Nau Mai Rā trades through For Our Good. Exact ICP serviceable; GST-inclusive rates obtained. Live and published weekly invoice fees agree. " +
        (c.ConditionalRates.every((r) => r.WeeklyInvoiceGSTInclusive)
          ? "The exact serviceable-price card explicitly labels the invoice fee excluding GST; recurring fee converted to GST-inclusive."
          : "Weekly fee uses displayed consumer amount; GST label not established.");
    } else if (name === "Plus Energy") {
      const campaign = await go(page, plusCampaignURL);
      c.Status += " " + parsePlusCampaign(campaign);
      const join = await go(page, "https://communitypower.co.nz/join-now/");
      if (/Attach a recent bill/i.test(join)) {
        c.Status +=
          " Join page requires contact details and invoice upload for bespoke offer.";
      }
    } else if (name === "Switch") {
      const t = await go(page, "https://www.2degrees.nz/power");
      const h = await config(),
        addr = flatAddress(h.Property);
      if (!addr) {
        throw Error("Unsupported property format");
      }
      c.ConditionalRates = await liveSwitchExact(page, h, addr, t);
      c.Status =
        "Exact ICP returned both electricity tariffs via public energy API. Qualified Fibre Starter; published discounts only; no expired electricity discount carried forward. Mandatory broadband; open-term and eligible introductory fibre scenarios modeled when present.";
    }
  } catch (e) {
    console.error(
      name + " follow-up failed: " + String(e.message).split("\n")[0],
    );
    c.Status +=
      " Follow-up source or schema unavailable on this refresh; no extra eligibility asserted.";
  }

  if (
    ["Simply Energy", "Plus Energy", "Gallagher & Co Consultants"].includes(
      name,
    )
  ) {
    try {
      c.Status += await additionalEvidence(page, name);
    } catch {
      c.Status +=
        " Additional fee or terms evidence unavailable on this refresh.";
    }
  }
  return r;
}
