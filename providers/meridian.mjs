export const meridianSource = "https://join.meridianenergy.nz/";

export function meridianRates(text, user) {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const levy = lines.find((line) => line.includes("Authority levy"));
  if (
    !lines.includes("Plans and pricing") ||
    !levy ||
    !levy.includes("including GST")
  ) {
    throw Error("Meridian pricing or tax basis missing");
  }
  const rows = [];

  for (const name of ["Freedom", "Night Saver"]) {
    const start = lines.indexOf(name + " " + user);
    if (start === -1) {
      continue;
    }
    const end = lines.indexOf("Select this plan", start);
    const card = lines.slice(start, end);
    if (
      end === -1 ||
      !card.includes("Rates include GST and EA levy *") ||
      !card.includes("Open term contract")
    ) {
      throw Error("Incomplete or changed Meridian price card");
    }
    const charge = (label, unit) => {
      const i = card.indexOf(label);
      const match = card[i + 1]?.match(/^\$(\d+(?:\.\d+)?) \/ (day|kWh)$/);
      if (i === -1 || !match || match[2] !== unit) {
        throw Error("Meridian price missing: " + label);
      }
      return Number(match[1]);
    };
    const nightSaver = name === "Night Saver";
    const grid = card.slice(
      card.indexOf("Your rates") + 1,
      card.indexOf("Rates include GST and EA levy *"),
    );
    if (grid.length !== (nightSaver ? 6 : 4)) {
      throw Error("Unexpected Meridian import charges");
    }
    const daily = charge("Daily Charge", "day");
    const peak = charge(nightSaver ? "Day (7am - 9pm)" : "Economy 24", "kWh");
    const offPeak = nightSaver ? charge("Night (9pm - 7am)", "kWh") : peak;
    const credit = card
      .map((line) =>
        line.match(/^\$(\d+) credit every month for (\d+) months\*\*$/),
      )
      .find(Boolean);
    const exportRates = card.slice(
      card.indexOf("Solar buy-back rates") + 1,
      card.indexOf("Need help understanding rates?"),
    );
    const exportNote =
      exportRates.length === 5 &&
      exportRates[0] === "Year round" &&
      exportRates[2] === "Winter peaks^"
        ? " Solar buy-back " +
          exportRates[1] +
          " year-round and " +
          exportRates[3] +
          " in the published winter peak windows."
        : "";
    rows.push({
      Name: name + " — " + user + " User",
      Daily: daily,
      Peak: peak,
      OffPeak: offPeak,
      PeakSchedule: nightSaver ? "Night rate daily 21:00–07:00" : "Anytime",
      Bands: nightSaver
        ? [
            [0, 420, offPeak],
            [420, 1260, peak],
            [1260, 1440, offPeak],
          ].map(([Start, End, Rate]) => ({ Start, End, Rate }))
        : undefined,
      ExactICP: true,
      PublishedComplete: true,
      IntroCreditMonthly: credit ? Number(credit[1]) : undefined,
      IntroCreditMonths: credit ? Number(credit[2]) : undefined,
      Restriction:
        user === "Low" ? "Low-user usage and residence requirements" : "",
      Note:
        "Exact ICP, open term, main home. Includes GST and EA levy." +
        (credit
          ? " " + credit[0].slice(0, -2) + " for eligible new customers."
          : "") +
        exportNote,
    });
  }

  if (!rows.length) {
    throw Error("Meridian returned no supported plans for " + user + " usage");
  }
  return rows;
}

export async function liveMeridian(page, { ICP }) {
  const wait = async (condition, arg, timeout = 10000) => {
    const until = Date.now() + timeout;
    do {
      if (await page.evaluate(condition, arg)) {
        return;
      }
      await page.waitForTimeout(300);
    } while (Date.now() < until);
    throw Error("Meridian price preview did not render");
  };
  const select = (selector, label) =>
    page.evaluate(
      ({ selector, label }) => {
        const control = [...document.querySelectorAll(selector)].findLast(
          (el) =>
            el.getBoundingClientRect().width && el.innerText?.trim() === label,
        );
        if (!control) {
          throw Error("Missing Meridian control " + label);
        }
        control.click();
      },
      { selector, label },
    );
  const next = () => select("button", "Continue");
  await page.goto(meridianSource, {
    waitUntil: "domcontentloaded",
    timeout: 20000,
  });
  await wait(() =>
    [...document.querySelectorAll("[role=radio]")].some(
      (e) => e.innerText === "Home",
    ),
  );
  await select("[role=radio]", "Home");
  await next();
  const input = page.getByPlaceholder("Start typing...", { exact: true });
  await input.fill(ICP, { timeout: 8000 });
  await wait(
    (icp) =>
      document.body.innerText.includes(icp) &&
      document.body.innerText.includes("We’re able to supply electricity at:"),
    ICP,
  );
  await select("[role=radio]", "Main home – primary residence");
  await next();
  await wait(() => document.body.innerText.includes("Freedom Standard"));
  const text = () => page.evaluate(() => document.body.innerText);
  const standard = meridianRates(await text(), "Standard");
  await select("button,[role=radio],label,span,div", "Low");
  await wait(() => document.body.innerText.includes("Freedom Low"));
  const rows = [...standard, ...meridianRates(await text(), "Low")];
  return {
    Retailer: "Meridian Energy",
    Source: meridianSource,
    Status: "Exact ICP main-home price preview",
    ConditionalRates: rows,
  };
}
