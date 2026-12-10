import { homedir } from "node:os";
import { join } from "node:path";
import { mkdir, readFile, writeFile, rename, chmod } from "node:fs/promises";
import assert from "node:assert/strict";
import { summarizeStayingPower } from "./providers/powershop-discounts.mjs";
import { auditAgreementRates } from "./providers/powershop-rate-audit.mjs";
import {
  endpoint,
  PowershopProvider,
  normalizeMeasurements,
} from "./providers/powershop.mjs";

const home = homedir();

const app = "https://app.powershop.nz";

const privateDir =
  process.env.WATTSNIPE_PRIVATE_DATA_DIR ??
  join(home, "slop", "wattsnipe", "meter-data");

const household = await readFile(
  new URL("data/household.json", import.meta.url),
  "utf8",
)
  .then(JSON.parse)
  .catch((error) => {
    if (error.code === "ENOENT") {
      return {};
    }
    throw error;
  });

const args = process.argv.slice(2);

const isoDate = (date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Pacific/Auckland",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);

const check = (condition, message) => {
  if (!condition) {
    throw new Error(message);
  }
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function localMidnightUTC(date) {
  const [year, month, day] = date.split("-").map(Number);
  const instant = Date.UTC(year, month - 1, day) - 12 * 60 * 60 * 1000;
  const local = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Pacific/Auckland",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  })
    .formatToParts(instant)
    .reduce((out, part) => {
      out[part.type] = part.value;
      return out;
    }, {});
  const localAsUTC = Date.UTC(
    +local.year,
    +local.month - 1,
    +local.day,
    +local.hour,
    +local.minute,
    +local.second,
  );
  const offset = localAsUTC - instant;
  return Date.UTC(year, month - 1, day) - offset;
}

function reconcileInvoices(bills, rows, minutes) {
  const daily = new Map();

  for (const row of rows) {
    const key = isoDate(new Date(row.timestamp));
    const value = daily.get(key) ?? { kwh: 0, intervals: 0 };
    value.kwh += row.kwh;
    value.intervals++;
    daily.set(key, value);
  }

  const result = {
    segments: 0,
    coveredSegments: 0,
    matchedSegments: 0,
    mismatchedSegments: 0,
    coveredDays: 0,
    billedKWh: 0,
    coveredBilledKWh: 0,
    intervalKWh: 0,
    consumptionGrossNZD: 0,
  };
  const currencies = new Set();

  for (const bill of bills) {
    for (const edge of bill.transactions?.edges ?? []) {
      const item = edge.node,
        consumption = item.consumption;
      if (!consumption || consumption.unit?.toLowerCase() !== "kwh") {
        continue;
      }
      result.segments++;
      const first = new Date(consumption.startDate + "T12:00:00Z");
      const last = new Date(consumption.endDate + "T12:00:00Z");
      let actual = 0,
        complete = true,
        days = 0;
      for (
        const date = new Date(first);
        date <= last;
        date.setUTCDate(date.getUTCDate() + 1)
      ) {
        const key = date.toISOString().slice(0, 10);
        const current = daily.get(key);
        const expectedIntervals =
          (localMidnightUTC(
            new Date(Date.parse(`${key}T12:00:00Z`) + 86400000)
              .toISOString()
              .slice(0, 10),
          ) -
            localMidnightUTC(key)) /
          (minutes * 60000);
        if (!current || current.intervals !== expectedIntervals) {
          complete = false;
        } else {
          actual += current.kwh;
          days++;
        }
      }
      const billed = Number(consumption.quantity);
      if (!Number.isFinite(billed) || billed < 0) {
        throw new Error("Invalid invoice consumption quantity.");
      }
      result.billedKWh += billed;
      if (complete) {
        result.coveredSegments++;
        result.coveredDays += days;
        result.coveredBilledKWh += billed;
        result.intervalKWh += actual;
        if (Math.abs(actual - billed) <= 0.02) {
          result.matchedSegments++;
        } else {
          result.mismatchedSegments++;
        }
      }
      const money = item.amounts?.grossDetails?.amountAsISO20022;
      if (money?.currency && money?.amount != null) {
        currencies.add(money.currency);
        if (money.currency === "NZD") {
          result.consumptionGrossNZD += Number(money.amount);
        }
      }
    }
  }

  if (
    currencies.size > 1 ||
    (currencies.size === 1 && !currencies.has("NZD"))
  ) {
    result.currency = "mixed or non-NZD";
  } else if (currencies.has("NZD")) {
    result.currency = "NZD";
  }

  for (const key of [
    "billedKWh",
    "coveredBilledKWh",
    "intervalKWh",
    "consumptionGrossNZD",
  ]) {
    result[key] = Math.round(result[key] * 1e6) / 1e6;
  }

  result.deltaKWh =
    Math.round((result.intervalKWh - result.coveredBilledKWh) * 1e6) / 1e6;
  result.coverageComplete = result.coveredSegments === result.segments;
  return result;
}

function summarizePacks(vouchers) {
  let paidNZD = 0,
    faceValueNZD = 0,
    redemptions = 0;

  for (const voucher of vouchers) {
    const amount = voucher.charge?.grossAmountDetails?.amountAsISO20022;
    if (amount?.currency !== "NZD" || !Number.isFinite(Number(amount.amount))) {
      throw new Error("Pack purchase lacks an NZD charge.");
    }
    if (
      !Number.isSafeInteger(voucher.voucherValue) ||
      voucher.voucherValue < 0
    ) {
      throw new Error("Pack value has unexpected units.");
    }
    paidNZD += Number(amount.amount);
    faceValueNZD += voucher.voucherValue / 100;
    redemptions += voucher.redemptions?.length ?? 0;
  }

  paidNZD = Math.round(paidNZD * 1e6) / 1e6;
  faceValueNZD = Math.round(faceValueNZD * 1e6) / 1e6;
  return {
    purchases: vouchers.length,
    redemptions,
    faceValueNZD,
    paidNZD,
    discountsNZD: Math.round((faceValueNZD - paidNZD) * 1e6) / 1e6,
    currency: "NZD",
  };
}

const atomicPrivateWrite = async (name, contents) => {
  await mkdir(privateDir, { recursive: true, mode: 0o700 });
  await chmod(privateDir, 0o700);
  const finalPath = join(privateDir, name),
    tempPath = finalPath + ".tmp";
  await writeFile(tempPath, contents, { mode: 0o600 });
  await chmod(tempPath, 0o600);
  await rename(tempPath, finalPath);
  await chmod(finalPath, 0o600);
};

async function runMeter() {
  check(
    !args.includes("--login"),
    "Automatic email sign-in is disabled. Use a Brave session where you are already signed in.",
  );
  const icp = process.env.WATTSNIPE_ICP ?? household.ICP;
  check(
    typeof icp === "string" && icp.length > 0,
    "Configure the household ICP before reading Powershop data.",
  );
  const full = args.includes("--full");
  const { openPinnedPage } = await import(
    join(home, "slop", "wattsnipe", "pinned-patchright.mjs")
  );
  const pinned = await openPinnedPage();
  const page = pinned.page;

  try {
    await page.goto(app + "/dashboard", {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    await page
      .waitForFunction(
        () => {
          const key = Object.keys(localStorage).find((name) =>
            name.startsWith("firebase:authUser:"),
          );
          const user = key && JSON.parse(localStorage.getItem(key));
          return (
            (user?.stsTokenManager?.expirationTime ?? 0) > Date.now() + 60000
          );
        },
        null,
        { timeout: 15000 },
      )
      .catch(() => {});
    const tokenFresh = await page.evaluate(() => {
      const key = Object.keys(localStorage).find((name) =>
        name.startsWith("firebase:authUser:"),
      );
      const user = key && JSON.parse(localStorage.getItem(key));
      return (user?.stsTokenManager?.expirationTime ?? 0) > Date.now();
    });
    check(
      tokenFresh,
      "The Powershop browser session has expired. Reopen the signed-in dashboard and retry.",
    );
    const transport = async (query, variables = {}) => {
      const result = await page.evaluate(
        async ({ endpoint, query, variables }) => {
          const key = Object.keys(localStorage).find((name) =>
            name.startsWith("firebase:authUser:"),
          );
          const user = key && JSON.parse(localStorage.getItem(key));
          const token = user?.stsTokenManager?.accessToken;
          if (!token) {
            return {
              status: 401,
              body: {
                errors: [{ message: "Existing Powershop sign-in unavailable" }],
              },
            };
          }
          const response = await fetch(endpoint, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: "Bearer " + token,
            },
            body: JSON.stringify({ query, variables }),
          });
          return { status: response.status, body: await response.json() };
        },
        { endpoint, query, variables },
      );
      if (!result || result.status < 200 || result.status >= 300) {
        throw new Error(
          "Read-only Powershop API HTTP " + (result?.status ?? "failure"),
        );
      }
      if (result.body?.errors?.length) {
        const operation =
          /^\s*query\s+(\w+)/m.exec(query)?.[1] ?? "unknown operation";
        const error = new Error(
          "Powershop read query rejected (" + operation + ")",
        );
        error.graphql = result.body.errors.map((item) => item.message);
        throw error;
      }
      return result.body?.data;
    };

    const provider = new PowershopProvider(transport);
    const selected = await provider.identify(icp);
    let frequency = "HOUR_INTERVAL",
      minutes = 60;
    try {
      const available = await provider.getFrequencies();
      if (available.includes("THIRTY_MIN_INTERVAL")) {
        frequency = "THIRTY_MIN_INTERVAL";
        minutes = 30;
      }
    } catch {
      /* The hourly fallback stays supplemental and is never split into half-hours. */
    }
    if (frequency !== "THIRTY_MIN_INTERVAL") {
      console.log(
        "Half-hour readings are unavailable. Hourly readings will be stored as supplemental data only.",
      );
    }

    const anchor = new Date(isoDate(new Date()) + "T12:00:00Z");
    anchor.setUTCDate(anchor.getUTCDate() - 2);
    const endExclusive = new Date(anchor.getTime() + 86400000);
    const yearStart = new Date(endExclusive);
    yearStart.setUTCFullYear(yearStart.getUTCFullYear() - 1);
    const days = full ? (endExclusive - yearStart) / 86400000 : 7;
    const dateOffset = (offset) => {
      const date = new Date(anchor);
      date.setUTCDate(date.getUTCDate() - offset);
      return date.toISOString().slice(0, 10);
    };
    const all = [];
    for (let offset = 0; offset < days; offset += 7) {
      const endOn = dateOffset(offset);
      const startOn = dateOffset(Math.min(days, offset + 7) - 1);
      all.push(
        ...(await provider.getMeasurements(selected, {
          startOn,
          endOn,
          frequency,
          minutes,
          pause: () => sleep(250),
        })),
      );
      await sleep(250);
    }
    const byTimestamp = new Map();
    for (const row of all) {
      if (
        byTimestamp.has(row.timestamp) &&
        byTimestamp.get(row.timestamp) !== row.kwh
      ) {
        throw new Error("Conflicting reading across adjacent date windows.");
      }
      byTimestamp.set(row.timestamp, row.kwh);
    }
    const rows = [...byTimestamp]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([timestamp, kwh]) => ({ timestamp, kwh }));
    check(rows.length > 0, "No actual interval readings returned.");

    const startOn = dateOffset(days - 1),
      endOn = dateOffset(0);
    const expectedDates = [];
    for (
      let date = new Date(startOn + "T12:00:00Z");
      date <= new Date(endOn + "T12:00:00Z");
      date.setUTCDate(date.getUTCDate() + 1)
    ) {
      expectedDates.push(date.toISOString().slice(0, 10));
    }
    const slotsByDay = new Map();
    for (const row of rows) {
      const date = isoDate(new Date(row.timestamp));
      check(
        date >= startOn && date <= endOn,
        "Measurement outside the requested Auckland dates.",
      );
      slotsByDay.set(date, (slotsByDay.get(date) ?? 0) + 1);
    }
    const coveredDates = new Set(
      expectedDates.filter((date) => {
        const next = new Date(Date.parse(date + "T00:00:00Z") + 86400000)
          .toISOString()
          .slice(0, 10);
        return (
          slotsByDay.get(date) ===
          (localMidnightUTC(next) - localMidnightUTC(date)) / (minutes * 60000)
        );
      }),
    );
    const missingDates = expectedDates.filter(
      (date) => !coveredDates.has(date),
    );
    const internalGaps = rows
      .slice(1)
      .filter(
        (row, index) =>
          Date.parse(row.timestamp) - Date.parse(rows[index].timestamp) !==
          minutes * 60000,
      ).length;
    const complete =
      minutes === 30 && missingDates.length === 0 && internalGaps === 0;
    const csv =
      "timestamp,kwh\n" +
      rows.map((row) => row.timestamp + "," + row.kwh).join("\n") +
      "\n";
    const readingsName =
      frequency === "THIRTY_MIN_INTERVAL"
        ? "powershop-half-hour.csv"
        : "powershop-hourly.csv";
    const observedKWh =
      Math.round(rows.reduce((sum, row) => sum + row.kwh, 0) * 1e6) / 1e6;

    // Refresh the private account data alongside the interval readings.
    const [agreements, billingPeriods, bills, vouchers, balance] =
      await Promise.all([
        provider.getAgreements(selected),
        provider.getBillingPeriods(selected),
        provider.getBills(selected),
        provider.getVouchers(selected),
        provider.getBalance(selected),
      ]);
    const invoiceReconciliation = reconcileInvoices(bills, rows, minutes);
    const packSummary = summarizePacks(vouchers);
    const refreshedAt = new Date().toISOString();
    const history =
      JSON.stringify(
        {
          refreshedAt,
          propertyMatchedByICP: true,
          agreements,
          billingPeriods,
          bills,
          vouchers,
          balance,
        },
        null,
        2,
      ) + "\n";
    const manifest =
      JSON.stringify(
        {
          source: "Powershop authenticated, read-only GraphQL API",
          refreshedAt,
          frequency,
          unit: "kWh",
          quality: "ACTUAL only",
          startOnInclusive: startOn,
          endOnInclusive: endOn,
          expectedLocalDates: expectedDates.length,
          coveredLocalDates: coveredDates.size,
          firstTimestamp: rows[0].timestamp,
          lastTimestamp: rows.at(-1).timestamp,
          missingLocalDates: missingDates,
          intervals: rows.length,
          internalGaps,
          observedKWh,
          complete,
          icpMatched: true,
          invoiceReconciliation,
          packs: packSummary,
          stayingPower: summarizeStayingPower(vouchers),
          agreementRateAudit: auditAgreementRates(agreements, bills),
        },
        null,
        2,
      ) + "\n";
    await atomicPrivateWrite(readingsName, csv);
    await atomicPrivateWrite("powershop-account-history.json", history);
    await atomicPrivateWrite("powershop-meter-manifest.json", manifest);
    console.log(
      `Retrieved ${rows.length} actual ${minutes}-minute intervals across ${coveredDates.size}/${expectedDates.length} requested Auckland dates; ${complete ? "range complete" : "annual baseline withheld"}.`,
    );
  } finally {
    await pinned.close();
  }
}

if (args.includes("--self-test")) {
  const node = {
    startAt: "2026-11-30T11:00:00Z",
    endAt: "2026-11-30T11:30:00Z",
    value: "0.500000000000000000",
    unit: "kwh",
    metaData: { utilityFilters: { readingQuality: "ACTUAL" } },
  };
  assert.equal(normalizeMeasurements([node, node], 30)[0].kwh, 0.5);
  assert.equal(
    normalizeMeasurements([{ ...node, value: "5e-1" }], 30)[0].kwh,
    0.5,
  );
  assert.throws(() => normalizeMeasurements([{ ...node, value: "NaN" }], 30));
  assert.throws(() => normalizeMeasurements([{ ...node, value: "1e999" }], 30));
  assert.throws(() => normalizeMeasurements([{ ...node, value: "-1e-3" }], 30));
  assert.throws(() => normalizeMeasurements([{ ...node, unit: "Wh" }], 30));
  assert.throws(() =>
    normalizeMeasurements([node, { ...node, value: "0.6" }], 30),
  );
  assert.equal(
    normalizeMeasurements(
      [
        {
          ...node,
          metaData: { utilityFilters: { readingQuality: "ESTIMATED" } },
        },
      ],
      30,
    ).length,
    0,
  );
  assert.throws(() => normalizeMeasurements([node], 60));
  assert.equal(
    localMidnightUTC("2026-04-06") - localMidnightUTC("2026-04-05"),
    25 * 3600000,
  );
  assert.equal(
    localMidnightUTC("2026-09-28") - localMidnightUTC("2026-09-27"),
    23 * 3600000,
  );
  console.log("Meter adapter self-tests passed.");
} else {
  try {
    await runMeter();
  } catch (error) {
    const detail = error.graphql?.length
      ? error.message + ": " + error.graphql.join("; ")
      : error.message;
    console.error(
      "Meter retrieval unavailable: " +
        String(detail)
          .split("\n")[0]
          .replace(/https?:\/\/\S+/g, "[redacted]"),
    );
    process.exitCode = 1;
  }
}
