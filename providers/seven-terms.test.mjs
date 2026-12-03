import test from "node:test";
import assert from "node:assert/strict";
import {
  simplySpot,
  plusTerms,
  plusFees,
  adonisFeeDocument,
} from "./seven-terms.mjs";

test("Simply fee is partial, not all-in", () => {
  assert.match(
    simplySpot(
      "(Energy Charges + Spot Fee) x Load. final price at the relevant Grid Exit Point. This is set at 0.7 c/kWh",
    ),
    /0.7c\/kWh/,
  );
  assert.throws(() => simplySpot("0.7 c/kWh"));
});

test("Plus price match is conditional", () => {
  assert.match(
    plusTerms(
      "Our price match (or less) promise is based on standard pricing; reserve the right to decline switching",
    ),
    /A price match and ICP eligibility are not guaranteed/,
  );
  assert.throws(() => plusTerms("guaranteed"));
});

test("Plus dated service fees are GST-converted and kept separate from recurring tariff", () => {
  const text =
    "Additional Service Fees Schedule Note: All fees are exclusive of GST. Reconnection of supply If reconnection can be done remotely $25.00 If a site visit is required $120.00 Disconnection of supply If disconnection can be done remotely $25.00 If a site visit is required $120.00 Special/final read If reading can be done remotely $25.00 If a site visit is required $95.00 Price plan change If price plan change can be done remotely $35.00 If a site visit is required $95.00 Meter configuration change To change your meter configuration $150.00 New connection price from distributor. Certification additional visit required to certify site after energisation $95.00 Installing or changing meter equipment no charge for a new meter installation or for changing your meter when using our preferred meter equipment provider. Meter investigations/test To investigate/test your meter $250.00 Capacity upgrade/downgrade To upgrade/downgrade your capacity $175.00 Site visit For a requested site visit $95.00 Cancelled site visit Where you cancel a pre arranged site visit $95.00 There is no charge for a new meter installation or for changing your meter when using our preferred meter equipment provider. Prices are effective 1 February 2017";
  const fees = plusFees(text);
  assert.match(fees, /remote reconnection \$28\.75/);
  assert.match(fees, /remote disconnection \$28\.75/);
  assert.match(fees, /site-visit reconnection \$138\.00/);
  assert.match(fees, /site-visit disconnection \$138\.00/);
  assert.match(fees, /remote plan change \$40\.25/);
  assert.match(fees, /meter investigation\/test \$287\.50/);
  assert.match(
    fees,
    /Meter installation or changes are free with the preferred provider/,
  );
  assert.match(fees, /These fees are separate from recurring supply charges/);
  assert.throws(() =>
    plusFees(text.replace("1 February 2017", "1 March 2017")),
  );
  assert.throws(() => plusFees("remote $35"));
});

test("changed Adonis PDF requires review", () =>
  assert.throws(() => adonisFeeDocument(Buffer.from("changed")), /changed/));
