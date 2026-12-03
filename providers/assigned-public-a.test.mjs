import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  adonisPublicRates,
  parseAdonisFeeSchedule,
  captureAssignedPublic,
  capturePulse,
  parsePulseElectricityChangeNotice,
  parsePulseSeptemberRateNotice,
  parsePulseSelectraReference,
  parsePulseKiwiSwitchReference,
  parsePulsePowerCompareReference,
  parsePulsePricePromiseSchedule,
  capturePowerEdge,
  parsePowerEdgeFeeSchedule,
  parsePowerEdgePublicContract,
  parsePowerEdgeSolarOffer,
  assignedPublicSources,
  parseCnergyPublicClient,
  parseCnergyPublicRates,
  captureStackRates,
  parseAoteaNetworkSchedules,
  parseVectorTransmissionSchedule,
  parseIntellihubMeteringSupport,
  parseAoteaBillingFAQ,
  parseAoteaApiAccessDocs,
  parseAoteaHardwareOptions,
  captureTelnetPublicPricing,
  parseTelnetPublicPricing,
  extractPowerHubFaqAnswers,
  capturePowerHub,
  parsePowerHubMembershipGuidance,
  parseRateGateAucklandBillBenchmarks,
} from "./assigned-public-a.mjs";

const powerEdgeFeeText = `The following service fees will apply to the below additional services:
Bond (minimum charge where applicable)
Residential $150
Business $500
New connection
Each new installation control point (where applicable) up to $250
Temporary builder’s supply $75
Special meter read
Including check or final read $35
On-site investigation $150
Fault visit (if a fault proves NOT to be a supply or metering problem)
Same business day services, call received by 4pm $150
Weekends, public holidays and after hours (4pm – 7am) $200
Non-urgent service $100
Reconnection or disconnection (per visit)
Smart meter remote connection/disconnection $50
Same business day service, call received by 4pm $150
Next business day service, call received by 4pm prior business day $100
Weekends, public holidays and after hours (4pm to 7am) $200
Special disconnection fee (access problems) $150
Temporary disconnection for safety (business day) $150
Disconnection for non-payment $150
Metering fees
(fees do not include the cost of related work by an electrician)
Metering change (where site visit needed, such as a meter change) Electricity $150
Upgrade to Import-Export Meter ($150 in case of switching out within less than 6 months) FREE
Total disconnection (including meter removal) $150
Meter relocation $190
Meter test
Per meter tested, applies if meter proves to be accurate $200
Electricity PrePower meter (subject to availability)
Install or remove PrePower meter $140
Clear balance $120
Install or remove keypad $130
PrePower to post pay (or reverse) $120
Electricity Smart meter installation
Install $190
Administration
Dishonoured payment $25
Late Payment Interest 2% per month
Paper bill / Non Direct Debit customer $10
Debt management fee $25
Debt site visit $90
Debt collection costs All costs
Cancellation fee (when a request for work is cancelled before it is performed or you cannot be contacted as requested) $40
Incomplete service fee (If you fail to meet an arranged appointment or provide access) $65
Contract breaking fees (applicable for 24 months only) $150
We may pass on fees or charges from regulatory agencies, the network operator (as defined in the general terms and conditions), the meter owner, or other third party, that relate to the supply of energy or other services to you.
Special fees may apply for other services.
All fees include GST.`;

test("Adonis current public Auckland cards retain daily, usage, levy, schedule and future export separately", () => {
  const r = adonisPublicRates(
    readFileSync(
      new URL("./assigned-auckland-fixtures/adonis.txt", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(
    r.rates.map((x) => [x.Daily, x.Peak, x.OffPeak]),
    [
      [2.35, 0.303, 0.266],
      [3.55, 0.324, 0.266],
      [2.35, 0.351, 0.351],
    ],
  );
  assert.match(r.rates[0].PeakSchedule, /0700 to 1100/);
  assert.equal(r.rates[0].WeekendSchedule, "All Times");
  assert.equal(r.notYetAvailableExportRate, -0.12);
  assert.throws(() =>
    adonisPublicRates(
      readFileSync(
        new URL("./assigned-auckland-fixtures/adonis.txt", import.meta.url),
        "utf8",
      ).replaceAll("$0.0020", "unknown"),
    ),
  );
});

test("assigned public scraping distinguishes Pulse partial published offer from quote-only tariffs", () => {
  const pulse = captureAssignedPublic(
    "Pulse Energy Alliance",
    "Anytime Plan. Power Shift Plan. Half price weekends.",
    {
      promoText:
        "GET $180 OFF YOUR FIRST BILL. New residential electricity customers.",
    },
  );
  assert.equal(pulse.Status, "scraped");
  assert.equal(pulse.partial_components.signup_credit_nzd, 180);
  const stack = captureAssignedPublic(
    "Stack Energy",
    "One invoice makes a quick, easy quote. After reviewing your quote request, we will email you an offer.",
  );
  assert.equal(stack.Status, "no_public_tariff");
  assert.ok(stack.Note.length >= 100);
  assert.ok(
    assignedPublicSources["Power Edge"].includes(
      "https://poweredge.nz/joinnow/",
    ),
  );
  assert.ok(
    assignedPublicSources["Pulse Energy Alliance"].includes(
      "https://signup.pulseenergy.co.nz/home/getDataFromBackend",
    ),
  );
  assert.ok(
    assignedPublicSources["Power Edge"].includes("https://poweredge.nz/tc/"),
  );
  assert.ok(
    assignedPublicSources["Telnet Energy"].some((x) =>
      x.includes("/wp-json/wp/v2/search"),
    ),
  );
});

test("Pulse captures Power Shift time windows and smart-meter qualification while keeping unknown rates unpriced", () => {
  const result = capturePulse(
    "Anytime Plan. Power Shift Plan. Half price weekends.",
    "GET $180 OFF YOUR FIRST BILL",
    [],
    "Public ICP price preview returned no rates",
    "Peak 7am - 11am and 5pm - 9pm. Off-Peak 11am - 5pm and 9pm - 11pm. Night 11pm - 7am. Eligible, and actively communicating electricity smart meter.",
    "Half Price Weekends: Saturday 12am - Sunday 11:59pm.",
    "Pricing Plan Change (one free change per annum) $15.00",
    "To see what your electricity rates would be, please leave your details below and our team will be in touch. Name Phone Email",
  );
  assert.equal(
    result.partial_components.power_shift_peak_hours,
    "07:00–11:00 and 17:00–21:00",
  );
  assert.equal(
    result.partial_components.power_shift_night_hours,
    "23:00–07:00",
  );
  assert.equal(
    result.partial_components.weekend_discount_period,
    "Saturday 00:00 through Sunday 23:59 at half price (current Help Centre definition)",
  );
  assert.equal(result.service_fees[0].amount, 15);
  assert.ok(result.service_fees[0].first_per_year_free);
  assert.match(result.public_rate_contact_flow, /name, phone and email/);
  assert.equal(
    result.partial_components.unit_rates_and_discounted_amounts_published,
    false,
  );
  assert.ok(
    assignedPublicSources["Pulse Energy Alliance"].includes(
      "https://pulseenergy.co.nz/power-shift-plan/",
    ),
  );
});

test("Pulse published prices still refresh when its optional ICP preview UI fails selector automation", () => {
  const result = capturePulse(
    "Anytime Plan. Power Shift Plan. Half price weekends.",
    "GET $180 OFF YOUR FIRST BILL",
    [],
    {
      status: "automation_unavailable",
      reason: "Patchright selector engine TypeError in preview UI",
    },
    "Peak 7am - 11am and 5pm - 9pm. Off-Peak 11am - 5pm and 9pm - 11pm. Night 11pm - 7am. Eligible, and actively communicating electricity smart meter.",
  );
  assert.equal(result.Status, "scraped");
  assert.match(result.rate_preview_result, /was not verified/);
  assert.equal(
    result.partial_components.unit_rates_and_discounted_amounts_published,
    false,
  );
  assert.throws(() =>
    capturePulse(
      "Anytime Plan. Power Shift Plan. Half price weekends.",
      "GET $180 OFF YOUR FIRST BILL",
      [],
      "unexpected numeric quote response",
      "Peak 7am - 11am and 5pm - 9pm. Off-Peak 11am - 5pm and 9pm - 11pm. Night 11pm - 7am. Eligible, and actively communicating electricity smart meter.",
    ),
  );
});

test("Pulse Price Promise official schedule captures discount duration and included charges without numeric rates", () => {
  const text =
    "Product Schedule for Pulse Energy Price Promise. Price Promise refers to any discount that was given at the time of sign up. Discounts apply to your account for 12 months from the date you sign up. If you have been offered this, it will appear as a discount on your bill each month. This discount is non transferrable to other properties, accounts, or networks. Your Energy rates include Delivery Charges, Network Services, Metering, Billing and the Electricity Authority Levy. Pulse Energy seeks to pass through Network Service Charges in accordance with Our Standard Terms. Late Payment Fee of $10 will apply if invoice not paid within 10 days after due date.";
  const r = parsePulsePricePromiseSchedule(text);
  assert.equal(r.source, assignedPublicSources["Pulse Energy Alliance"][18]);
  assert.equal(r.numeric_energy_rates_published, false);
  assert.equal(r.signup_discount.duration_months, 12);
  assert.equal(r.signup_discount.applies_monthly_to_account, true);
  assert.equal(r.signup_discount.nontransferable, true);
  assert.deepEqual(r.included_components, [
    "Delivery Charges",
    "Network Services",
    "Metering",
    "Billing",
    "Electricity Authority Levy",
  ]);
  assert.equal(r.late_payment_fee_nzd, 10);
  assert.throws(() =>
    parsePulsePricePromiseSchedule(
      text.replace(
        "Delivery Charges, Network Services",
        "Delivery Charges only",
      ),
    ),
  );
  assert.ok(
    assignedPublicSources["Pulse Energy Alliance"].includes(
      "https://www.pulseenergy.co.nz/assets/pulse-energy/terms-and-conditions/2026/Pulse-Energy-Terms-and-Conditions-Price-Promise-Product-Schedule-260301-v2.pdf",
    ),
  );
});

test("Pulse captures further electricity fee rows from its current public fee schedule", () => {
  const rows = [
    ["Special or Final Read", "$30.00"],
    ["Customer Site Visit", "$80.00"],
    ["Physical Bill Delivery Fee", "$2.50"],
    ["COV (Certificate of Verification)", "$170.00"],
    ["Credit card surcharge (Mastercard/Visa)", "1.0% of payment"],
    ["Gas Same Day Reconnection", "$175.00"],
  ];
  const r = capturePulse(
    "Anytime Plan. Power Shift Plan. Half price weekends.",
    "GET $180 OFF YOUR FIRST BILL",
    rows,
    "Public ICP price preview returned no rates",
    "Peak 7am - 11am and 5pm - 9pm. Off-Peak 11am - 5pm and 9pm - 11pm. Night 11pm - 7am. Eligible, and actively communicating electricity smart meter.",
  );
  assert.deepEqual(
    r.service_fees.map((x) => [x.label, x.amount]),
    rows.slice(0, 5),
  );
  assert.ok(
    r.service_fees.every((x) => x.optional_or_event_based && x.gstInclusive),
  );
});

test("Pulse current schedule retains quoted electricity safety and lost-asset fees", () => {
  const rows = [
    [
      "Safety Reconnection and Disconnection (based on the network)",
      "As quoted",
    ],
    ["Lost Asset Fee", "As quoted"],
    ["Gas Same Day Reconnection", "$175.00"],
  ];
  const r = capturePulse(
    "Anytime Plan. Power Shift Plan. Half price weekends.",
    "GET $180 OFF YOUR FIRST BILL",
    rows,
    "Public ICP price preview returned no rates",
    "Peak 7am - 11am and 5pm - 9pm. Off-Peak 11am - 5pm and 9pm - 11pm. Night 11pm - 7am. Eligible, and actively communicating electricity smart meter.",
  );
  assert.deepEqual(
    r.service_fees.map((x) => [x.label, x.amount]),
    rows.slice(0, 2),
  );
  assert.ok(
    r.service_fees.every(
      (x) =>
        x.gstInclusive &&
        x.source === assignedPublicSources["Pulse Energy Alliance"][4],
    ),
  );
});

test("Pulse retains the newly published new-customer and property eligibility restrictions", () => {
  const help =
    "To be eligible for the Power Shift plan you must have an eligible, and actively communicating, electricity smart meter; be a new residential customer of Pulse Energy; be supplied electricity by Pulse Energy at your primary residence; satisfy our credit checking criteria; and be on a standard, single-phase residential connection and not on a private network.";
  const result = capturePulse(
    "Anytime Plan. Power Shift Plan. Half price weekends.",
    "GET $180 OFF YOUR FIRST BILL",
    [],
    "Public ICP price preview returned no rates",
    "Peak 7am - 11am and 5pm - 9pm. Off-Peak 11am - 5pm and 9pm - 11pm. Night 11pm - 7am. Eligible, and actively communicating electricity smart meter.",
    "Half Price Weekends: Saturday 12am - Sunday 11:59pm.",
    "",
    "",
    "",
    "",
    "",
    null,
    help,
  );
  const evidence = result.partial_components.power_shift_current_eligibility;
  assert.equal(
    evidence.source,
    "https://help.pulseenergy.co.nz/hc/en-us/articles/40418919669401-Can-I-go-on-the-Power-Shift-plan",
  );
  assert.equal(evidence.eligibility_not_independently_verified, true);
  assert.ok(evidence.requirements.includes("New residential Pulse customer"));
  assert.ok(
    evidence.requirements.includes("Satisfy Pulse credit-check criteria"),
  );
  assert.throws(() =>
    capturePulse(
      "Anytime Plan. Power Shift Plan. Half price weekends.",
      "GET $180 OFF YOUR FIRST BILL",
      [],
      "Public ICP price preview returned no rates",
      "Peak 7am - 11am and 5pm - 9pm. Off-Peak 11am - 5pm and 9pm - 11pm. Night 11pm - 7am. Eligible, and actively communicating electricity smart meter.",
      "",
      "",
      "",
      "",
      "",
      "",
      null,
      help.replace("new residential customer", "residential customer"),
    ),
  );
});

test("Pulse retains the live account-price notice without treating it as a numeric tariff", () => {
  const notice =
    "On 1 October 2026, your natural gas rates will change. To see the new rates enter your Account Number. There are no changes to your current electricity rates. New rates apply to your natural gas rates only. Prices exclude GST.";
  const r = capturePulse(
    "Anytime Plan. Power Shift Plan. Half price weekends.",
    "GET $180 OFF YOUR FIRST BILL",
    [],
    "Public ICP price preview returned no rates",
    "Peak 7am - 11am and 5pm - 9pm. Off-Peak 11am - 5pm and 9pm - 11pm. Night 11pm - 7am. Eligible, and actively communicating electricity smart meter.",
    "",
    "",
    "",
    "",
    "",
    "",
    null,
    "",
    notice,
  );
  assert.deepEqual(r.partial_components.account_price_page_notice, {
    source: "https://pulseenergy.co.nz/price-info/",
    displayed_notice:
      "The page says there are no changes to current electricity rates and that new rates apply to natural gas only.",
    notice_effective_date: "2026-10-01",
    tax_basis: "Page states prices exclude GST.",
    exact_rates_require_account_number: true,
    numeric_electricity_rates_public: false,
  });
  assert.equal(
    r.partial_components.unit_rates_and_discounted_amounts_published,
    false,
  );
  assert.throws(() =>
    capturePulse(
      "Anytime Plan. Power Shift Plan. Half price weekends.",
      "GET $180 OFF YOUR FIRST BILL",
      [],
      "Public ICP price preview returned no rates",
      "Peak 7am - 11am and 5pm - 9pm. Off-Peak 11am - 5pm and 9pm - 11pm. Night 11pm - 7am. Eligible, and actively communicating electricity smart meter.",
      "",
      "",
      "",
      "",
      "",
      "",
      null,
      "",
      notice.replace("Prices exclude GST", "Prices include GST"),
    ),
  );
});

test("Pulse April 2026 electricity price-change notice is recorded without fabricating rates", () => {
  const notice =
    "On 1 April 2026, your electricity rates will change. If you have broadband with us, your plan will also increase from 1 April 2026. From 1 March , you can view your new rates online by visiting our Price Plan webpage and entering your Account Number. There will be no changes to our Natural Gas or LPG rates at this time.";
  const parsed = parsePulseElectricityChangeNotice(notice);
  assert.equal(
    parsed.source,
    "https://help.pulseenergy.co.nz/hc/en-us/articles/54607622761113-1-April-2026-Price-Change",
  );
  assert.equal(parsed.effective_date, "2026-04-01");
  assert.equal(parsed.new_rates_visible_from, "2026-03-01");
  assert.equal(parsed.numeric_tariff_published, false);
  assert.throws(() =>
    parsePulseElectricityChangeNotice(
      notice.replace(
        "electricity rates will change",
        "electricity rates will change to 30c/kWh",
      ),
    ),
  );
  const captured = capturePulse(
    "Anytime Plan. Power Shift Plan. Half price weekends.",
    "GET $180 OFF YOUR FIRST BILL",
    [],
    "Public ICP price preview returned no rates",
    "Peak 7am - 11am and 5pm - 9pm. Off-Peak 11am - 5pm and 9pm - 11pm. Night 11pm - 7am. Eligible, and actively communicating electricity smart meter.",
    "",
    "",
    "",
    "",
    "",
    "",
    null,
    "",
    "",
    "",
    "",
    "",
    notice,
    "Power Compare secondary reference did not render in the anonymous refresh tab.",
  );
  assert.equal(
    captured.partial_components.electricity_price_change_notice
      .numeric_tariff_published,
    false,
  );
  assert.ok(
    assignedPublicSources["Pulse Energy Alliance"].includes(parsed.source),
  );
  assert.equal(
    captured.partial_components.power_compare_reference_status.status,
    "temporarily_unavailable",
  );
  assert.equal(captured.partial_components.power_compare_reference, undefined);
});

test("Pulse September rate notice preserves the account-number route without inventing tariff values", () => {
  const text =
    "From 1 September 2026, you'll be able to view your new rates by visiting pulseenergy.co.nz/price-info and entering your Account Number.";
  const r = parsePulseSeptemberRateNotice(text);
  assert.equal(r.rates_viewable_from, "2026-09-01");
  assert.equal(r.requires_existing_account_number, true);
  assert.equal(r.numeric_rates_in_notice, false);
  assert.ok(
    assignedPublicSources["Pulse Energy Alliance"].includes(
      "https://help.pulseenergy.co.nz/hc/en-us/articles/60825756711833-How-much-will-my-rates-increase-by",
    ),
  );
  assert.throws(() =>
    parsePulseSeptemberRateNotice(text + " The new daily price is $3.20."),
  );
});

test("Pulse Power Shift product schedule normalizes current eligibility and component terms without inventing rates", () => {
  const schedule =
    "Eligibility: have an eligible, and actively communicating, electricity smart meter. be supplied electricity by Pulse Energy at your primary residence. Customers who have an operational export meter are not eligible. Rates: Your Energy rates include Delivery Charges, Network Services, Metering, Billing and Administration Charges and the Electricity Authority Levy. Fair Use: If your weekend consumption is over 50% of your total consumption, we may move you to an alternative plan with 30 days notice. Pulse relies on send us actual read data every 30 minutes. Missing data for 3 or more continuous days may move the customer to a Standard plan.";
  const result = capturePulse(
    "Anytime Plan. Power Shift Plan. Half price weekends.",
    "GET $180 OFF YOUR FIRST BILL",
    [],
    "Public ICP price preview returned no rates",
    "Peak 7am - 11am and 5pm - 9pm. Off-Peak 11am - 5pm and 9pm - 11pm. Night 11pm - 7am. Eligible, and actively communicating electricity smart meter.",
    "Half Price Weekends: Saturday 12am - Sunday 11:59pm.",
    "",
    "",
    schedule,
    "Enter your address below to view what your rates would be on the Power Shift plan. If you’d like to change your plan, complete your contact details on the form.",
  );
  assert.equal(
    result.partial_components.power_shift_product_schedule
      .numeric_rates_published,
    false,
  );
  assert.equal(
    result.partial_components.power_shift_product_schedule.daily_charge_weekend,
    "Standard daily charge applies during weekend discount period.",
  );
  assert.equal(
    result.partial_components.power_shift_product_schedule.included_components
      .length,
    6,
  );
  assert.ok(
    result.partial_components.power_shift_product_schedule.eligibility.includes(
      "Operational export meter makes the customer ineligible",
    ),
  );
  assert.equal(
    result.partial_components.power_shift_product_schedule.document_version,
    "251118",
  );
  assert.match(
    result.partial_components.power_shift_product_schedule.meter_data_condition,
    /3 or more continuous days/,
  );
  assert.match(
    result.partial_components.power_shift_product_schedule.weekend_usage_rates,
    /midnight Friday to midnight Sunday/,
  );
  assert.match(
    result.partial_components.power_shift_product_schedule.fair_use,
    /30 days notice/,
  );
  assert.equal(
    result.partial_components.power_shift_address_quote.rates_returned,
    false,
  );
  assert.match(
    result.partial_components.power_shift_address_quote
      .configured_property_lookup_result,
    /OpenJev filled the ordinary address field[\s\S]*getICPFromEMI[\s\S]*HTTP 503/,
  );
  assert.ok(
    assignedPublicSources["Pulse Energy Alliance"].includes(
      "https://pulseenergy.co.nz/power-shift-rates/",
    ),
  );
  assert.ok(
    assignedPublicSources["Pulse Energy Alliance"].includes(
      "https://pulseenergy.co.nz/assets/pulse-energy/terms-and-conditions/2025/Pulse-Energy-Power-Shift-Product-Schedule-251118.pdf",
    ),
  );
  assert.throws(() =>
    capturePulse(
      "Anytime Plan. Power Shift Plan. Half price weekends.",
      "GET $180 OFF YOUR FIRST BILL",
      [],
      "Public ICP price preview returned no rates",
      "Peak 7am - 11am and 5pm - 9pm. Off-Peak 11am - 5pm and 9pm - 11pm. Night 11pm - 7am. Eligible, and actively communicating electricity smart meter.",
      "Half Price Weekends: Saturday 12am - Sunday 11:59pm.",
      "",
      "",
      "numeric price added",
    ),
  );
});

test("Pulse third-party Auckland rate card is parsed only as a dated comparable reference", () => {
  const text =
    "Power Shift Plan Low User Uncontrolled · Power Shift $3,264/year Daily 207.00c Weekdays - peak 50.65c Weekdays - off-peak 40.60c Weekdays - night 34.17c Power Shift Plan Uncontrolled · Power Shift +$54 $3,318/year Daily 322.00c Weekdays - peak 44.59c Weekdays - off-peak 34.50c Weekdays - night 28.05c Anytime Plan $3,711/year";
  const r = parsePulseSelectraReference(
    text,
    "2026-10-13",
    "2026-12-03T00:00:00Z",
  );
  assert.equal(r.daily_nzd_per_day, 3.22);
  assert.equal(r.weekday_peak_nzd_per_kwh, 0.4459);
  assert.equal(r.weekday_off_peak_nzd_per_kwh, 0.345);
  assert.equal(r.weekday_night_nzd_per_kwh, 0.2805);
  assert.equal(r.typical_annual_price_nzd, 3318);
  assert.equal(r.typical_annual_usage_kwh, 7000);
  assert.equal(r.page_last_updated, "2026-10-13");
  assert.match(r.data_basis, /third-party comparable rate reference/);
  assert.throws(() =>
    parsePulseSelectraReference(
      text.replace("Daily 322.00c", "Daily unknown"),
      "2026-10-13",
    ),
  );
});

test("Pulse KiwiSwitch card preserves its Billy-cited Auckland rates, weekend rates, date and GST basis", () => {
  const text =
    'Prices marked "checked" were read from the retailer\'s own published rates (Auckland, Vector network, GST included). Pulse Energy Power Shift plan: weekend rates half the weekday ones Daily charge $2.07/day Unit rate $0.387/kWh Price checked 5 Nov 2026. Prices from Billy (billy.govt.nz, the Electricity Authority’s comparison site) for an Auckland (Vector network) address, GST included, 18 Oct 2026. Standard user. Power Shift plan: $3.243 a day; weekdays peak 44.59c, off-peak 34.50c, night 28.05c; weekend rates are half (22.29c, 17.25c, 14.02c).';
  const r = parsePulseKiwiSwitchReference(text, "2026-12-03T00:00:00Z");
  assert.equal(r.daily_nzd_per_day, 3.243);
  assert.equal(r.weekday_peak_nzd_per_kwh, 0.4459);
  assert.equal(r.weekday_off_peak_nzd_per_kwh, 0.345);
  assert.equal(r.weekday_night_nzd_per_kwh, 0.2805);
  assert.equal(r.weekend_peak_nzd_per_kwh, 0.2229);
  assert.equal(r.weekend_off_peak_nzd_per_kwh, 0.1725);
  assert.equal(r.weekend_night_nzd_per_kwh, 0.1402);
  assert.equal(r.billy_checked_date, "18 Oct 2026");
  assert.equal(r.tax_basis, "GST-inclusive per KiwiSwitch citation to Billy");
  assert.match(r.data_basis, /not a Pulse quote/);
  assert.ok(
    assignedPublicSources["Pulse Energy Alliance"].includes(
      "https://kiwiswitch.co.nz/power-companies/",
    ),
  );
  assert.throws(() =>
    parsePulseKiwiSwitchReference(
      text.replace("Prices from Billy", "Prices sourced from unknown"),
    ),
  );
});

test("Power Compare Pulse card retains approximate numeric rates, default formula and credit without treating it as official", () => {
  const text =
    "Price Promise Standard Provider Pulse Energy 3.4 Estimated price $330.05/30 days Fixed price - Welcome Credit $180.00 Usage Standard Contract 12 months Get $180 off your first power bill! Use code 180OFF Available to eligible new residential customers switching to Pulse Energy until 31 December 2026. A 12-month minimum electricity term applies. If you leave early, a pro-rata portion of the $180 joining credit must be repaid based on the days remaining in your term. Anytime $0.2844/kWh Controlled $0.2844/kWh Night $0.2562/kWh Daily charge $3.4178/day Inclusive $0.2580/kWh Day $0.3013/kWh Night Only $0.2562/kWh The price is approximate, it is calculated from the data entered and may differ from your actual monthly bill";
  const context =
    'var common = {"consumption_context":{"region_id":2,"usage":{"days":30,"cons":[800]},"usageIsDefault":true},"regions":{"2":"Auckland"}}; var electricityPricesTooltip = "The price is approximate, it is calculated from the data entered and may differ from your actual monthly bill";';
  const r = parsePulsePowerCompareReference(
    text,
    context,
    "2026-12-03T00:00:00.000Z",
  );
  assert.equal(r.daily_nzd_per_day, 3.4178);
  assert.equal(r.anytime_nzd_per_kwh, 0.2844);
  assert.equal(r.inclusive_nzd_per_kwh, 0.258);
  assert.equal(r.day_nzd_per_kwh, 0.3013);
  assert.equal(r.night_only_nzd_per_kwh, 0.2562);
  assert.equal(
    r.displayed_estimate_formula,
    "$3.4178/day × 30 days + $0.2844/kWh × 800 kWh",
  );
  assert.equal(r.network, "Auckland (Power Compare default context)");
  assert.equal(r.welcome_credit_nzd, 180);
  assert.equal(r.fixed_price, false);
  assert.match(r.data_basis, /approximate/);
  assert.match(r.tax_basis, /No GST basis stated/);
  const cardOnly = parsePulsePowerCompareReference(
    text
      .replace(/ The price is approximate[\s\S]*$/, "")
      .replace(
        " The price is approximate, it is calculated from the data entered and may differ from your actual monthly bill",
        "",
      ),
    'var common = {"consumption_context":{"region_id":2,"usage":{"days":30,"cons":[800]}},"usageIsDefault":true,"regions":{"2":"Auckland"}};',
  );
  assert.equal(cardOnly.approximate_estimate_disclaimer_observed, false);
  assert.equal(cardOnly.price_label_observed, "Estimated price");
  assert.match(cardOnly.data_basis, /not a Pulse quote/);
  assert.throws(() =>
    parsePulsePowerCompareReference(
      text.replace("$0.2844/kWh", "$0.3044/kWh"),
      context,
    ),
  );
  assert.throws(() =>
    parsePulsePowerCompareReference(
      text,
      context.replace('usageIsDefault":true', 'usageIsDefault":false'),
    ),
  );
});

test("Telnet first-party Auckland rate cards capture every user class, daily charge, usage rate and live GST display", () => {
  const before = [
    "STANDARD USER Everyday Anytime Homes using more than 8,000 kWh a year Daily charge $2.66/day Anytime usage 23.2c/kWh",
    "STANDARD USER Time of Use Saver Homes using more than 8,000 kWh a year smart meter required Daily charge $2.95/day Daytime Every day 07:00–21:00 27.3c/kWh Night Every day 21:00–07:00 13.3c/kWh Cheaper power at night and on weekends",
    "LOW USER Everyday Anytime Smaller homes using under 8,000 kWh a year Daily charge $1.71/day Anytime usage 27.5c/kWh",
    "LOW USER Time of Use Saver Smaller homes using under 8,000 kWh a year smart meter required Daily charge $1.71/day Daytime Every day 07:00–21:00 32.9c/kWh Night Every day 21:00–07:00 16.4c/kWh",
  ];
  const withGst = [
    before[0]
      .replace("$2.66/day", " $3.06/day")
      .replace("23.2c/kWh", "26.7c/kWh"),
    before[1]
      .replace("$2.95/day", "$3.39/day")
      .replace("27.3c/kWh", "31.4c/kWh")
      .replace("13.3c/kWh", "15.3c/kWh"),
    before[2]
      .replace("$1.71/day", "$1.97/day")
      .replace("27.5c/kWh", "31.6c/kWh"),
    before[3]
      .replace("$1.71/day", "$1.97/day")
      .replace("32.9c/kWh", "37.8c/kWh")
      .replace("16.4c/kWh", "18.9c/kWh"),
  ];
  const info =
    "Example prices for Auckland (Vector network), before GST. Prices shown are before GST. Prices shown include GST at 15%.";
  const parsed = parseTelnetPublicPricing(before, withGst, info);
  assert.equal(parsed.plans.length, 4);
  assert.equal(parsed.plans[0].daily_nzd_per_day_inc_gst, 3.06);
  assert.equal(parsed.plans[0].anytime_nzd_per_kwh_inc_gst, 0.267);
  assert.equal(parsed.plans[1].daytime_nzd_per_kwh_inc_gst, 0.314);
  assert.equal(parsed.plans[1].night_nzd_per_kwh_inc_gst, 0.153);
  assert.match(parsed.plans[1].weekend_claim, /no separate weekend price/);
  assert.equal(parsed.plans[3].user_class, "low_user");
  const terms =
    "We will charge you for energy supply and any other services we provide to you at the rates set out in our pricing plans. Additional surcharges apply for payments made by credit card. We will purchase electricity supplied by you at the rates per kWh plus GST (if any) that are applicable to your pricing plan by way of credit on your account.";
  const captured = captureTelnetPublicPricing(
    before,
    withGst,
    info,
    terms,
    "We do not charge early termination fees or conditional discounts on residential plans.",
  );
  assert.equal(captured.Status, "scraped");
  assert.equal(captured.rates.length, 4);
  assert.equal(captured.rates[1].time_bands.night, "Every day 21:00–07:00");
  assert.match(captured.pricing_gaps[0], /Auckland\/Vector examples/);
  assert.equal(captured.export_rate.amount_nzd_per_kwh, null);
  assert.match(captured.export_rate.tax_treatment, /plus GST/);
  assert.ok(
    assignedPublicSources["Telnet Energy"].includes(
      "https://energy.telnetnz.co.nz/",
    ),
  );
  assert.ok(
    assignedPublicSources["Telnet Energy"].includes(
      "https://www.telnetnz.co.nz/doc/Energy-Terms_and_Conditions.pdf",
    ),
  );
  assert.throws(() =>
    captureTelnetPublicPricing(
      before,
      withGst,
      info,
      terms.replace("plus GST (if any)", "GST inclusive"),
      "We do not charge early termination fees or conditional discounts on residential plans.",
    ),
  );
  assert.throws(() =>
    parseTelnetPublicPricing(
      before,
      withGst,
      info.replace("Vector network", "Powerco network"),
    ),
  );
});

test("PowerHub captures answer text from its current public FAQ renderer", () => {
  const questions = [
    "What do I actually pay each month?",
    "Are there charges that are not on the fee schedule?",
    "What is the membership fee?",
  ];
  const body =
    "Frequently asked questions\n" +
    questions[0] +
    "\nThe wholesale spot price and 2.3 cents per kWh; $5.75 a month for billing.\n" +
    questions[1] +
    "\nNo charges from PowerHub; payment provider fees are separate.\n" +
    questions[2] +
    "\nCat 1 is $368 for three years.";
  const answers = extractPowerHubFaqAnswers(body, questions);
  assert.match(answers[questions[0]], /wholesale spot price/);
  assert.match(answers[questions[1]], /payment provider fees/);
  assert.match(answers[questions[2]], /Cat 1 is \$368/);
  assert.throws(() =>
    extractPowerHubFaqAnswers(body, questions.concat("Missing FAQ")),
  );
});

test("PowerHub keeps public spend thresholds separate from tariff charges", () => {
  const home =
    "About $300 a month or more Membership starts to pay. You buy at the half-hourly market price plus a flat 2.3 cents a kilowatt-hour, with no retail margin on top. Network, metering and Electricity Authority levy charges are passed through at cost. About $450 a month or more A battery subscription starts to pay as well.";
  const guidance = parsePowerHubMembershipGuidance(home);
  assert.equal(guidance.membership_break_even_spend_nzd_per_month, 300);
  assert.equal(
    guidance.battery_subscription_break_even_spend_nzd_per_month,
    450,
  );
  assert.match(guidance.operator, /approximate/);
  assert.ok(
    assignedPublicSources.PowerHub.includes("https://www.powerhubgroup.com/"),
  );
  assert.throws(() =>
    parsePowerHubMembershipGuidance(
      home.replace("About $450 a month or more", "About $500 a month or more"),
    ),
  );
});

test("PowerHub retains the public fee schedule current-at date and mandatory fee amounts", () => {
  const baseFees = { 3: 368, 6: 661.25, 12: 1213.25 };
  const tiers = [3, 6, 12]
    .map(
      (y) =>
        `${y} year term - ` +
        [1, 2, 3, 4, 5]
          .map((c) => `Cat ${c} $${(baseFees[y] * c).toFixed(2)}`)
          .join(" | "),
    )
    .join("\n");
  const plans = `All prices on this page include GST. Current at 30 September 2026. Metering (MEP) charges - pass-through Network charges - pass-through half-hourly wholesale market price\n${tiers}\nSwitch-in - $5.75 Credit check, residential - $6.90 Billing - $5.75 per month Direct debit from a bank account - $0.90 Visa or Mastercard - 1.95% of the payment, minimum $0.90 PowerHub service fee, consumption - 2.3 cents per kWh Electricity Authority levy - pass-through, 0.3335 cents per kWh Failed payment - $9.90 service fee, feed-in - 10% of the GST-inclusive value earned from the wholesale market. You keep 90%. Battery subscription, optional - $171.35 per month Ground-mounted solar, optional - $6,325 $171.35 a month on your normal PowerHub bill`;
  const bill =
    "Vector is the exception and raises it as a distinct charge. Your meter's daily operating and reading charge is passed through at cost.";
  const faq = {
    "What is the Refundable Prudential, and how much is it?":
      "About 5 cents per kWh of your expected annual use. It is not a fee and returned to you when you leave.",
    "What is the 10%, and when does it apply?":
      "Only to what you export. It never applies to the power you consume.",
    "What do I actually pay each month?":
      "The wholesale spot price, 2.3 cents per kWh, and $5.75 a month for billing. The PowerHub charges above include GST.",
    "Are there charges that are not on the fee schedule?":
      "No charges from PowerHub.",
    "Do you add a markup to the wholesale price?": "No markup.",
  };
  const r = capturePowerHub(plans, bill, faq);
  assert.equal(r.fee_schedule_current_at, "2026-09-30");
  assert.ok(
    Math.abs(r.fees.find((x) => x.Label === "Levy").Amount - 0.003335) < 1e-12,
  );
  assert.equal(r.fees.find((x) => x.Label === "Billing").Amount, 5.75);
  assert.equal(r.membership[0], 368);
  assert.equal(r.export_fee_rate_percent, 10);
  assert.equal(
    r.export_fee_basis,
    "GST-inclusive value earned from wholesale market",
  );
  assert.equal(r.export_customer_share_percent, 90);
  assert.throws(() =>
    capturePowerHub(
      plans.replace(
        "GST-inclusive value earned from the wholesale market",
        "value earned from wholesale",
      ),
      bill,
      faq,
    ),
  );
  assert.throws(() =>
    capturePowerHub(
      plans.replace("Current at 30 September 2026.", ""),
      bill,
      faq,
    ),
  );
});

test("Power Edge captures the new GST-inclusive service fee card without treating event charges as recurring rates", () => {
  const home =
    "We exclusively serve owners of solar systems in New Zealand. Residential: Winter Peak of 27c and 17c Year round export rates. We upgrade your meter and this will be FREE of charge, with minimum of 12 months, with exemption of The Line Company network.";
  const fees = powerEdgeFeeText;
  const faq =
    "In general, Night rate is 11PM to 7AM 7 days a week. For Orion Network and Wellington Electricity connections, it is 9PM to 7AM 7 days a week. The Electricity Authority levy is passed on to customers and is typically around $1 per month for an average household. The levy applies to electricity you use from the grid, but not to electricity you export.";
  const r = capturePowerEdge(
    home,
    "",
    fees,
    faq,
    "Residential: Winter Peak of 27c and 17c Year round export rates. Peak and Off Peak import rates are available",
  );
  assert.equal(r.service_fees.length, 36);
  assert.ok(r.service_fees.filter((x) => x.gstInclusive === true).length >= 34);
  assert.ok(r.service_fees.every((x) => x.conditional_or_event_based));
  assert.equal(
    r.service_fees.find((x) => x.label === "Import-export meter upgrade")
      .amount,
    0,
  );
  assert.equal(
    r.service_fees.find((x) => x.label === "Import-export meter upgrade")
      .conditional_charge_nzd,
    150,
  );
  assert.equal(
    r.service_fees.find(
      (x) => x.label === "Third-party network, metering and regulatory charges",
    ).amount,
    null,
  );
  assert.equal(
    r.service_fees.find(
      (x) => x.label === "Paper bill or non-direct-debit customer",
    ).amount,
    10,
  );
  assert.equal(r.export_rates.year_round_nzd_per_kwh, 0.17);
  assert.equal(r.time_schedule.general_night_hours, "23:00–07:00 daily");
  assert.equal(
    r.time_schedule.orion_and_wellington_night_hours,
    "21:00–07:00 daily",
  );
  assert.equal(r.time_schedule.peak_and_off_peak_import_offers_available, true);
  assert.equal(r.time_schedule.numeric_import_prices_published, false);
  assert.ok(
    assignedPublicSources["Power Edge"].includes("https://poweredge.nz/"),
  );
  assert.throws(() =>
    capturePowerEdge(
      home,
      "",
      fees.replace("All fees include GST", "GST basis unclear"),
    ),
  );
  assert.throws(() =>
    capturePowerEdge(
      home,
      "",
      fees,
      faq,
      "homepage no longer mentions import times",
    ),
  );
});

test("Power Edge fee parser preserves only public rows and fails closed on missing new fee sections", () => {
  const rows = parsePowerEdgeFeeSchedule(powerEdgeFeeText);
  assert.equal(rows.length, 36);
  assert.equal(rows.find((x) => x.label === "Meter relocation").amount, 190);
  assert.equal(
    rows.find((x) => x.label === "Debt collection costs").condition,
    "All costs",
  );
  assert.equal(rows.find((x) => x.label === "Late payment interest").amount, 2);
  assert.throws(() =>
    parsePowerEdgeFeeSchedule(
      powerEdgeFeeText.replace("Meter relocation $190", ""),
    ),
  );
});

test("Power Edge versioned contract records ex-GST pricing default and homepage/contract-break fee conflict", () => {
  const terms =
    "6.2. Our prices for electricity supply to your premises. When you join Power Edge our prices to you will be based on network charges, wholesale supply and metering at a price that we will fix with you in our contract terms. We may amend this rate from time to time but will give at least 30 days’ notice of any amendment. Prices quoted are exclusive of GST unless otherwise stated.";
  const pricing = parsePowerEdgePublicContract(terms);
  assert.equal(pricing.source, assignedPublicSources["Power Edge"][6]);
  assert.equal(pricing.numeric_import_tariff_published, false);
  assert.equal(pricing.rate_change_notice_days, 30);
  assert.equal(
    pricing.quoted_price_tax_basis,
    "Exclusive of GST unless otherwise stated",
  );
  assert.throws(() =>
    parsePowerEdgePublicContract(
      terms.replace("exclusive of GST", "inclusive of GST"),
    ),
  );
  const home =
    "We exclusively serve owners of solar systems in New Zealand. Residential: Winter Peak of 27c and 17c Year round export rates. We upgrade your meter and this will be FREE of charge, with minimum of 12 months, with exemption of The Line Company network.";
  const r = capturePowerEdge(
    home,
    "",
    powerEdgeFeeText,
    "",
    "Power packages. NO exit fee. Peak and Off Peak import rates are available",
    terms,
  );
  assert.equal(
    r.export_rate_tax_basis,
    "Exclusive of GST unless otherwise stated",
  );
  assert.equal(r.exit_fee_disclosure_conflict.resolved, false);
  assert.equal(r.exit_fee_disclosure_conflict.homepage_claim, "NO exit fee");
});

test("Power Edge public solar-package landing page exposes a distinct export amount with unstated terms", () => {
  const offer = parsePowerEdgeSolarOffer(
    "14.37c power export rates! Ethical Power – Power Packages exclusively for owners of solar systems",
  );
  assert.equal(offer.rate_cents_per_kwh, 14.37);
  assert.equal(offer.rate_nzd_per_kwh, 0.1437);
  assert.equal(offer.effective_date, null);
  assert.match(offer.tax_basis, /Not stated/);
  assert.equal(offer.associated_import_tariff_published, false);
  assert.ok(
    assignedPublicSources["Power Edge"].includes(
      "https://poweredge.nz/get-a-quote-lp/",
    ),
  );
  assert.throws(() =>
    parsePowerEdgeSolarOffer(
      "14.37c power export rates! Standard household plans",
    ),
  );
});

test("Power Edge captures its approximate grid-import EA levy separately from the undisclosed tariff", () => {
  const faq =
    "In general, Night rate is 11PM to 7AM 7 days a week. For Orion Network and Wellington Electricity connections, it is 9PM to 7AM 7 days a week. The Electricity Authority levy is passed on to customers and is typically around $1 per month for an average household. The levy applies to electricity you use from the grid, but not to electricity you export.";
  const r = capturePowerEdge(
    "We exclusively serve owners of solar systems in New Zealand. Residential: Winter Peak of 27c and 17c Year round export rates. We upgrade your meter and this will be FREE of charge, with minimum of 12 months, with exemption of The Line Company network.",
    "",
    "",
    faq,
  );
  assert.equal(r.ea_levy_reference.typical_monthly_nzd, 1);
  assert.match(r.ea_levy_reference.data_basis, /typically around/);
  assert.match(r.ea_levy_reference.tax_basis, /Not stated/);
  assert.throws(() =>
    capturePowerEdge(
      "We exclusively serve owners of solar systems in New Zealand. Residential: Winter Peak of 27c and 17c Year round export rates. We upgrade your meter and this will be FREE of charge, with minimum of 12 months, with exemption of The Line Company network.",
      "",
      "",
      faq.replace("typically around $1 per month", "around $1 per month"),
    ),
  );
});

test("Stack records failed Jev and Patchright quote preview without submitting lead", () => {
  const r = captureAssignedPublic(
    "Stack Energy",
    "One invoice makes a quick, easy quote. After reviewing your quote request, we will email you an offer.",
  );
  assert.equal(r.Status, "no_public_tariff");
  assert.ok(
    assignedPublicSources["Stack Energy"].includes(
      "https://app.cnergy.co.nz/quote",
    ),
  );
});

test("C+nergy public ICP RPC captures full GST-inclusive daily and usage tariff", () => {
  const scripts = [
    '(0,t.eI)("https://pricing.supabase.co","sb_publishable_publickey123")',
    'o.O.rpc("get_public_intake_rates",{p_type:eS.account_type,p_icp:eF})',
  ];
  const client = parseCnergyPublicClient(scripts);
  assert.equal(client.projectUrl, "https://pricing.supabase.co");
  const fixture = [{ daily_rate: 2.6, volume_rate: 0.21 }];
  assert.deepEqual(
    [
      parseCnergyPublicRates(fixture).Daily,
      parseCnergyPublicRates(fixture).Volume,
    ],
    [2.6, 0.21],
  );
  const result = captureStackRates(
    "One invoice is all it takes for a quick, easy quote.",
    "All available plans are published at www.cnergy.co.nz. All charges are stated inclusive of GST unless otherwise indicated.",
    "After reviewing your quote request, we will email you an offer. Which address is the quote for?",
    "Which address is the quote for?",
    scripts,
    fixture,
  );
  assert.equal(result.Status, "scraped");
  assert.equal(
    result.rates[0].TaxBasis,
    "GST-inclusive per C+nergy residential terms section 7.6",
  );
  assert.equal(result.rates[0].EffectiveDate, null);
  assert.throws(() => parseCnergyPublicRates([]));
  assert.throws(() => parseCnergyPublicRates([{ daily_rate: 2.6 }]));
  assert.throws(() => parseCnergyPublicRates([...fixture, ...fixture]));
});

test("Aotea PDF parser normalizes current residential TOU delivery rates and GST", () => {
  const row =
    "NETWORK PRICING SCHEDULE Vector Electricity — Northern Network · Northland · Effective 1 April 2026 TOU Period Definitions Peak every day June to August. Off-peak all remaining periods. Residential and General Network Rates (excl. GST) Full delivery price including distribution and transmission. Residential Standard — TOU Controlled 192.20 10.47 0.00 — (5.24) 0.00 WRHSC All prices exclude GST.";
  const schedules = ["one", "two", "three"].map((x) => ({
    source: `https://framerusercontent.com/assets/${x}.pdf`,
    effectiveDate: "1 April 2026",
    extracted: row,
  }));
  const result = parseAoteaNetworkSchedules(schedules)[0];
  assert.equal(result.network, "Vector Electricity — Northern Network");
  assert.equal(result.rates[0].category, "WRHSC");
  assert.equal(result.rates[0].daily_nzd_ex_gst, 1.922);
  assert.equal(result.rates[0].peak_nzd_per_kwh_ex_gst, 0.1047);
  assert.equal(
    result.rates[0].injection_peak_credit_nzd_per_kwh_ex_gst,
    -0.0524,
  );
  assert.equal(result.rates[0].peak_nzd_per_kwh_inc_gst, 0.120405);
  assert.match(result.period_definitions, /Peak every day/);
  assert.throws(() =>
    parseAoteaNetworkSchedules(
      schedules.map((x) => ({
        ...x,
        extracted: x.extracted.replace("All prices exclude GST", "GST unclear"),
      })),
    ),
  );
});

test("Aotea parser normalizes all published regional schedules including extracted line wraps", () => {
  const data = JSON.parse(
    readFileSync(new URL("../public-scraping-a.json", import.meta.url), "utf8"),
  );
  const schedules = data["Aotea Energy"].regional_network_schedules;
  const tables = parseAoteaNetworkSchedules(schedules);
  assert.equal(tables.length, 4);
  assert.deepEqual(
    tables.map((x) => x.rates.length),
    [3, 4, 6, 6],
  );
  assert.equal(
    tables[1].rates.find((x) => x.category === "URES")
      .weekend_nzd_per_kwh_ex_gst,
    0.045,
  );
  assert.equal(
    tables[1].rates.find((x) => x.category === "RSU")
      .weekend_nzd_per_kwh_inc_gst,
    0.04186,
  );
  assert.equal(
    tables[1].rates.find((x) => x.category === "RSC")
      .super_off_peak_nzd_per_kwh_ex_gst,
    0,
  );
  const vector = tables.find((x) => x.network.includes("Auckland Network"));
  assert.equal(
    vector.rates.find((x) => x.category === "ARHLD").category_name,
    "Residential Low User — TOU DER",
  );
  assert.equal(
    vector.rates.find((x) => x.category === "ARHLD").daily_nzd_ex_gst,
    0.9,
  );
  assert.ok(
    Math.abs(
      vector.rates.find((x) => x.category === "ARHLD").peak_nzd_per_kwh_ex_gst -
        0.144,
    ) < 1e-12,
  );
});

test("Aotea billing FAQ retains the published $20 price and switch contradiction without resolving eligibility", () => {
  const faq = parseAoteaBillingFAQ(
    "What does the power plan cost? $20 a month, and that's the whole fee. There's no markup on power – energy, lines and network charges are all passed through at cost. Why do I need to be on your power plan? To trade on the wholesale market, you need a licensed electricity retailer. We're yours. Do I have to switch from my current provider? Yes. We handle the switchover as part of getting you set up.",
  );
  assert.equal(faq.plan_fee_nzd_per_month, 20);
  assert.match(faq.switching_statement, /must switch/);
  assert.match(faq.conflicts_with_power_plan_page, /optional/);
  assert.throws(() => parseAoteaBillingFAQ("Plan costs are private"));
});

test("Aotea public API docs distinguish authenticated battery prices from a public tariff catalogue", () => {
  const text =
    "API reference Every endpoint an Aotea Energy API key can call. Create a key in the Aotea app then send it as a Bearer token to https://api.aoteaenergy.com. Keys only read data, and only for batteries your account can see. pricing:read allows Cost summaries, tariff rates and the daily fixed charge. Prices are the wholesale price at the installation's GXP plus the network rate, in $/kWh before GST and the levy. Each period's import is priced at the wholesale price at the installation's GXP plus the network import rate, and its export at the wholesale price plus any network export credit. Each half hour is priced on its own: the wholesale price at the installation's GXP, the EDB's network rates and the Electricity Authority levy, with GST added to the import charges (exports are paid GST free).";
  const r = parseAoteaApiAccessDocs(text);
  assert.equal(r.source, assignedPublicSources["Aotea Energy"][5]);
  assert.equal(r.authentication, "Bearer API key created inside the Aotea app");
  assert.equal(r.key_scope, "pricing:read");
  assert.equal(
    r.account_scope,
    "Only batteries visible to the key owner account",
  );
  assert.equal(r.public_anonymous_tariff_catalogue, false);
  assert.equal(
    r.tariff_formula.billing_period.imports_tax,
    "GST added to import charges.",
  );
  assert.equal(
    r.tariff_formula.billing_period.exports_tax,
    "Exports are paid GST-free.",
  );
  assert.equal(
    r.tariff_formula.billing_data.export,
    "Per half-hour wholesale GXP price + network export credit when applicable.",
  );
  assert.throws(() =>
    parseAoteaApiAccessDocs(
      text.replace(
        "Keys only read data, and only for batteries your account can see.",
        "",
      ),
    ),
  );
  assert.throws(() =>
    parseAoteaApiAccessDocs(
      text.replace("exports are paid GST free", "exports may be taxable"),
    ),
  );
});

test("Aotea product parser captures every advertised hardware price and installation scope", () => {
  const text =
    "AE-1 • 16 KWH $10,500 6 kW Hybrid Inverter AE-1 • 16 KWH $11,500 8 kW Hybrid Inverter AE-1 • 16 KWH $12,500 10kW Hybrid Inverter STANDARD INSTALLATION $2,000* Includes labour, wiring, mounting, commissioning, and full electrical compliance.";
  const result = parseAoteaHardwareOptions(text);
  assert.deepEqual(result.options, [
    { battery_capacity_kwh: 16, inverter_capacity_kw: 6, price_nzd: 10500 },
    { battery_capacity_kwh: 16, inverter_capacity_kw: 8, price_nzd: 11500 },
    { battery_capacity_kwh: 16, inverter_capacity_kw: 10, price_nzd: 12500 },
  ]);
  assert.equal(result.installation_nzd, 2000);
  assert.equal(
    result.installation_tax_basis,
    "Not stated on the public product page",
  );
  assert.equal(result.source, assignedPublicSources["Aotea Energy"][6]);
  assert.equal(
    parseAoteaHardwareOptions(text.replace("$2,000*", "$1,500*"))
      .installation_nzd,
    1500,
  );
});

test("Vector public schedule normalizes Auckland and Northern GXP transmission rates and allocation formula", () => {
  const fixture =
    "Electricity prices effective 1 April 2026 Prices for transmission (excluding GST) Network GXP Code GXP name $/month per 1/1000% Auckland and Northern HEP Hepburn Road 15.9300 Auckland HOB Hobson Street 9.5026 MNG Mangere 15.3096 OTA Otahuhu 7.1752 PAK Pakuranga 15.8206 PEN Penrose 49.8653 ROS Mount Roskill 17.1256 TAK Takanini 12.8023 WIR Wiri 13.4538 Northern ALB Albany 23.1156 HEN Henderson 11.3855 LFD Lichfield 1.1637 SVL Silverdale 10.3264 WEL Wellsford 4.2908 WRD Wairau Road 9.1003 Monthly invoice amount Traders’ and direct billed customers’ Grid Exit Point (GXP) percentage shares are calculated using historic GXP total energy usage (year to September 2025). Customer’s GXP percentage share x GXP price for transmission x 100,000";
  const r = parseVectorTransmissionSchedule(fixture);
  assert.equal(r.rates.length, 15);
  assert.equal(
    r.rates.find((x) => x.gxp_code === "PEN")
      .monthly_nzd_per_0_001_percent_gxp_share_ex_gst,
    49.8653,
  );
  assert.equal(r.rates.find((x) => x.gxp_code === "HEP").region, "Auckland");
  assert.equal(r.rates.find((x) => x.gxp_code === "ALB").region, "Northern");
  assert.match(r.invoice_formula, /100000/);
  assert.throws(() =>
    parseVectorTransmissionSchedule(
      fixture.replace("HEP Hepburn Road 15.9300", ""),
    ),
  );
  const captured = JSON.parse(
    readFileSync(new URL("../public-scraping-a.json", import.meta.url), "utf8"),
  ).PowerHub?.vector_transmission_schedule?.source_evidence_text;
  assert.ok(captured, "Captured public Vector schedule fixture missing");
  const replay = parseVectorTransmissionSchedule(captured);
  assert.equal(
    replay.rates.find((x) => x.gxp_code === "ALB")
      .monthly_nzd_per_0_001_percent_gxp_share_ex_gst,
    23.1156,
  );
  assert.equal(replay.effective_date, "1 April 2026");
});

test("Intellihub public support and EA audit identify MEP ownership without inventing lease rates", () => {
  const result = parseIntellihubMeteringSupport(
    "Your retailer is the company that sells you electricity and sends your bill. They manage your account, plan, and billing. Billing, account or plan questions Contact your energy retailer.",
    "MTRX uses the MTRX identifier in all cases.",
  );
  assert.equal(result.provider, "Intellihub Limited");
  assert.equal(result.mep_identifier, "MTRX");
  assert.equal(result.numeric_lease_rate_nzd_per_day, null);
  assert.equal(result.residential_lease_amount_in_checked_sources, false);
  assert.throws(() =>
    parseIntellihubMeteringSupport("No price information", "MTRX"),
  );
});

test("live assigned results retain numeric tariffs and keep unresolved provider inputs explicit", () => {
  const data = JSON.parse(
    readFileSync(new URL("../public-scraping-a.json", import.meta.url), "utf8"),
  );
  assert.equal(data["Stack Energy"].status, "scraped");
  assert.equal(data["Stack Energy"].rates[0].Daily, 2.6);
  assert.equal(data["Stack Energy"].rates[0].Volume, 0.21);
  assert.equal(
    data.PowerHub.configured_vector_distribution.loss_factor,
    1.0659,
  );
  assert.equal(
    data.PowerHub.configured_gxp_transmission_rate
      .monthly_nzd_per_0_001_percent_gxp_share_ex_gst,
    23.1156,
  );
  assert.equal(
    data.PowerHub.metering_provider_evidence.numeric_lease_rate_nzd_per_day,
    null,
  );
  assert.equal(
    data["Aotea Energy"].configured_icp_network_rate.category,
    "WRHSC",
  );
  assert.match(data["Aotea Energy"].eligibility, /claims conflict/);
  assert.equal(data["Telnet Energy"].status, "scraped");
  assert.equal(data["Telnet Energy"].rates.length, 4);
  assert.equal(data["Telnet Energy"].rates[0].daily_nzd_per_day_inc_gst, 3.06);
  assert.equal(
    data["Power Edge"].third_party_bill_benchmark.records[0]
      .monthly_nzd_for_600kwh,
    238,
  );
  assert.equal(
    data["Pulse Energy Alliance"].third_party_bill_benchmark.records[0]
      .monthly_nzd_for_600kwh,
    275,
  );
  assert.match(
    data["Power Edge"].third_party_bill_benchmark.methodology,
    /third-party uploaded-bill comparison/,
  );
});

test("RateGate Auckland bill benchmarks remain third-party validation, not tariff rates", () => {
  const result = parseRateGateAucklandBillBenchmarks(
    [
      "Power Edge · Flat Rate Plan · $238/mo",
      "Pulse Energy · Power Shift Standard User · $275/mo",
    ],
    "NZ power prices: real bills. Updated 3 Dec 2026. GST and the Electricity Authority levy are included.",
  );
  assert.equal(result.source, "https://rategate.nz/power/stats/");
  assert.equal(result.region, "Auckland");
  assert.equal(result.benchmark_usage_kwh, 600);
  assert.equal(result.benchmark_days, 30.4);
  assert.equal(result.records[0].monthly_nzd_for_600kwh, 238);
  assert.equal(result.records[1].monthly_nzd_for_600kwh, 275);
  assert.equal(result.page_updated, "3 Dec 2026");
  assert.match(result.methodology, /not retailer-advertised pricing/);
  assert.match(
    result.methodology,
    /cannot be replayed against another household’s half-hour data/,
  );
  assert.throws(() =>
    parseRateGateAucklandBillBenchmarks([], "Updated 3 Dec 2026."),
  );
});

test("Adonis PDF service fees retain published event costs and payment terms", () => {
  const pdfText =
    "Direct debit (recurring payments from a bank account) None Internet/phone banking (payment by internet or phone banking) None Refer to Credit Card Terms and conditions Paypal Transaction fee: Refer Paypal Terms and conditions Afterpay Transaction fee: Refer AfterPay Terms and Conditions Credit reminder $5 Bill sent by post (including GST) $2.50 Copies of account $6 Late payment fee business customers only 2% Chargeback/Dishonor fee $28.00 Standard new connection at permanent connection point $85 Cancellation of new connection $85 Non-standard new connection or Changes to a meter $275 Issue is property related $125 After hours/urgent call out is cancelled $175 Meter reseal $125 Remote – disconnection or reconnection $25 After hours remote – reconnection $75 On site – disconnection or reconnection $125 After hours/urgent on site – disconnection or reconnection $175 Permanent disconnection, includes recovery of the meter $150 Meter test no equipment failure $299.99 Remote - meter configuration to change pricing plan: $25 Standard – on site meter change, removal or relocation $275 Complex – on site meter change involving CT metering $399 Import/export meter installation $299 Meter confirmation call out $299 Smart meter modification $299 Meter reading visit Standard on-site meter reading - $25 Urgent, on-site meter reading by appointment - $45";
  const fees = parseAdonisFeeSchedule(pdfText);
  assert.equal(fees.fees.length, 25);
  assert.equal(fees.fees.find((x) => x.label === "Meter test").amount, 299.99);
  assert.equal(
    fees.fees.find((x) => x.label === "Business late payment").unit,
    "percent",
  );
  assert.equal(fees.payment_fees.direct_debit, 0);
  assert.throws(() =>
    parseAdonisFeeSchedule(pdfText.replace("Meter reading visit", "Other")),
  );
});
