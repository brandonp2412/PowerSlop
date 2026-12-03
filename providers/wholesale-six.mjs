// Collect additional public pricing components. Keep partial offers out of the rankings.
export const urls = {
  "Stack Energy": "https://app.cnergy.co.nz/quote",
  PowerHub: "https://www.powerhubgroup.com/powerhub-plans",
  "Power Edge": "https://poweredge.nz/joinnow/",
  "Aotea Energy": "https://www.aoteaenergy.com/power-plan",
  Ecosmart: "https://www.ecosmart.co.nz/legal/rates/",
  "Telnet Energy": "https://energy.telnetnz.co.nz/",
};

export const emi =
  "https://www.emi.ea.govt.nz/Wholesale/Datasets/DispatchAndPricing/FinalEnergyPrices";

const normalize = (t) => t.replace(/\s+/g, " ").trim();

function need(t, re) {
  if (!re.test(t)) {
    throw Error("Source changed: " + re.source);
  }
}

function amount(t, re) {
  const m = t.match(re);
  if (!m) {
    throw Error("Missing fee: " + re.source);
  }
  const n = Number(m[1].replaceAll(",", ""));
  if (!Number.isFinite(n) || n < 0) {
    throw Error("Invalid fee");
  }
  return n;
}

const fee = (Label, Amount, Unit) => ({ Label, Amount, Unit });

const dollars = (t, re) => amount(t, re);

const cents = (t, re) => amount(t, re) / 100;

export function parseHub(text) {
  const t = normalize(text);
  need(
    t,
    /All prices(?: on this page)? (?:include|are inclusive of) GST|charges above include GST|GST-inclusive/i,
  );
  need(t, /Metering \(MEP\) charges - pass-through/i);
  need(t, /Network charges - pass-through/i);
  need(t, /half-hourly wholesale market price|wholesale spot price/i);
  const component = (label, amount, unit) => fee(label, amount, unit);
  const rows = [
    ...[3, 6, 12].flatMap((y) => {
      const line = String(text)
        .split(/\r?\n/)
        .find((x) => new RegExp("^\\s*" + y + " year term -").test(x));
      const amounts = new Map(
        [...String(line ?? "").matchAll(/Cat (\d) \$([\d,.]+)/g)].map((m) => [
          Number(m[1]),
          Number(m[2].replaceAll(",", "")),
        ]),
      );
      return [1, 2, 3, 4, 5].map((category) => {
        const value = amounts.get(category);
        if (!Number.isFinite(value)) {
          throw Error(
            "Missing " + y + " year term Cat " + category + " membership",
          );
        }
        return fee(
          y + "-year Cat " + category + " membership",
          value,
          "upfront",
        );
      });
    }),
    fee("Switch-in", dollars(t, /Switch-in - \$([\d.]+)/i), "upfront"),
    fee(
      "Residential credit check",
      dollars(t, /Credit check, residential - \$([\d.]+)/i),
      "upfront",
    ),
    fee("Billing", dollars(t, /Billing - \$([\d.]+) per month/i), "month"),
    fee(
      "Direct debit",
      dollars(t, /Direct debit from a bank account - \$([\d.]+)/i),
      "payment",
    ),
    fee("Card rate", amount(t, /Visa or Mastercard - ([\d.]+)%/i), "percent"),
    fee(
      "Card minimum",
      dollars(
        t,
        /Visa or Mastercard - [\d.]+% of the payment, minimum \$([\d.]+)/i,
      ),
      "payment",
    ),
    ...(t.match(/Failed payment - \$([\d.]+)/i)
      ? [
          fee(
            "Failed payment",
            dollars(t, /Failed payment - \$([\d.]+)/i),
            "event",
          ),
        ]
      : []),
    fee(
      "Consumption service",
      cents(
        t,
        /(?:PowerHub service fee, consumption - |flat service fee of )([\d.]+) cents per kWh/i,
      ),
      "kWh",
    ),
    fee(
      "Levy",
      cents(
        t,
        /Electricity Authority levy - pass-through, ([\d.]+) cents per kWh/i,
      ),
      "kWh",
    ),
    component("Network charges", null, "pass-through at invoiced rate"),
    component("Metering (MEP)", null, "pass-through at metering provider rate"),
    component(
      "Wholesale energy",
      null,
      "half-hour market price times loss factor",
    ),
    fee(
      "Export deduction",
      Number(t.match(/service fee, feed-in - ([\d.]+)%/i)?.[1] ?? 0),
      "percent",
    ),
    fee(
      "Optional battery",
      dollars(t, /Battery subscription,.+? - \$([\d.]+) per month/i),
      "month",
    ),
    fee(
      "Optional solar (installation excluded)",
      dollars(t, /Ground-mounted solar,.+? - \$([\d,.]+)/i),
      "upfront",
    ),
  ];
  // Current sales page presents the export fee and optional systems outside the fee table.
  if (!rows.find((x) => x.Label === "Export deduction").Amount) {
    const exportPct =
      t.match(
        /and ([\d.]+)% of the GST-inclusive value of electricity fed back/i,
      )?.[1] ?? t.match(/service fee, feed-in - ([\d.]+)%/i)?.[1];
    if (exportPct) {
      rows.find((x) => x.Label === "Export deduction").Amount =
        Number(exportPct);
    }
  }
  return rows;
}

// The provider confirms the exact loss-factor and distributor treatment.
export function parseHubBilling(text) {
  const t = normalize(text);
  need(t, /we apply the factor to the wholesale purchase only/i);
  need(
    t,
    /network charges and the Electricity Authority levy follow your metered kWh/i,
  );
  need(t, /pass these through at the published rate/i);
  need(t, /Vector is the exception and raises it as a distinct charge/i);
  need(t, /meter's daily operating and reading charge/i);
  return "https://www.powerhubgroup.com/billexplainer";
}

export function parseEco(rows, text) {
  const t = normalize(text);
  need(t, /network losses/i);
  need(t, /quote your property/i);
  need(t, /exclude GST/i);
  const specs = [
    ["Low User — service fee", "kWh"],
    ["Low User — daily charge", "day"],
    ["Standard User — service fee", "kWh"],
    ["Standard User — daily charge", "day"],
    ["Metering", "day"],
    ["Regulatory levies", "kWh"],
    ["Network transmission — VECT", "kWh"],
    ["Network transmission — UNET", "kWh"],
  ];
  return specs.map(([label, unit]) => {
    const r = rows.find((r) => r[0] === label);
    if (!r || r.length !== 4) {
      throw Error("Missing " + label);
    }
    if (
      r[2] === "—" &&
      label === "Low User — daily charge" &&
      /no daily charge/i.test(r[3])
    ) {
      return fee(label, 0, unit);
    }
    if (!/^\d+(?:\.\d+)?c$/.test(r[2])) {
      throw Error("Invalid inclusive fee " + label);
    }
    return fee(label, Number(r[2].slice(0, -1)) / 100, unit);
  });
}

export function parseAotea(text) {
  const t = normalize(text);
  need(t, /Once we have installed your AE-1/i);
  need(t, /Lines, metering and levies At cost/i);
  return [
    fee(
      "Minimum battery",
      dollars(t, /Models starting from \$([\d,.]+)/i),
      "upfront",
    ),
    fee(
      "Advertised installation (conditions apply)",
      dollars(t, /installation flat rate \$([\d,.]+)/i),
      "upfront",
    ),
    fee("Power plan", dollars(t, /AE Power Plan \$([\d.]+) a month/i), "month"),
  ];
}

export function parseICP(x, icp) {
  const d = x?.data?.details;
  if (
    x?.success !== true ||
    x.data.icp_number !== icp ||
    !d ||
    !["Network", "PriceCategory", "POC", "MEPidentifier"].every(
      (k) => typeof d[k] === "string" && /^[A-Z0-9_-]+$/.test(d[k]),
    )
  ) {
    throw Error("ICP metadata not verified");
  }
  return {
    Network: d.Network,
    PriceCategory: d.PriceCategory,
    POC: d.POC,
    MEP: d.MEPidentifier,
  };
}

export function parseFinalCSV(csv, poc, date, expected) {
  const lines = csv.trim().split(/\r?\n/);
  if (
    lines.shift() !==
    "TradingDate,TradingPeriod,PointOfConnection,DollarsPerMegawattHour"
  ) {
    throw Error("Unexpected final price schema");
  }
  const rows = new Map();

  for (const line of lines) {
    const [d, p, n, v, ...rest] = line.split(",");
    if (n !== poc) {
      continue;
    }
    const period = Number(p),
      price = Number(v);
    if (
      d !== date ||
      rest.length ||
      !v ||
      !Number.isInteger(period) ||
      period < 1 ||
      period > expected ||
      !Number.isFinite(price) ||
      rows.has(period)
    ) {
      throw Error("Invalid final price record");
    }
    rows.set(period, price);
  }

  if (rows.size !== expected) {
    throw Error("Incomplete final price day");
  }
  return [...rows]
    .sort((a, b) => a[0] - b[0])
    .map(([TradingPeriod, DollarsPerMegawattHour]) => ({
      TradingPeriod,
      DollarsPerMegawattHour,
    }));
}

export function tradingPeriods(date) {
  // NZ DST changes on the first Sunday of April and last Sunday of September.
  const d = new Date(date + "T00:00:00Z");
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== date) {
    throw Error("Invalid date");
  }
  if (d.getUTCDay() === 0 && d.getUTCMonth() === 3 && d.getUTCDate() <= 7) {
    return 50;
  }
  if (d.getUTCDay() === 0 && d.getUTCMonth() === 8 && d.getUTCDate() >= 24) {
    return 46;
  }
  return 48;
}

export function finalLinks(links) {
  return [...new Set(links)]
    .filter(
      (u) =>
        typeof u === "string" &&
        u.startsWith(emi + "/") &&
        /\/\d{8}_FinalEnergyPrices\.csv$/.test(u),
    )
    .sort()
    .reverse();
}

export function capture(name, text, extra = {}) {
  const t = normalize(text),
    base = {
      Retailer: name,
      Source: urls[name],
      Status: "Not ranked",
      Fees: [],
      Note: "",
    };

  switch (name) {
    case "Stack Energy":
      need(
        t,
        /After reviewing your quote request, we will email you an offer/i,
      );
      need(t, /Request a quote/i);
      base.Note =
        "The public quote page requires a review before the retailer emails an offer. No online import tariff was verified. An address match does not confirm ICP acceptance.";
      break;
    case "PowerHub":
      base.Fees = parseHub(text);
      base.Note =
        "Published GST-inclusive components; Cat 1 membership is upfront, not annual; optional battery and solar excluded from base offer. Refundable prudential separate. Metering, network charges, loss treatment, actual half-hours and property acceptance required.";
      break;
    case "Power Edge":
      need(t, /exclusively for owners of solar systems/i);
      need(t, /ICP will attempt to autofill/i);
      base.Note =
        "Solar eligibility unconfirmed; export rates are not import rates. Quote form requires personal details and bill; read-only ICP lookup is separate from offer.";
      break;
    case "Aotea Energy":
      base.Fees = parseAotea(t);
      base.Note =
        "Mandatory AE-1 and installation, subscription plus wholesale pass-through; advertised amounts GST basis not verified here. Battery simulation and actual half-hours required. Public network schedule links available; bill analysis requires upload.";
      base.Schedules = extra.schedules ?? [];
      break;
    case "Ecosmart":
      base.Fees = parseEco(extra.rows ?? [], t);
      base.Source = extra.url ?? base.Source;
      base.Note =
        "Published GST-inclusive components including separate Vector transmission charge. Delivery, the loss factor, actual half-hour data and acceptance still need confirmation. Signup requires email verification, and the customer API requires a key.";
      break;
    case "Telnet Energy": {
      need(t, /Example prices for Auckland \(Vector network\), before GST/i);
      need(t, /Prices shown are before GST/i);
      need(t, /Everyday Anytime/i);
      need(t, /Time of Use Saver/i);
      const cards = extra.cards;
      if (!Array.isArray(cards) || cards.length !== 4) {
        throw Error("Telnet example card set changed");
      }
      const specs = [
        [
          ["Daily charge", /Daily charge\s+\$([\d.]+)\/day/i, "day"],
          ["Anytime usage", /Anytime usage\s+([\d.]+)c\/kWh/i, "kWh"],
        ],
        [
          ["Daily charge", /Daily charge\s+\$([\d.]+)\/day/i, "day"],
          [
            "Daytime usage",
            /Daytime Every day\s+07:00\s*[–-]\s*21:00\s+([\d.]+)c\/kWh/i,
            "kWh",
          ],
          [
            "Night usage",
            /Night Every day\s+21:00\s*[–-]\s*07:00\s+([\d.]+)c\/kWh/i,
            "kWh",
          ],
        ],
        [
          ["Daily charge", /Daily charge\s+\$([\d.]+)\/day/i, "day"],
          ["Anytime usage", /Anytime usage\s+([\d.]+)c\/kWh/i, "kWh"],
        ],
        [
          ["Daily charge", /Daily charge\s+\$([\d.]+)\/day/i, "day"],
          [
            "Daytime usage",
            /Daytime Every day\s+07:00\s*[–-]\s*21:00\s+([\d.]+)c\/kWh/i,
            "kWh",
          ],
          [
            "Night usage",
            /Night Every day\s+21:00\s*[–-]\s*07:00\s+([\d.]+)c\/kWh/i,
            "kWh",
          ],
        ],
      ];
      const userTypes = ["Standard", "Standard", "Low-user", "Low-user"],
        planTypes = ["Anytime", "Time of Use", "Anytime", "Time of Use"];
      base.Fees = specs.flatMap((rows, i) =>
        rows.map(([label, re, unit]) => {
          const value = amount(normalize(cards[i]), re);
          return fee(
            `${userTypes[i]} ${planTypes[i]} ${label}`,
            unit === "kWh" ? value / 100 : value,
            unit,
          );
        }),
      );
      base.Status = "Regional example rates; exact ICP prices vary by address";
      base.Note =
        "First-party Auckland/Vector example rates are parsed from the four public cards (ex GST); exact address prices may vary. The separate assigned-public adapter retains GST-inclusive toggle values and replays these plans against actual half-hour consumption. TOU requires a smart meter; standard/low-user thresholds apply. The numeric page offers no separate weekend rate. Credit-card surcharge and other pass-through/service-fee amounts are not published here.";
      break;
    }
    default:
      throw Error("Unknown retailer");
  }

  return base;
}

// Distributor charges are distinct from the retailer's own transmission allocation.
export function parseVector(pages, category, network, asOf) {
  const head = normalize(pages[0] ?? "");
  const m = head.match(/Effective:\s*(\d{1,2}) April (\d{4})/i);
  if (
    !m ||
    m[1] !== "1" ||
    asOf < m[2] + "-04-01" ||
    asOf >= String(Number(m[2]) + 1) + "-04-01"
  ) {
    throw Error("Vector schedule outside verified pricing year");
  }
  if (
    !/^(?:WR|AR)H[LS][CUD]$/.test(category) ||
    !(
      (network === "UNET" && category.startsWith("WR")) ||
      (network === "VECT" && category.startsWith("AR"))
    )
  ) {
    throw Error("Unsupported residential distribution category");
  }
  const region = network === "UNET" ? "Northern" : "Auckland";
  const page = pages.find((x) =>
    x.includes(
      "Prices for " +
        region +
        " network residential and general Customers (excluding GST)",
    ),
  );
  if (!page) {
    throw Error("Distribution table missing");
  }
  const row = page
    .split("\n")
    .find((x) => x.trim().split(/\s+/).includes(category));
  const values = row?.trim().split(/\s+/).slice(2);
  if (
    !values ||
    values.length !== 5 ||
    !values.slice(0, 4).every((x) => /^\d+\.\d{4}$/.test(x)) ||
    !/^\(\d+\.\d{4}\)$/.test(values[4])
  ) {
    throw Error("Unexpected distribution row");
  }
  const losses = pages.find((x) =>
    x.includes("Electricity Network Loss Factors"),
  );
  const group = losses?.split(region + " Network")[1]?.split("General")[0];
  const code = group?.match(/(VEC[AW]\d)\s+\1\s*$/m)?.[1];
  if (!group?.includes(category) || !code) {
    throw Error("Loss category unverified");
  }
  const factor = losses.match(
    new RegExp("^" + code + "\\s+[\\d.]+%\\s+([\\d.]+)\\s*$", "m"),
  )?.[1];
  if (!factor || Number(factor) < 1) {
    throw Error("Loss factor missing");
  }
  return {
    Category: category,
    Daily: Number(values[0]),
    OffPeak: Number(values[1]),
    Peak: Number(values[2]),
    LossCategory: code,
    LossFactor: Number(factor),
    Effective: m[2] + "-04-01",
  };
}

export function parseAoteaPolicy(text) {
  const t = normalize(text);
  need(t, /distribution.*Transpower \(transmission\)/i);
  need(t, /single low metering charge of/i);
  return [
    fee(
      "Metering (policy; GST unverified)",
      cents(t, /metering charge of ([\d.]+)¢ per day/i),
      "day",
    ),
    fee(
      "Levy (policy; GST unverified)",
      dollars(t, /[Ll]\s*evy of \$([\d.]+) per kWh/i),
      "kWh",
    ),
  ];
}

// Match Aotea's public network flyer to the distributor row. An equal
// row corroborates the distribution charges, not the transmission allocation.
export function parseAoteaDistribution(text, distribution) {
  const t = normalize(text);
  const year = distribution.Effective.slice(0, 4);
  if (
    !t.includes("Effective 1 April " + year) ||
    !/Residential and General Network Rates \(excl\. GST\)/i.test(t)
  ) {
    return null;
  }
  if (!/^(?:WR|AR)H[LS][CUD]$/.test(distribution.Category)) {
    return null;
  }
  const rows = text
    .split("\n")
    .filter((line) => line.trim().endsWith(" " + distribution.Category));
  if (!rows.length) {
    return null;
  }
  if (rows.length !== 1) {
    throw Error("Duplicate Aotea distribution category");
  }
  const row = rows[0]
    .trim()
    .match(
      /(\d+\.\d+)\s+(\d+\.\d+)\s+(\d+\.\d+)\s+[—-]\s+\([\d.]+\)\s+[\d.]+\s+\w+$/,
    );
  if (!row) {
    throw Error("Aotea distribution row changed");
  }
  const [daily, peak, offPeak] = row.slice(1).map(Number);
  return {
    daily,
    peak,
    offPeak,
    agrees:
      Math.abs(daily / 100 - distribution.Daily) < 0.00001 &&
      Math.abs(peak / 100 - distribution.Peak) < 0.00001 &&
      Math.abs(offPeak / 100 - distribution.OffPeak) < 0.00001,
  };
}
