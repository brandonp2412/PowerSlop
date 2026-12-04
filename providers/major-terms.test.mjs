import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTerms, usageMultiplier } from "./major-terms.mjs";

const bundle =
  "Add broadband to your electricity plan and get $25 off your power bill every month for a year ($300 total). Add mobile as well and get another $25 off your power bill every month for a year (that's a total of $600 in credits).";

test("Contact weekday free and cross-midnight night windows", () => {
  const n = parseTerms(
    "Contact Good Nights",
    "Free power from 9pm-midnight, Monday to Friday " + bundle,
  );
  assert.equal(usageMultiplier(n.rules[0], 5, 1260), 0);
  assert.equal(usageMultiplier(n.rules[0], 6, 0), 1);
  assert.equal(usageMultiplier(n.rules[0], 1, 1259), 1);
  assert.equal(n.credits[0].monthly, 25);
  const c = parseTerms(
    "Contact Good Charge",
    "Half price power from 9pm-7am every night " + bundle,
  );
  assert.equal(usageMultiplier(c.rules[0], 0, 0), 0.5);
  assert.equal(usageMultiplier(c.rules[0], 0, 420), 1);
  assert.equal(usageMultiplier(c.rules[0], 6, 1260), 0.5);
});

test("fail closed on altered amounts and unknown schedule", () => {
  assert.throws(() =>
    parseTerms("Contact Good Nights", "Free power anytime " + bundle),
  );
  assert.throws(() =>
    parseTerms("Contact Basic", bundle.replace("$300", "$301")),
  );
});

test("Octopus and Pulse usage windows", () => {
  const o = parseTerms(
    "Octopus Energy",
    "3 free hours* from 11am–2pm every day",
  );
  assert.equal(usageMultiplier(o.rules[0], 2, 660), 0);
  assert.equal(usageMultiplier(o.rules[0], 2, 840), 1);
  const p = parseTerms(
    "Pulse Energy",
    "All power used between midnight Friday and midnight Sunday is half price.",
  );
  assert.equal(usageMultiplier(p.rules[0], 0, 1439), 0.5);
  assert.equal(usageMultiplier(p.rules[0], 1, 0), 1);
});

test("Octopus dedicated plan wording preserves the free lunch schedule", () => {
  const offer = parseTerms(
    "Octopus Energy",
    "3 hours of free power every day from 11am–2pm",
  );
  assert.equal(usageMultiplier(offer.rules[0], 0, 660), 0);
  assert.equal(usageMultiplier(offer.rules[0], 6, 839), 0);
  assert.equal(usageMultiplier(offer.rules[0], 6, 840), 1);
});
