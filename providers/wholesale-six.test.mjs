import test from "node:test";
import assert from "node:assert/strict";
import {
  parseICP,
  parseFinalCSV,
  tradingPeriods,
  finalLinks,
  parseEco,
  parseHub,
  parseAotea,
  parseVector,
  parseAoteaPolicy,
  emi,
  capture,
  urls,
} from "./wholesale-six.mjs";

test("ICP identity and metadata required", () => {
  const x = {
    success: true,
    data: {
      icp_number: "test",
      details: {
        Network: "UNET",
        PriceCategory: "WRHSC",
        POC: "ALB1101",
        MEPidentifier: "MTRX",
      },
    },
  };
  assert.equal(parseICP(x, "test").POC, "ALB1101");
  assert.throws(() => parseICP(x, "other"));
});

test("only final prices, no duplicate or missing periods, negative wholesale prices valid", () => {
  const h =
    "TradingDate,TradingPeriod,PointOfConnection,DollarsPerMegawattHour\n";
  const row = "2026-11-29,1,ABC1234,-1";
  assert.equal(
    parseFinalCSV(h + row, "ABC1234", "2026-11-29", 1)[0]
      .DollarsPerMegawattHour,
    -1,
  );
  assert.throws(() => parseFinalCSV(h + row, "ABC1234", "2026-11-29", 2));
  assert.throws(() =>
    parseFinalCSV(h + row + "\n" + row, "ABC1234", "2026-11-29", 1),
  );
  assert.deepEqual(
    finalLinks([
      emi + "/20261130_FinalEnergyPrices_I.csv",
      emi + "/20261129_FinalEnergyPrices.csv",
    ]),
    [emi + "/20261129_FinalEnergyPrices.csv"],
  );
});

test("NZ daylight saving trading periods", () => {
  assert.equal(tradingPeriods("2026-04-05"), 50);
  assert.equal(tradingPeriods("2026-09-27"), 46);
  assert.equal(tradingPeriods("2026-11-29"), 48);
});

test("Ecosmart missing fees fail closed", () => {
  assert.throws(() =>
    parseEco([], "exclude GST network losses quote your property"),
  );
});

test("PowerHub incomplete fee schedule fails closed", () => {
  assert.throws(() => parseHub("GST-inclusive Network charges - pass-through"));
});

test("Telnet records first-party Auckland/Vector regional rates separately from exact ICP qualification", () => {
  const cards = [
    "STANDARD USER Everyday Anytime Daily charge $2.66/day Anytime usage 23.2c/kWh",
    "STANDARD USER Time of Use Saver Daily charge $2.95/day Daytime Every day 07:00–21:00 27.3c/kWh Night Every day 21:00–07:00 13.3c/kWh",
    "LOW USER Everyday Anytime Daily charge $1.71/day Anytime usage 27.5c/kWh",
    "LOW USER Time of Use Saver Daily charge $1.71/day Daytime Every day 07:00–21:00 32.9c/kWh Night Every day 21:00–07:00 16.4c/kWh",
  ];
  const page =
    "Example prices for Auckland (Vector network), before GST. Prices shown are before GST. " +
    cards.join(" ");
  const item = capture("Telnet Energy", page, { cards });
  assert.equal(urls["Telnet Energy"], "https://energy.telnetnz.co.nz/");
  assert.equal(
    item.Status,
    "Regional example rates; exact ICP prices vary by address",
  );
  assert.equal(item.Fees.length, 10);
  assert.equal(item.Fees[0].Amount, 2.66);
  assert.ok(Math.abs(item.Fees[1].Amount - 0.232) < 1e-12);
  assert.ok(Math.abs(item.Fees[4].Amount - 0.133) < 1e-12);
  assert.match(item.Note, /TOU requires a smart meter/);
  assert.throws(() =>
    capture("Telnet Energy", page, { cards: cards.slice(1) }),
  );
});

test("PowerHub parses every published Cat 1 to Cat 5 membership term", () => {
  const tiers = [3, 6, 12]
    .map(
      (y) =>
        `${y} year term - ` +
        [1, 2, 3, 4, 5].map((c) => `Cat ${c} $${y * c * 100}.00`).join(" | "),
    )
    .join("\n");
  const t = `All prices on this page include GST Metering (MEP) charges - pass-through Network charges - pass-through half-hourly wholesale market price\n${tiers}\nSwitch-in - $5.75 Credit check, residential - $6.90 Billing - $5.75 per month Direct debit from a bank account - $0.90 Visa or Mastercard - 1.95% of the payment, minimum $0.90 PowerHub service fee, consumption - 2.3 cents per kWh Electricity Authority levy - pass-through, 0.3335 cents per kWh Failed payment - $9.90 service fee, feed-in - 10% Battery subscription, optional - $171.35 per month Ground-mounted solar, optional - $6,325`;
  const rows = parseHub(t);
  assert.equal(rows.filter((x) => /membership/.test(x.Label)).length, 15);
  assert.equal(
    rows.find((x) => x.Label === "12-year Cat 5 membership").Amount,
    6000,
  );
  assert.throws(() => parseHub(t.replace("Cat 5 $6000.00", "Cat X")));
});

test("Aotea mandatory hardware extracted separately", () => {
  const t =
    "Once we have installed your AE-1 Lines, metering and levies At cost Models starting from $10,500, installation flat rate $2,000* AE Power Plan $20 a month";
  assert.deepEqual(
    parseAotea(t).map((f) => f.Amount),
    [10500, 2000, 20],
  );
  assert.throws(() => parseAotea(t.replace("10,500", "unknown")));
});

test("Aotea policy fees retain unverified GST basis and fail closed", () => {
  const t =
    "distribution and Transpower (transmission) single low metering charge of 29¢ per day Levy of $0.0015 per kWh";
  assert.deepEqual(
    parseAoteaPolicy(t).map((f) => f.Amount),
    [0.29, 0.0015],
  );
  assert.throws(() => parseAoteaPolicy(t.replace("29¢", "unknown")));
});

test("Vector tariff and loss factor require exact matching category, network and year", () => {
  const pages = [
    "Effective: 1 April 2026",
    "Prices for Northern network residential and general Customers (excluding GST)\nControlled WRHSC 1.9220 0.0000 0.1047 0.0000 (0.0524)",
    "Electricity Network Loss Factors\nVECW1 6.18% 1.0659\nNorthern Network\nResidential WRHSC, WRHSU\nVECW1 VECW1\nGeneral",
  ];
  const x = parseVector(pages, "WRHSC", "UNET", "2026-12-01");
  assert.equal(x.Daily, 1.922);
  assert.equal(x.Peak, 0.1047);
  assert.equal(x.OffPeak, 0);
  assert.equal(x.LossFactor, 1.0659);
  assert.throws(() => parseVector(pages, "WRHSC", "VECT", "2026-12-01"));
  assert.throws(() => parseVector(pages, "WRHSC", "UNET", "2027-04-01"));
});

import { parseHubBilling } from "./wholesale-six.mjs";

test("PowerHub partial replay requires verified published loss and distribution contract", () => {
  const t =
    "We apply the factor to the wholesale purchase only; network charges and the Electricity Authority levy follow your metered kWh. We pass these through at the published rate. Vector is the exception and raises it as a distinct charge. Your meter's daily operating and reading charge.";
  assert.equal(
    parseHubBilling(t),
    "https://www.powerhubgroup.com/billexplainer",
  );
  assert.throws(() =>
    parseHubBilling(t.replace("wholesale purchase only", "all charges")),
  );
});

import { parseAoteaDistribution } from "./wholesale-six.mjs";

test("Aotea corroborates exact distributor rates without inferring transmission", () => {
  const header =
    "Northland & Upper North Island · Effective 1 April 2026\nResidential and General Network Rates (excl. GST)\n";
  const row = "— TOU Controlled 192.20 10.47 0.00 — (5.24) 0.00 WRHSC";
  const vector = {
    Category: "WRHSC",
    Effective: "2026-04-01",
    Daily: 1.922,
    Peak: 0.1047,
    OffPeak: 0,
  };
  assert.deepEqual(parseAoteaDistribution(header + row, vector), {
    daily: 192.2,
    peak: 10.47,
    offPeak: 0,
    agrees: true,
  });
  assert.equal(
    parseAoteaDistribution(header + row.replace("10.47", "11.50"), vector)
      .agrees,
    false,
  );
  assert.equal(
    parseAoteaDistribution(header + row, {
      ...vector,
      Effective: "2027-04-01",
    }),
    null,
  );
});
