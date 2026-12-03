import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { kiwiRates, kiwiSundayBundle } from "./electric-kiwi.mjs";

const fixture = JSON.parse(
  readFileSync(
    new URL(
      "./assigned-auckland-fixtures/electric-kiwi-rates.json",
      import.meta.url,
    ),
  ),
);

const connection = { icp_identifier: "TEST", we_can_supply: 1 };

const parse = (quote = fixture, free = true) =>
  kiwiRates(quote, connection, "TEST", "2026-12-03", free);

function rate(row, day, hour) {
  const matches = row.Bands.filter(
    (b) => b.Days.includes(day) && b.Start <= hour * 60 && hour * 60 < b.End,
  );
  assert.equal(matches.length, 1);
  return matches[0].Rate;
}

test("Electric Kiwi quotes replay all half-hour bands and a fixed eligible free hour", () => {
  const rows = parse();
  assert.equal(rows.length, 6);
  const everyday = rows.find((r) => r.Name === "Everyday — Standard User");
  assert.equal(everyday.Daily, 2.07);
  assert.equal(rate(everyday, 1, 20), 0.4659);
  assert.equal(rate(everyday, 0, 21), 0);
  const move = rows.find((r) => r.Name === "MoveMaster — Standard User");
  assert.equal(rate(move, 1, 18), 0.539);
  assert.equal(rate(move, 6, 18), 0.4043);
  assert.equal(rate(move, 6, 23), 0.1617);
  assert.ok(
    rows
      .filter((r) => r.Name.startsWith("Sunday Saver"))
      .every((r) => !r.PublishedComplete && r.Restriction),
  );
  assert.ok(parse(fixture, false).every((r) => !r.PublishedComplete));
});

test("Electric Kiwi rejects a missing interval or foreign connection", () => {
  const broken = structuredClone(fixture);
  broken.pricing_plans[0].tou_plus.off_peak.display_text.Weekends =
    "1am-11:59pm";
  assert.throws(() => parse(broken), /Incomplete/);
  assert.throws(
    () => kiwiRates(fixture, connection, "WRONG", "2026-12-03", true),
    /qualify/,
  );
});

test("Sunday Saver extracts the Choice daily charge from the offer terms", () => {
  const mobile =
    "Start each month with 5 GBs of max speed data for $1.30 per day.";
  const terms =
    "Free power Sundays for your first 12 months is available to new Electric Kiwi customers who join on the Sunday Saver power plan. To be eligible for Free power Sundays you must have an active Electric Kiwi Broadband or Mobile service bundled with your Sunday Saver power plan. Your Sunday Saver plan power usage charge for Sundays will move to half price rates.";
  const daily = kiwiSundayBundle(mobile, terms);
  assert.equal(daily, 1.3);
  assert.equal(
    kiwiSundayBundle(mobile, terms.replace("or Mobile", "")),
    undefined,
  );
  const row = kiwiRates(
    fixture,
    connection,
    "TEST",
    "2026-12-03",
    true,
    "250",
    daily,
  ).find((r) => r.Name === "Sunday Saver — Standard User");
  assert.equal(row.IntroBundleDaily, 1.3);
  assert.equal(row.PublishedComplete, false);
  assert.match(row.Note, /advance payment of \$250/);
});
