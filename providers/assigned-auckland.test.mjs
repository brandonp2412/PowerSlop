import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  parseDeep,
  parseDeepJoin,
  deepJoinURL,
  parseHanergy,
  parseAdonis,
  parsePowerHub,
  parseSimply,
  parsePlusDonation,
  parsePlusMoveInPlan,
  parsePlusMoveRestriction,
  parsePlusQuoteRequest,
  parsePlusQuoteHelp,
  plusQuoteHelp,
  parsePlusAccountEnquiries,
  plusAccountEnquiries,
  parseStatus,
  sources,
  refreshAssigned,
  simplySpotPricing,
  simplyTransmissionPricing,
  plusTerms,
} from "./assigned-auckland.mjs";
import { plusFees } from "./seven-terms.mjs";
import { parsePlusCampaign } from "./seven-followup.mjs";
import { globugAreaForProperty, globugJoinStatus } from "./direct-browser.mjs";

const fixture = (n) =>
  readFileSync(
    new URL("./assigned-auckland-fixtures/" + n + ".txt", import.meta.url),
    "utf8",
  );

test("exactly ten assigned traders, no overlap with other workstream", () =>
  assert.equal(Object.keys(sources).length, 10));

test("Deep current tariffs include levy and GST, not future or TOU prices", () => {
  const r = parseDeep(fixture("deep"));
  assert.deepEqual(
    r.Rates.map((x) => [x.Daily, x.Flat]),
    [
      [3.1001, 0.3742],
      [2.07, 0.4211],
    ],
  );
  assert.ok(r.Rates.every((x) => x.GSTInclusive));
  assert.match(r.Rates[1].Note, /Apply for this tariff/);
  assert.throws(() =>
    parseDeep(fixture("deep").replaceAll("Incl. GST", "Unknown tax")),
  );
  assert.throws(() =>
    parseDeep(
      fixture("deep").replaceAll("Electricity Authority levy", "Unknown levy"),
    ),
  );
});

test("Deep property eligibility route is an application, never submitted", () => {
  const text =
    "Request to open a Deep Energy account. We will review your request and send a secure link to confirm your supply details and accept our terms. This is not an instant approval. We will contact you before any supply starts.";
  const form = {
    action: "https://www.deepenergy.co.nz/join/?success=1",
    method: "post",
    fields: ["full_name", "email", "phone", "supply_address", "icp", "message"],
  };
  assert.match(
    parseDeepJoin(text, form),
    /We did not submit an application or look up an address/,
  );
  assert.equal(deepJoinURL, "https://www.deepenergy.co.nz/join/");
  assert.throws(() =>
    parseDeepJoin(text, { ...form, fields: ["full_name", "email"] }),
  );
  assert.throws(() =>
    parseDeepJoin(text, { ...form, action: "https://evil.example/join/" }),
  );
});

test("Hanergy GST conversion is correct but bundle is excluded from ranking", () => {
  const r = parseHanergy(fixture("hanergy"));
  assert.equal(r.Rates.length, 0);
  assert.match(r.Catalogues[0].Status, /\$3\.2085\/day, \$0\.2989\/kWh/);
  assert.equal(r.Catalogues[0].ConditionalRates.length, 6);
  assert.deepEqual(
    r.Catalogues[0].ConditionalRates.slice(0, 3).map(
      (x) => x.BroadbandFirstYear,
    ),
    [630, 945, 1155],
  );
  assert.throws(() =>
    parseHanergy(
      fixture("hanergy").replaceAll(
        "First 3 months: $30/month",
        "First 3 months: $31/month",
      ),
    ),
  );
  assert.throws(() =>
    parseHanergy(
      fixture("hanergy").replaceAll("Vector Network Only", "Other network"),
    ),
  );
});

test("Adonis preserves distinct time-of-use rates and separate levy; no fake flat rate", () => {
  const r = parseAdonis(fixture("adonis"));
  assert.equal(r.Rates.length, 0);
  assert.match(r.Catalogues[0].Status, /\$0\.3030 peak \/ \$0\.2660 off-peak/);
  assert.match(r.Catalogues[0].Status, /Location-specific/);
  assert.equal(r.Catalogues[0].ConditionalRates[0].Peak, 0.303);
  assert.match(r.Catalogues[0].ConditionalRates[0].PeakSchedule, /07:00/);
  assert.throws(() =>
    parseAdonis(fixture("adonis").replaceAll("0700 to 1100", "0700 to 1200")),
  );
});

test("PowerHub pass-through, fees and prudential prevent fixed-rate ranking", () => {
  const r = parsePowerHub(fixture("powerhub"));
  assert.equal(r.Rates.length, 0);
  assert.match(
    r.Catalogues[0].Status,
    /2\.3c\/kWh service, \$5\.75\/month billing, \$368 three-year/,
  );
  assert.match(
    r.Catalogues[0].Status,
    /\$0\.9 direct debit or 1\.95% card fee/,
  );
  assert.throws(() =>
    parsePowerHub(
      fixture("powerhub").replace(
        /network, metering and Electricity Authority levy charges/gi,
        "unknown",
      ),
    ),
  );
});

test("Switch mandatory bundle and discount, no standalone eligibility", () => {
  const r = parseStatus("Switch", fixture("switch"));
  assert.equal(r.Rates.length, 0);
  assert.match(r.Catalogues[0].Status, /10%/);
});

test("contact-only providers fail closed on missing evidence", () => {
  assert.match(
    parseStatus("For Our Good", fixture("forourgood")).Catalogues[0].Status,
    /eligibility unknown/,
  );
  assert.match(
    parseStatus("Simply Energy", fixture("simply").split("\n\n")[0])
      .Catalogues[0].Status,
    /unconfirmed/,
  );
  assert.match(
    parseStatus("Plus Energy", fixture("plus")).Catalogues[0].Status,
    /price-match/,
  );
  assert.throws(() => parseStatus("Plus Energy", "random page"));
});

test("Plus Energy separates the included 1c/kWh donation from extra household charges", () => {
  const terms =
    "For residential consumers, 1 cent per kilowatt hour (kWh), for every kWh you consume each month will be donated on your behalf to the Recipient of your choice. Your donation amount of 1 cent per kWh is included within your per kWh electricity charge.";
  const donation = parsePlusDonation(terms);
  assert.equal(donation.Amount, 0.01);
  assert.equal(donation.IncludedInPerKWhRate, true);
  assert.equal(donation.AdditionalBillCharge, false);
  assert.equal(donation.Source, plusTerms);
  const result = parseStatus("Plus Energy", fixture("plus"), { terms });
  assert.equal(result.Rates.length, 0);
  assert.equal(result.Catalogues[0].Components[0].Amount, 0.01);
  assert.match(result.Catalogues[0].Status, /no standard unit\/daily rate/);
  assert.throws(() =>
    parsePlusDonation("The donation amount is included in the charge."),
  );
});

test("Plus Energy move-in plan records published route without inventing numeric rates", () => {
  const terms =
    "<strong>8.2. Our prices for electricity supply to your Premises</strong><br>(a) When you join Community Power our prices to you will be based on a price match (or less).<br>(b) If you are moving into a new premise and don’t have a bill from another Retailer for us to price match (or better) we will place you on a pricing plan which includes your donation component. You will never pay any additional amount.";
  assert.match(
    parsePlusMoveInPlan(
      terms.replace("(b) If", "\n(b) If").replace("don’t have", "don’t\nhave"),
    ),
    /moving into a new premise without a bill.*no daily or unit rate/i,
  );
  assert.throws(
    () =>
      parsePlusMoveInPlan(
        terms.replace(
          "pricing plan which includes your donation component.",
          "pricing plan which includes your donation component at 24c/kWh.",
        ),
      ),
    /tariff amount detected/,
  );
  assert.throws(
    () => parsePlusMoveInPlan("A pricing plan includes a donation component."),
    /Expected source evidence missing/,
  );
});

test("Plus Energy move restriction keeps network and meter change as conditions, not prices", () => {
  const faq =
    "If you move but stay within the same Network Company area and the meter set up is the same as the property you were previously at, then your rates will stay the same. If you move to an area which is supplied by a different Network Company or the meter set up at your new premise is different then your rates may change. This is because each Network Company charges different rates for their services. Contact us via email or phone to let us know your new address and we can confirm whether your rates will change.";
  assert.match(
    parsePlusMoveRestriction(faq),
    /only when both the network area and meter setup remain the same; otherwise rates may change/i,
  );
  assert.throws(
    () => parsePlusMoveRestriction(faq + " New rate 22c/kWh"),
    /contains tariff amounts/,
  );
  assert.throws(
    () => parsePlusMoveRestriction("Rates stay the same."),
    /Expected source evidence missing/,
  );
});

test("Plus separate quote route records its bill/contact gate without producing a price", () => {
  const result = parsePlusQuoteRequest({
    text: "Request a quote. To find out how much of your bill you may donate simply complete the form below and attach a recent bill. You will pay no more than you do today and possibly even less. Your Name (required) Your Email (required) Contact Phone Number (required)",
    fields: [
      { name: "your-name" },
      { name: "your-email" },
      { name: "tel-phone-request" },
      { name: "file-339" },
    ],
  });
  assert.match(result, /requires a name, email address and phone number/);
  assert.match(result, /no price preview/);
  assert.match(result, /We did not submit the form/);
  assert.throws(
    () =>
      parsePlusQuoteRequest({
        text: "Request a quote. To find out how much of your bill you may donate simply complete the form below and attach a recent bill. You will pay no more than you do today. Your Name (required) Your Email (required) Contact Phone Number (required) Rate 21c/kWh.",
        fields: [
          { name: "your-name" },
          { name: "your-email" },
          { name: "tel-phone-request" },
          { name: "file-339" },
        ],
      }),
    /numeric residential price detected/,
  );
  assert.throws(
    () =>
      parsePlusQuoteRequest({
        text: "Request a quote. To find out how much of your bill you may donate simply complete the form below and attach a recent bill. You will pay no more than you do today.",
        fields: [],
      }),
    /contact requirements changed/,
  );
});

test("Plus Auckland quote-help route records the bill requirement without a price preview", () => {
  const text =
    "Request a quote HELP Auckland To find out how much of your bill you may donate simply complete the form below and attach a recent bill. You will pay no more than you do today and possibly even less. Your Name (required) Your Email (required) Contact Phone Number (required) Attach a recent bill here.";
  const fields = [
    { name: "your-name", type: "text" },
    { name: "your-email", type: "email" },
    { name: "tel-phone-request", type: "tel" },
    { name: "file-340", type: "file" },
  ];
  assert.equal(
    plusQuoteHelp,
    "https://communitypower.co.nz/request-a-quote-help/",
  );
  assert.match(
    parsePlusQuoteHelp({ text, fields }),
    /requires a name, email address, phone number and recent bill/,
  );
  assert.match(parsePlusQuoteHelp({ text, fields }), /no price preview/);
  assert.throws(
    () => parsePlusQuoteHelp({ text: text + " Rate 22c/kWh", fields }),
    /numeric residential price detected/,
  );
  assert.throws(
    () => parsePlusQuoteHelp({ text, fields: fields.slice(0, 3) }),
    /bill attachment field changed/,
  );
});

test("Plus account-enquiry route remains contact-only and fails closed if rates appear", () => {
  const text =
    "Account Enquiries\nCustomer Service and Account Enquiries\nEmail: support@communitypower.co.nz or complete the form below.\nYour Network Company is responsible for the delivery of electricity to your home/premise.";
  assert.equal(
    plusAccountEnquiries,
    "https://communitypower.co.nz/account-enquiries/",
  );
  assert.match(
    parsePlusAccountEnquiries({
      text,
      fields: ["your-name", "your-email", "your-subject", "your-message"],
    }),
    /general support form.*no recurring rates/,
  );
  assert.throws(
    () =>
      parsePlusAccountEnquiries({
        text: text + " Daily charge $1.23/day",
        fields: ["your-name", "your-email", "your-message"],
      }),
    /Numeric Plus rate appeared/,
  );
  assert.throws(
    () =>
      parsePlusAccountEnquiries({ text, fields: ["name", "email", "message"] }),
    /form fields changed/,
  );
});

test("Plus campaign page keeps bill-based price match conditional and fails closed if rates appear", () => {
  const text =
    "Pay the same you pay now (or less). Simply click here to Request a quote to find out how much your donation would be. Have a copy of a recent electricity bill handy, you will need to attach this.";
  assert.match(
    parsePlusCampaign(text),
    /conditional promise to match or beat your current price/,
  );
  assert.throws(
    () => parsePlusCampaign(text + " Rate $2.50/day and 20c/kWh."),
    /numeric prices/,
  );
  assert.throws(
    () => parsePlusCampaign("Contact us for electricity."),
    /route changed/,
  );
});

test("Plus ancillary schedule keeps each dated GST-exclusive fee in its own category", () => {
  const fees = `All fees are exclusive of GST. Prices are effective 1 February 2017 and subject to change.
 Reconnection of supply if reconnection can be done remotely $25 if a site visit is required $120
 Disconnection of supply if disconnection can be done remotely $25 if a site visit is required $120
 Special/final read if reading can be done remotely $25 if a site visit is required $95
 Price plan change if price plan change can be done remotely $35 if a site visit is required $95
 Meter configuration change to change your meter configuration $150
 New connection price from distributor. Certification additional visit required to certify site after energisation $95
 Installing or changing meter equipment no charge for a new meter installation or for changing your meter when using our preferred meter equipment provider
 Meter investigations/test to investigate/test your meter $250
 Capacity upgrade/downgrade to upgrade/downgrade your capacity $175
 Site visit for a requested site visit $95
 Cancelled site visit where you cancel a pre arranged site visit $95
 Rural and Remote Locations additional travel charges may apply.`;
  const result = plusFees(fees);
  for (const expected of [
    "$28.75",
    "$138.00",
    "$109.25",
    "$40.25",
    "$172.50",
    "$287.50",
    "$201.25",
  ]) {
    assert.ok(result.includes(expected), expected);
  }
  assert.match(
    result,
    /remote disconnection \$28\.75; site-visit disconnection \$138\.00/,
  );
  assert.match(result, /site-visit plan change \$109\.25/);
  assert.match(result, /site-visit special\/final read \$109\.25/);
  assert.match(result, /certification visit \$109\.25/);
});

test("Simply spot fee and half-hour GXP formula are captured as non-comparable components", () => {
  const [supply, spot] = fixture("simply").split("\n\n");
  const vectorNetwork = `VECT & UNET Vector Networks 7.8% Transmission charges Vector has split Transmission charges from its Lines charges. This means, rather than being bundled with other charges, Transmission Charges appear as a separate line item on your bill. We have used forecasted demand to apportion Vector's Transmission Charges and from 1 April 2026 this rate will change to $0.0286/kWh from the current $0.0289/kWh. We've calculated this using the annual Transmission charge Vector has allocated to us and divided it by the forecasted electricity consumption for our customers from 1 April 2026 to 31 March 2027. This enables us to create a single $/kWh value and to carry out a wash-up at the end of the year. Vector will also calculate a wash up before September 2027.`;
  const r = parseSimply(supply, spot, vectorNetwork);
  assert.equal(r.Rates.length, 0);
  assert.ok(Math.abs(r.Catalogues[0].Components[0].Amount - 0.007) < 1e-12);
  assert.equal(
    r.Catalogues[0].Components[1].Label,
    "Vector transmission pass-through",
  );
  assert.equal(r.Catalogues[0].Components[1].Amount, 0.0286);
  assert.equal(r.Catalogues[0].Components[1].TaxBasis, "unverified");
  assert.equal(r.Catalogues[0].Components[1].EffectiveFrom, "2026-04-01");
  assert.equal(r.Catalogues[0].Components[0].TaxBasis, "unverified");
  assert.match(r.Catalogues[0].Status, /commercial and industrial/);
  assert.match(r.Catalogues[0].Status, /not a complete household tariff/);
  assert.equal(
    simplySpotPricing,
    "https://simplyenergy.co.nz/help-and-support/spot-pricing/",
  );
  assert.ok(
    Math.abs(
      parseSimply(supply, spot.replace("0.7 c/kWh", "0.9 c/kWh"), vectorNetwork)
        .Catalogues[0].Components[0].Amount - 0.009,
    ) < 1e-12,
  );
  assert.equal(
    simplyTransmissionPricing,
    "https://simplyenergy.co.nz/price-change-notification-april-2026/",
  );
  assert.throws(() =>
    parseSimply(
      supply,
      spot.replace(
        "final price at the relevant Grid Exit Point",
        "wholesale area price at",
      ),
    ),
  );
  assert.equal(
    parseSimply(
      supply,
      spot,
      vectorNetwork.replace("$0.0286/kWh", "$0.0290/kWh"),
    ).Catalogues[0].Components[1].Amount,
    0.029,
  );
});

test("Glo-Bug area is matched from configured postcode and current join pause is explicit", () => {
  const area = globugAreaForProperty("private address 0622");
  assert.equal(area.name, "Auckland North/West");
  assert.match(area.evidence, /nzpost\.co\.nz/);
  assert.throws(() => globugAreaForProperty("private address 9999"));
  assert.match(
    globugJoinStatus(
      "We are temporarily pausing GLOBUG joins and new applications.",
    ),
    /temporarily paused/,
  );
  assert.throws(() => globugJoinStatus("Join now"));
});

test("failed live requests preserve other workstream and never keep stale assigned rates", async () => {
  const direct = {
    Rates: [{ Retailer: "Other" }, { Retailer: "Deep Energy" }],
    Catalogues: [{ Retailer: "Other" }, { Retailer: "Wise Prepay Energy" }],
  };
  await refreshAssigned(
    {
      goto: async () => {
        throw Error("ERR_CONNECTION_REFUSED");
      },
    },
    direct,
  );
  assert.deepEqual(direct.Rates, [{ Retailer: "Other" }]);
  assert.equal(direct.Catalogues.length, 11);
  assert.match(
    direct.Catalogues.find((x) => x.Retailer === "Stack Energy").Status,
    /unreachable/,
  );
});

test("Stack uses current C+nergy quote evidence, not the retired website", () => {
  const r = parseStatus(
    "Stack Energy",
    "One invoice is all it takes for a quick, easy quote. Sign upwith an address",
  );
  assert.equal(r.Rates.length, 0);
  assert.equal(r.Catalogues[0].Source, "https://cnergy.co.nz/");
  assert.match(r.Catalogues[0].Status, /invoice-based quote/);
  assert.throws(() => parseStatus("Stack Energy", "Unrelated website"));
});
