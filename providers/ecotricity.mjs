export const ecotricitySource = "https://onboarding.ecotricity.co.nz/";

const listPath = "/cgi-bin/RESTPLAN/plan/list_unbundle/";

const labels = new Set([
  "Anytime usage",
  "Peak Usage",
  "Off Peak Usage",
  "EA Levy",
  "Transmission Charge",
  "Admin & climate positive certification",
  "Metering Fee",
  "Daily Network Charges",
]);

const centsToNZD = (cents) => Number((cents * 0.0115).toFixed(9));

function charges(rows) {
  const result = {};

  for (const {
    charge_description: label,
    register_type: register,
    unit,
    price,
  } of rows) {
    if (
      register === "EG" &&
      unit === "cents/kWh" &&
      Number.isFinite(price) &&
      price <= 0
    ) {
      continue;
    }
    const expected = [
      "Admin & climate positive certification",
      "Metering Fee",
      "Daily Network Charges",
    ].includes(label)
      ? "cents/d"
      : "cents/kWh";
    if (
      register ||
      !labels.has(label) ||
      unit !== expected ||
      !Number.isFinite(price) ||
      price < 0 ||
      label in result
    ) {
      throw Error("Unexpected Ecotricity tariff component");
    }
    result[label] = price;
  }

  return result;
}

function expectedCents(plan, month, weekday, hour, retail, network) {
  const eveningNetwork = month >= 5 && month <= 9 && hour >= 17 && hour < 22;
  const morningNetwork = month >= 6 && month <= 8 && hour >= 7 && hour < 11;
  const distribution =
    eveningNetwork || morningNetwork
      ? network["Peak Usage"]
      : network["Off Peak Usage"];
  const peakRetail =
    weekday && ((hour >= 7 && hour < 11) || (hour >= 17 && hour < 21));
  const supply =
    retail["Anytime usage"] ??
    retail[peakRetail ? "Peak Usage" : "Off Peak Usage"];
  const cents =
    distribution + supply + retail["EA Levy"] + network["Transmission Charge"];
  if (!Number.isFinite(cents) || cents <= 0) {
    throw Error("Incomplete Ecotricity import tariff " + plan.price_plan);
  }
  return cents;
}

export function ecotricityTariff(plan, charts, date, low) {
  if (
    plan.network !== "UNET" ||
    plan.price_category !== "WRHSC" ||
    !/^(?:UNET_ANY|UNET_OFPK)_(?:STD|LOW)_\d{6}_T0$/.test(plan.price_plan) ||
    plan.price_plan.includes("_LOW_") !== low
  ) {
    throw Error("Unsupported Ecotricity network plan");
  }
  const retail = charges(plan.retail_rates);
  const bands = [],
    monthsSeen = new Set(),
    tariffs = [];
  let daily;

  for (const season of plan.seasons) {
    const start = new Date(season.start + "T00:00:00Z"),
      end = new Date(season.end + "T00:00:00Z");
    if (
      !Number.isFinite(+start) ||
      !Number.isFinite(+end) ||
      start.getUTCDate() !== 1 ||
      start > end
    ) {
      throw Error("Invalid Ecotricity season");
    }
    const next = new Date(+end + 86400000);
    if (
      next.getUTCDate() !== 1 ||
      next.getUTCFullYear() - start.getUTCFullYear() > 1
    ) {
      throw Error("Invalid Ecotricity season end");
    }
    const network = charges(
      plan.network_rates.filter(
        (row) => row.valid_start <= season.start && row.valid_end >= season.end,
      ),
    );
    const currentDaily =
      retail["Admin & climate positive certification"] +
      retail["Metering Fee"] +
      network["Daily Network Charges"];
    if (
      !Number.isFinite(currentDaily) ||
      (daily !== undefined && daily !== currentDaily)
    ) {
      throw Error("Ecotricity standing charges changed between seasons");
    }
    daily = currentDaily;
    const months = [];
    for (
      const d = new Date(start);
      d <= end;
      d.setUTCMonth(d.getUTCMonth() + 1)
    ) {
      const month = d.getUTCMonth() + 1;
      if (monthsSeen.has(month)) {
        throw Error("Overlapping Ecotricity seasonal rate bands");
      }
      months.push(month);
      monthsSeen.add(month);
    }
    for (const [key, days] of [
      ["wd", [1, 2, 3, 4, 5]],
      ["we", [0, 6]],
    ]) {
      const heights = charts[season.start + "/" + key];
      if (heights?.length !== 48 || heights.some((h) => h < 1)) {
        throw Error("Unreadable Ecotricity tariff chart");
      }
      const weekday = key === "wd";
      const amounts = Array.from({ length: 48 }, (_, i) =>
        expectedCents(plan, months[0], weekday, i / 2, retail, network),
      );
      // The graph uses a linear axis with zero at the bottom of each import bar.
      // Cross-check the published component schedule against all 48 import bars.
      const scale = heights[0] / amounts[0];
      for (let i = 0; i < 48; i++) {
        if (
          Math.abs(heights[i] - amounts[i] * scale) > 1.75 ||
          months.some(
            (month) =>
              expectedCents(plan, month, weekday, i / 2, retail, network) !==
              amounts[i],
          )
        ) {
          throw Error("Ecotricity quoted chart and tariff components disagree");
        }
        const rate = centsToNZD(amounts[i]);
        const previous = bands.at(-1);
        if (i && previous.Rate === rate) {
          previous.End += 30;
        } else {
          bands.push({
            Days: days,
            Months: months,
            Start: i * 30,
            End: (i + 1) * 30,
            Rate: rate,
          });
        }
        tariffs.push(rate);
      }
    }
  }

  const from = plan.seasons[0]?.start,
    to = plan.seasons.at(-1)?.end;
  if (monthsSeen.size !== 12 || !from || date < from || date > to) {
    throw Error("Ecotricity annual chart is incomplete or expired");
  }
  const name = plan.price_plan.includes("_ANY_") ? "ecoANYTIME" : "ecoSAVER";
  return {
    ID: plan.price_plan,
    Name: name + " — " + (low ? "Low User" : "Standard User"),
    ExactICP: true,
    Daily: centsToNZD(daily),
    Peak: Math.max(...tariffs),
    OffPeak: Math.min(...tariffs),
    Bands: bands,
    PeakSchedule: "Seasonal weekday and weekend bands",
    PublishedComplete: true,
    Restriction: low ? "Low-user usage and residence requirements" : "",
    Note:
      "Exact ICP. GST-inclusive rates from " +
      from +
      " to " +
      to +
      ". Includes distribution, transmission, EA levy, metering and administration. Peak and off-peak columns show the highest and lowest rates across the schedule.",
  };
}

async function chartHeights(page, plan) {
  const paths = plan.seasons.flatMap(({ start, end }) =>
    ["wd", "we"].map((day) => {
      const template = plan["timeframes_chart_" + day];
      if (
        !/^\/timeframeimages_ecotricity\/[A-Z0-9_-]+-SSSSSSSS-EEEEEEEE-(?:WD|WE)\.png$/.test(
          template,
        )
      ) {
        throw Error("Unrecognized Ecotricity tariff chart URL");
      }
      return [
        start + "/" + day,
        template
          .replace("SSSSSSSS", start.replaceAll("-", ""))
          .replace("EEEEEEEE", end.replaceAll("-", "")),
      ];
    }),
  );
  const results = await page.evaluate(
    async (paths) =>
      Promise.all(
        paths.map(async ([key, path]) => {
          const response = await fetch(path, {
            signal: AbortSignal.timeout(8000),
          });
          if (
            !response.ok ||
            response.headers.get("content-type") !== "image/png"
          ) {
            throw Error("Ecotricity tariff chart unavailable");
          }
          const image = await createImageBitmap(await response.blob());
          if (image.width !== 924 || image.height !== 682) {
            throw Error("Ecotricity graph dimensions changed");
          }
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext("2d");
          context.drawImage(image, 0, 0);
          const { data } = context.getImageData(
            0,
            0,
            image.width,
            image.height,
          );
          const heights = Array.from({ length: 48 }, (_, i) => {
            const x = Math.round(70 + 17.33 * i);
            let blue = 0;
            for (let y = 96; y < 450; y++) {
              const pixel = (y * image.width + x) * 4;
              const [r, g, b] = data.subarray(pixel, pixel + 3);
              if (b > r + 22 && g > r + 12) {
                blue++;
              }
            }
            return blue;
          });
          return [key, heights];
        }),
      ),
    paths,
  );
  return Object.fromEntries(results);
}

export async function liveEcotricity(page, { ICP }, date) {
  await page.goto(ecotricitySource, {
    waitUntil: "domcontentloaded",
    timeout: 20000,
  });
  await page.locator("#icpNumber").waitFor({ state: "visible", timeout: 9000 });
  await page.evaluate(() => {
    for (const id of [
      "clientTypeRes",
      "pvType-gridonly",
      "existingcustomerno",
    ]) {
      document.getElementById(id).click();
    }
  });
  await page.locator("#icpNumber").fill(ICP);
  const click = (label) =>
    page.evaluate(
      (label) =>
        [...document.querySelectorAll("button")]
          .find((button) => button.innerText.trim() === label)
          .click(),
      label,
    );
  const lookup = page.waitForResponse(
    (r) =>
      r.url() === ecotricitySource + "cgi-bin/RESTICP/energy/" + ICP && r.ok(),
    { timeout: 15000 },
  );
  const [connection] = await Promise.all([lookup, click("Find my site")]);
  if ((await connection.json()).content?.network?.icpNumber !== ICP) {
    throw Error("Ecotricity returned a different ICP");
  }
  await page
    .getByRole("button", { name: "That's my site", exact: true })
    .waitFor({ timeout: 8000 });
  const visible = await page.evaluate(
    (icp) => document.body.innerText.includes(icp),
    ICP,
  );
  if (!visible) {
    throw Error("Ecotricity confirmation omitted the ICP");
  }
  await page.evaluate(
    (icp) =>
      [...document.querySelectorAll("label")]
        .find((label) => label.innerText.includes(icp))
        ?.click(),
    ICP,
  );
  const preview = page.waitForResponse(
    (r) => {
      const url = new URL(r.url());
      return (
        url.origin === new URL(ecotricitySource).origin &&
        url.pathname === listPath &&
        url.searchParams.get("icpNumber") === ICP &&
        r.ok()
      );
    },
    { timeout: 28000 },
  );
  const [response] = await Promise.all([preview, click("That's my site")]);
  const quote = await response.json();
  if (quote.returnCode?.ID !== 0 || quote.content?.length !== 1) {
    throw Error("Ecotricity tariff preview unavailable");
  }
  const { default: standard, alternative, plan_list: plans } = quote.content[0];
  const anytime = plans.filter((plan) =>
    plan.price_plan.startsWith("UNET_ANY_"),
  );
  const rows = await Promise.all(
    [standard, alternative, ...anytime].map(async (plan) =>
      ecotricityTariff(
        plan,
        await chartHeights(page, plan),
        date,
        plan.price_plan.includes("_LOW_"),
      ),
    ),
  );
  return {
    Retailer: "Ecotricity",
    Source: ecotricitySource,
    Status: "Exact ICP seasonal ecoANYTIME and ecoSAVER previews",
    ConditionalRates: rows,
  };
}
