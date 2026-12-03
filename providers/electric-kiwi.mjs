export const kiwiSource = "https://www.electrickiwi.co.nz/power/prices";

const mobileURL = "https://www.electrickiwi.co.nz/mobile/how-it-works";

const sundayTermsURL =
  "https://www.electrickiwi.co.nz/legal/power/sunday-saver-terms";

const plansURL = "https://www.electrickiwi.co.nz/power/plans";

const api = "https://api.electrickiwi.co.nz";

const servicePath = "/join/power/v3/";

const daySets = {
  "Every day": [0, 1, 2, 3, 4, 5, 6],
  Weekdays: [1, 2, 3, 4, 5],
  Weekends: [0, 6],
  Saturdays: [6],
  Sundays: [0],
};

function minutes(token) {
  const [, h, m, zone] =
    token.match(/^(1[012]|[1-9])(?::([0-5][0-9]))?(am|pm)$/i) ?? [];
  if (!h) {
    throw Error("Electric Kiwi time format changed");
  }
  return (
    ((Number(h) % 12) + (zone.toLowerCase() === "pm" ? 12 : 0)) * 60 +
    Number(m ?? 0)
  );
}

function usageGrid(tou) {
  if (
    !Array.isArray(tou.interval_types) ||
    new Set(tou.interval_types).size !== tou.interval_types.length
  ) {
    throw Error("Missing Electric Kiwi bands");
  }
  const grid = Array.from({ length: 7 }, () => Array(48).fill(undefined));

  for (const type of tou.interval_types) {
    const band = tou[type],
      rate = Number(band?.variable_incl_gst);
    if (!/^\d+\.\d+$/.test(band?.variable_incl_gst) || !band.display_text) {
      throw Error("Invalid Electric Kiwi usage rate");
    }
    for (const [day, ranges] of Object.entries(band.display_text)) {
      const days = daySets[day];
      if (!days) {
        throw Error("Unknown Electric Kiwi day group");
      }
      for (const range of ranges.split(",")) {
        const [a, b, ...rest] = range.trim().split(/\s*[-–]\s*/);
        if (!a || !b || rest.length) {
          throw Error("Invalid Electric Kiwi time range");
        }
        const start = minutes(a),
          end = b === "11:59pm" ? 1440 : minutes(b);
        if (start % 30 || end % 30 || start === end) {
          throw Error("Invalid Electric Kiwi half-hour band");
        }
        for (const d of days) {
          // The quoted Weekdays overnight window includes early Monday
          // and late Friday. Weekend windows describe their own days.
          const ranges =
            end > start
              ? [[start, end]]
              : [
                  [start, 1440],
                  [0, end],
                ];
          for (const [from, to] of ranges) {
            for (let i = from / 30; i < to / 30; i++) {
              if (grid[d][i] !== undefined) {
                throw Error("Overlapping Electric Kiwi bands");
              }
              grid[d][i] = rate;
            }
          }
        }
      }
    }
  }

  if (grid.some((day) => day.some((x) => x === undefined))) {
    throw Error("Incomplete Electric Kiwi time bands");
  }
  return grid;
}

export function kiwiSundayBundle(mobile, terms) {
  const normalize = (text) => text.replace(/\s+/g, " ");
  const rate = normalize(mobile).match(
    /Start each month with 5 GBs of max speed data for \$(\d+\.\d{2}) per day/i,
  );
  const contract = normalize(terms);
  if (
    !rate ||
    !/available to new Electric Kiwi customers/i.test(contract) ||
    !/active Electric Kiwi Broadband or Mobile service bundled/i.test(
      contract,
    ) ||
    !/For your first 12 months|for the first 12 months/i.test(contract) ||
    !/move to half price rates/i.test(contract)
  ) {
    return undefined;
  }
  return Number(rate[1]);
}

export function kiwiRates(
  quote,
  connection,
  icp,
  date,
  freeHour,
  sundayPrepay,
  sundayMobileDaily,
) {
  if (
    connection?.icp_identifier !== icp ||
    connection.we_can_supply !== 1 ||
    quote?.service_type !== "electricity" ||
    !Array.isArray(quote.pricing_plans) ||
    !quote.pricing_plans.length
  ) {
    throw Error("Electric Kiwi quote did not qualify");
  }
  const names = {
    everyday_tou: "Everyday",
    movemaster_tou: "MoveMaster",
    prepay_tou: "Sunday Saver",
  };
  return quote.pricing_plans.map((row) => {
    const name = names[row.contract_type],
      low = row.plan_type === "low",
      sunday = name === "Sunday Saver";
    const effective = row.pricing_plan_name?.match(
      / - (\d{2})\/(\d{2})\/(\d{4}) - Y$/,
    );
    const iso =
      effective && [effective[3], effective[2], effective[1]].join("-");
    const tou = row.tou_plus;
    if (
      !name ||
      row.signup_price_plan_label !== name ||
      !["standard", "low"].includes(row.plan_type) ||
      row.pricing_type !== "tou_plus" ||
      row.is_solar_tou !== false ||
      !iso ||
      iso > date ||
      !/^\d+\.\d+$/.test(tou?.fixed_incl_gst) ||
      !/All Inclusive Residential/i.test(row.price_plan_desc)
    ) {
      throw Error("Unsupported Electric Kiwi price plan");
    }
    const grid = usageGrid(tou),
      bands = [];
    if (freeHour) {
      for (const rates of grid) {
        rates[42] = 0;
        rates[43] = 0;
      }
    }
    for (const [day, rates] of grid.entries()) {
      for (let i = 0; i < 48; i++) {
        if (i && bands.at(-1).Rate === rates[i]) {
          bands.at(-1).End += 30;
        } else {
          bands.push({
            Days: [day],
            Start: i * 30,
            End: (i + 1) * 30,
            Rate: rates[i],
          });
        }
      }
    }
    return {
      ID: String(row.id),
      Name: name + " — " + (low ? "Low" : "Standard") + " User",
      Daily: Number(tou.fixed_incl_gst),
      Peak: Math.max(...grid.flat()),
      OffPeak: Math.min(...grid.flat()),
      IntroBundleDaily:
        sunday && freeHour && sundayPrepay && sundayMobileDaily > 0
          ? sundayMobileDaily
          : undefined,
      Bands: bands,
      PeakSchedule:
        "Published half-hour bands" +
        (freeHour ? " with free 21:00–22:00" : ""),
      ExactICP: true,
      PublishedComplete: !sunday && freeHour,
      Restriction: sunday
        ? "Requires eligible broadband or mobile bundle and advance payment"
        : low
          ? "Low-user usage and residence requirements"
          : "",
      Note:
        "Exact ICP. GST-inclusive electricity rates, effective " +
        iso +
        ". " +
        (freeHour
          ? "Assumes the customer selects 21:00–22:00 daily for Hour of Power. "
          : "Hour of Power terms could not be verified. ") +
        (sunday
          ? "Free Sundays for the first 12 months with an eligible bundle and advance payment" +
            (sundayPrepay ? " of $" + sundayPrepay : "") +
            ". " +
            (sundayMobileDaily
              ? "[Choice mobile pricing](" +
                mobileURL +
                "). [Sunday Saver terms](" +
                sundayTermsURL +
                ")."
              : "Subscription cost is unresolved.")
          : ""),
    };
  });
}

export async function liveElectricKiwi(page, { ICP, Property }, date) {
  await page.goto(plansURL, { waitUntil: "domcontentloaded", timeout: 12000 });
  const terms = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  const freeHour =
    /free off-peak hour, every single day/i.test(terms) &&
    /pick any hour between 9am\s*(?:[-–—]|to)\s*5pm or 9pm\s*(?:[-–—]|to)\s*7am, including weekends/i.test(
      terms,
    );
  const sundayPrepay = terms.match(
    /Pay \$(\d+) in advance and get free power every Sunday for your first 12 months when you bundle Electricity with Broadband or Mobile/i,
  )?.[1];
  await page.goto(kiwiSource, {
    waitUntil: "domcontentloaded",
    timeout: 12000,
  });
  const parts = Property.trim().match(
    /^(?:\w+\s+)?(\d+)\s+(\d+\S*)\s+(\S+\s+\S+)\s+(\S+)/,
  );
  const search = parts
    ? parts[1] + "/" + parts[2] + " " + parts[3] + " " + parts[4]
    : Property;
  const input = page.locator("gmp-place-autocomplete input");
  await input.fill(search, { timeout: 6000 });
  await page
    .locator("gmp-place-autocomplete [role=option]")
    .first()
    .waitFor({ timeout: 9000 });
  const discovery = page.waitForResponse(
    (r) => r.url() === api + servicePath + "connection/discovery" && r.ok(),
    { timeout: 22000 },
  );
  const submit = async () => {
    await input.press("ArrowDown");
    await input.press("Enter");
    await page.evaluate(() =>
      [...document.querySelectorAll("button")]
        .find((b) => b.innerText.trim() === "Go")
        ?.click(),
    );
  };
  const [response] = await Promise.all([discovery, submit()]);
  const connections = (await response.json()).data?.connections?.filter(
    (row) => row.icp_identifier === ICP,
  );
  if (connections?.length !== 1) {
    throw Error("Electric Kiwi address did not resolve to exact ICP");
  }
  const authorization = (await response.request().allHeaders()).authorization;
  if (
    !authorization ||
    new URL(page.url()).hostname !== "join.electrickiwi.co.nz"
  ) {
    throw Error("Electric Kiwi public quote session missing");
  }
  const [validation, detail, quote] = await page.evaluate(
    async ({ api, servicePath, authorization, icp }) => {
      const results = [];
      for (const endpoint of [
        "connection/validation",
        "connection/validate",
        "priceplans",
      ]) {
        const r = await fetch(
          api + servicePath + endpoint + "/" + encodeURIComponent(icp),
          {
            headers: {
              Accept: "application/json",
              Authorization: authorization,
            },
            signal: AbortSignal.timeout(7000),
          },
        );
        if (!r.ok) {
          throw Error("Electric Kiwi " + endpoint + " HTTP " + r.status);
        }
        results.push((await r.json()).data);
      }
      return results;
    },
    { api, servicePath, authorization, icp: ICP },
  );
  if (detail?.icp_identifier !== ICP || detail.response !== "success") {
    throw Error("Electric Kiwi returned a different connection");
  }
  let sundayMobileDaily;

  try {
    async function publicText(url) {
      const response = await page.goto(url, {
        waitUntil: "domcontentloaded",
        timeout: 9000,
      });
      return response?.ok()
        ? await page.locator("body").innerText({ timeout: 4000 })
        : "";
    }
    sundayMobileDaily = kiwiSundayBundle(
      await publicText(mobileURL),
      await publicText(sundayTermsURL),
    );
  } catch {
    /* Electricity rates remain valid independently of the bundle pages. */
  }

  const rows = kiwiRates(
    quote,
    validation?.service_type?.power,
    ICP,
    date,
    freeHour,
    sundayPrepay,
    sundayMobileDaily,
  );
  return {
    Retailer: "Electric Kiwi",
    Source: kiwiSource,
    Status: rows.some((row) => row.IntroBundleDaily)
      ? "Exact ICP electricity prices and first-year Sunday Saver mobile scenario."
      : "Exact ICP electricity prices; the Sunday Saver bundle remains partial.",
    ConditionalRates: rows,
  };
}
