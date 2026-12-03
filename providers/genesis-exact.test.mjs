import test from "node:test";
import assert from "node:assert/strict";
import {
  genesisQualification,
  genesisRates,
  genesisTerms,
} from "./genesis-exact.mjs";

const icp = "0000000000ABCDE",
  date = "2026-12-02";

const terms = { general: true, powerHome: true, shout: true, ev: true };

const offer = (code = "STANDARD") => ({
  code,
  description: code,
  effectiveFromDate: null,
  effectiveToDate: null,
  feesAndTerms: { penaltyAmount: null, termPeriod: null },
  discountsAndIncentives: {
    discountRate: null,
    creditAmount: null,
    discountList: [],
    ...(code.endsWith("PS50")
      ? { incentiveList: [{ type: "PSH", unit: "hours", amount: 50 }] }
      : {}),
  },
  priceBook: {
    type: "NPA-BASIC",
    category: { type: "Standard" },
    tariffList: [
      {
        type: "FIXED",
        unitOfMeasurement: "Day",
        description: "Standard Daily Fixed",
        pricingUnitOfMeasurement: "$",
        multiplier: null,
        rateExcludingGST: 2,
        rateIncludingGST: 2.3,
      },
      {
        type: "VARIABLE",
        unitOfMeasurement: "kWh",
        description: "Standard All Inclusive",
        pricingUnitOfMeasurement: "$",
        multiplier: null,
        rateExcludingGST: 0.2,
        rateIncludingGST: 0.23,
        registryContentCode: "IN19",
        billingContentCode: "IN19",
      },
    ],
  },
});

const data = (...offerList) => ({
  ICPIdentifier: icp,
  type: "ELECTRICITY",
  offerList,
});

test("exact qualification; reject mismatches", () => {
  const row = { ICPIdentifier: icp, type: "Electricity", status: "ACTIVE" };
  assert.equal(
    genesisQualification(
      { responseStatus: "SUCCESS", icpList: { electricityList: [row] } },
      icp,
    ),
    row,
  );
  assert.throws(
    () =>
      genesisQualification(
        { responseStatus: "SUCCESS", icpList: { electricityList: [row, row] } },
        icp,
      ),
    /mismatch/,
  );
  assert.throws(
    () =>
      genesisQualification(
        {
          responseStatus: "SUCCESS",
          icpList: { electricityList: [{ ...row, ICPIdentifier: "wrong" }] },
        },
        icp,
      ),
    /mismatch/,
  );
  assert.throws(
    () =>
      genesisQualification(
        {
          responseStatus: "SUCCESS",
          icpList: { electricityList: [{ ...row, status: "INACTIVE" }] },
        },
        icp,
      ),
    /mismatch/,
  );
  assert.throws(
    () =>
      genesisQualification(
        { responseStatus: "FAILURE", icpList: { electricityList: [row] } },
        icp,
      ),
    /mismatch/,
  );
});

test("exact residential rates and EV schedule; no hypothetical Shout credit", () => {
  const r = genesisRates(
    data(offer(), offer("EVHOME"), offer("POWERHOMEPS50")),
    icp,
    date,
    terms,
  ).ConditionalRates;
  assert.equal(r[0].PublishedComplete, true);
  assert.equal(r[0].Restriction, "");
  assert.equal(r[1].Restriction, "EV required");
  assert.equal(r[0].Daily, 2.3);
  assert.equal(r[0].Peak, 0.23);
  assert.equal(r[1].OffPeak, 0.115);
  assert.match(r[1].PeakSchedule, /21:00/);
  assert.match(r[2].Note, /50 Power Shout hours/);
  assert.match(r[2].Note, /assumes no bookings and deducts no credits/);
});

test("reject mismatch, duplicate, invalid GST, additional charge, expired date, unverified terms", () => {
  assert.throws(
    () =>
      genesisRates(
        { ...data(offer()), ICPIdentifier: "wrong" },
        icp,
        date,
        terms,
      ),
    /mismatch/,
  );
  assert.throws(
    () => genesisRates(data(offer(), offer()), icp, date, terms),
    /Duplicate/,
  );
  const tax = offer();
  tax.priceBook.tariffList[0].rateIncludingGST = 3;
  assert.throws(() => genesisRates(data(tax), icp, date, terms), /GST/);
  const extra = offer();
  extra.priceBook.tariffList.push(extra.priceBook.tariffList[0]);
  assert.throws(
    () => genesisRates(data(extra), icp, date, terms),
    /Additional/,
  );
  const expired = offer();
  expired.effectiveToDate = "2026-01-01+13:00";
  assert.throws(() => genesisRates(data(expired), icp, date, terms), /Expired/);
  assert.throws(
    () =>
      genesisRates(data(offer("EVHOME")), icp, date, { ...terms, ev: false }),
    /schedule/,
  );
  assert.throws(
    () =>
      genesisRates(data(offer("POWERHOMEPS50")), icp, date, {
        ...terms,
        shout: false,
      }),
    /terms/,
  );
});

test("terms validation fails closed", () => {
  assert.deepEqual(
    genesisTerms(
      "third party charges means charges, fees, levies",
      "Power Shout eligible",
      "accept, book and redeem. 1/24th of your fixed daily charge. third party charges or special charges",
      "50% off variable day rates from 9pm-7am",
    ),
    terms,
  );
  assert.equal(genesisTerms("", "", "", "").ev, false);
});
