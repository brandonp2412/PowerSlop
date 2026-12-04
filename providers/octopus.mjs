// Public rates-only flow. Stop on the price cards, before selecting a plan.
export const octopusSource = "https://octopusenergy.nz/signup?rates";

const schedules = {
  "Octopus Flexi": {
    weekdays: [
      [0, 7, "Night"],
      [7, 11, "Peak"],
      [11, 17, "Off-peak"],
      [17, 21, "Peak"],
      [21, 23, "Off-peak"],
      [23, 24, "Night"],
    ],
    weekends: [
      [0, 7, "Night"],
      [7, 23, "Off-peak"],
      [23, 24, "Night"],
    ],
    terms:
      "OctopusFlexi Weekdays Peak: 7am-11am & 5pm-9pm Off-peak: 11am-5pm & 9pm-11pm Night: 11pm-7am Weekends Off-peak: 7am-11pm Night: 11pm-7am",
  },
  "Octopus Free Lunch": {
    everyday: [
      [0, 7, "Off-peak"],
      [7, 11, "Peak"],
      [11, 14, "Free lunch"],
      [14, 17, "Off-peak"],
      [17, 21, "Peak"],
      [21, 24, "Off-peak"],
    ],
    terms:
      "Octopus Free Lunch Everyday Peak: 7am-11am & 5pm-9pm Free Lunch: 11am-2pm Off-peak: 2pm-5pm & 9pm-7am",
  },
};

export function octopusRates({ text, gst, rounded }, icp, user) {
  const lines = text
    .split(/\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const normalized = lines.join(" ").replace(/[–—]/g, "-");
  if (
    !gst ||
    rounded ||
    !lines.includes("ICP: " + icp) ||
    !normalized.includes("Rates displayed above include the EA Levy.")
  ) {
    throw Error(
      "Octopus ICP, tax, levy or full-precision quote could not be verified",
    );
  }
  const ids = lines
    .map((line, index) => (line.startsWith("Plan ID: ") ? index : -1))
    .filter((index) => index >= 0);
  if (!ids.length) {
    throw Error("No Octopus price cards");
  }
  return ids.map((index) => {
    const name = lines
      .slice(0, index)
      .findLast((line) => Object.hasOwn(schedules, line));
    const schedule = schedules[name];
    const id = lines[index].slice("Plan ID: ".length);
    const planType = name === "Octopus Free Lunch" ? "_FREELUNCH" : "";
    if (
      !schedule ||
      !normalized.includes(schedule.terms) ||
      !new RegExp(
        "^OCTO[0-9]{6}_RES" +
          planType +
          "_" +
          (user === "Standard User" ? "STD" : "LOW") +
          "$",
      ).test(id)
    ) {
      throw Error("Unsupported Octopus plan or time bands");
    }
    const end = lines.indexOf("Choose this plan", index);
    if (end < 0) {
      throw Error("Incomplete Octopus card");
    }
    const card = lines.slice(index, end);
    const charge = (label) => {
      const i = card.indexOf(label);
      const amount = card[i + 1];
      const unit = label === "Daily charge" ? "/day" : "/kWh";
      if (i < 0 || !/^\$\d+\.\d+$/.test(amount) || card[i + 2] !== unit) {
        throw Error("Missing Octopus " + label + " charge");
      }
      return Number(amount.slice(1));
    };
    const bands = [];
    for (const [key, days] of Object.entries({
      everyday: [],
      weekdays: [1, 2, 3, 4, 5],
      weekends: [0, 6],
    })) {
      for (const [start, end, label] of schedule[key] ?? []) {
        const rate = charge(label);
        if (label === "Free lunch" && rate !== 0) {
          throw Error("Octopus Free Lunch is no longer zero-rated");
        }
        bands.push({
          Days: days,
          Start: start * 60,
          End: end * 60,
          Rate: rate,
        });
      }
    }
    const lunch = name === "Octopus Free Lunch";
    return {
      Name: name + " — " + user,
      ID: id,
      Daily: charge("Daily charge"),
      Bands: bands,
      Peak: charge("Peak"),
      OffPeak: charge("Off-peak"),
      PeakSchedule: lunch
        ? "Daily peak 07:00–11:00 and 17:00–21:00"
        : "Weekday peak 07:00–11:00 and 17:00–21:00",
      FreeUsageWeeklyLimitKWh: lunch ? 200 : 0,
      ExactICP: true,
      PublishedComplete: true,
      Restriction:
        user === "Low User" ? "Low-user usage and residence requirements" : "",
      Note:
        "Exact ICP, main home without solar; GST and EA levy included. Open term. Plan ID " +
        id +
        (lunch
          ? ". Free 11:00–14:00 daily under [fair-use terms](https://octopusenergy.nz/legal/octopus-free-lunch-terms-and-conditions)."
          : ". Night 23:00–07:00 daily at $" + charge("Night") + "/kWh."),
    };
  });
}

export async function liveOctopus(page, { ICP }) {
  const url = new URL(
    "signup/" + encodeURIComponent(ICP) + "?rates",
    octopusSource,
  );
  const response = await page.goto(url.href, {
    waitUntil: "domcontentloaded",
    timeout: 20000,
  });
  if (!response?.ok() || new URL(page.url()).pathname !== url.pathname) {
    throw Error("Octopus property lookup failed");
  }
  const waitFor = async (ready, timeout) => {
    const until = Date.now() + timeout;
    do {
      try {
        if (await page.evaluate(ready)) {
          return;
        }
      } catch (error) {
        if (
          !String(error.message).includes("Execution context was destroyed")
        ) {
          throw error;
        }
      }
      await page.waitForTimeout(250);
    } while (Date.now() < until);
    throw Error("Octopus rate preview did not render");
  };
  // Wait for the property response, not a fixed delay. Never accept another ICP.
  await page.waitForFunction(
    (icp) =>
      document.body.innerText.includes("ICP: " + icp) &&
      document.body.innerText.includes("We can supply electricity to:") &&
      Boolean(document.querySelector("input[name=propertyType][value=home]")) &&
      Boolean(document.querySelector("input[name=hasSolar][value=false]")),
    ICP,
    { timeout: 18000 },
  );
  await page.evaluate(() => {
    document.querySelector("input[name=propertyType][value=home]").click();
    document.querySelector("input[name=hasSolar][value=false]").click();
  });
  await waitFor(
    () =>
      [...document.querySelectorAll("button")].some(
        (button) => button.innerText === "Continue" && !button.disabled,
      ),
    8000,
  );
  await page.evaluate(() =>
    [...document.querySelectorAll("button")]
      .find((button) => button.innerText === "Continue")
      .click(),
  );
  await waitFor(
    () => Boolean(document.querySelector("input[name=isRatesRounded]")),
    15000,
  );
  await page.evaluate(() => {
    const rounding = document.querySelector("input[name=isRatesRounded]");
    if (rounding.checked) {
      rounding.click();
    }
    const gst = document.querySelector("input[name=isRatesWithGST]");
    if (!gst.checked) {
      gst.click();
    }
    [...document.querySelectorAll("button")]
      .find((b) => b.innerText === "What time of use periods apply?")
      .click();
  });
  const capture = () =>
    page.evaluate(() => ({
      text: document.body.innerText,
      gst: document.querySelector("input[name=isRatesWithGST]").checked,
      rounded: document.querySelector("input[name=isRatesRounded]").checked,
    }));
  await waitFor(
    () => document.body.innerText.includes("Weekends\nOff-peak:"),
    8000,
  );
  const standard = await capture();
  const rows = octopusRates(standard, ICP, "Standard User");
  await page.evaluate(() =>
    [...document.querySelectorAll("label, button")]
      .find((e) => e.innerText.trim() === "Low User")
      .click(),
  );
  await waitFor(
    () =>
      (() => {
        const ids =
          document.body.innerText.match(
            /Plan ID: OCTO\d{6}_RES(?:_FREELUNCH)?_(?:LOW|STD)/g,
          ) ?? [];
        return ids.length === 2 && ids.every((id) => id.endsWith("_LOW"));
      })(),
    8000,
  );
  rows.push(...octopusRates(await capture(), ICP, "Low User"));
  return {
    Retailer: "Octopus Energy",
    Source: octopusSource,
    Status: "Exact ICP rates-only quote; qualified main home without solar",
    ConditionalRates: rows,
  };
}
