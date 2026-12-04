// Official public offer terms, not ICP-qualified tariffs. Never rank these by themselves.
const weekdays = [1, 2, 3, 4, 5],
  weekend = [0, 6],
  every = [0, 1, 2, 3, 4, 5, 6];

export const sources = {
  "Contact Good Nights": "https://contact.co.nz/personal/all-plans/good-nights",
  "Contact Good Weekends":
    "https://contact.co.nz/personal/all-plans/good-weekends",
  "Contact Good Charge": "https://contact.co.nz/personal/all-plans/good-charge",
  "Contact Basic": "https://contact.co.nz/personal/all-plans/basic",
  Powershop: "https://www.powershop.co.nz/help/powerpacks/",
  "Electric Kiwi": "https://www.electrickiwi.co.nz/power/plans",
  Meridian: "https://www.meridianenergy.co.nz/for-home/pricing-rates",
  "Octopus Energy": "https://octopusenergy.nz/octopus-free-lunch",
  Genesis: "https://www.genesisenergy.co.nz/for-home/products",
  "Pulse Energy": "https://pulseenergy.co.nz/plans/",
};

const norm = (t) => t.replace(/\s+/g, " ").trim();

const match = (t, re) => {
  const m = t.match(re);
  if (!m) {
    throw Error("Official offer text changed: " + re.source);
  }
  return m;
};

const time = (s) => {
  if (s.toLowerCase() === "midnight") {
    return 0;
  }
  const m = match(s, /^(\d{1,2})(?::(\d\d))?([ap]m)$/i);
  const h = Number(m[1]),
    min = Number(m[2] ?? 0);
  if (h < 1 || h > 12 || min > 59) {
    throw Error("Invalid published time");
  }
  return ((h % 12) + (m[3].toLowerCase() === "pm" ? 12 : 0)) * 60 + min;
};

function windows(days, start, end, multiplier) {
  const a = time(start),
    b = time(end);
  if (a === b) {
    throw Error("Ambiguous published time period");
  }
  if (a < b) {
    return [{ days, start: a, end: b, multiplier }];
  }
  return [
    { days, start: a, end: 1440, multiplier },
    ...(b
      ? [
          {
            days: days.map((d) => (d + 1) % 7).sort(),
            start: 0,
            end: b,
            multiplier,
          },
        ]
      : []),
  ];
}

const times = "(\\d{1,2}(?::\\d{2})?[ap]m|midnight)";

const span = times + "\\s*(?:[-–—]|to)\\s*" + times;

export function parseTerms(name, body) {
  const t = norm(body),
    rules = [],
    credits = [],
    notes = [];
  const rule = (label, days, start, end, multiplier) =>
    rules.push({ label, windows: windows(days, start, end, multiplier) });
  const capture = (re, days, multiplier, label) => {
    const m = match(t, re);
    const values = m.slice(1).filter(Boolean);
    rule(label, days, values[0], values[1], multiplier);
  };
  if (name.startsWith("Contact ")) {
    const b = t.match(
      /Add broadband to your electricity plan and get \$(\d+) off your power bill every month for a year \(\$(\d+) total\)/i,
    );
    const m = t.match(
      /Add mobile as well and get another \$(\d+) off your power bill every month for a year \(that's a total of \$(\d+) in credits\)/i,
    );
    if (b && m) {
      if (+b[1] * 12 !== +b[2] || (+b[1] + +m[1]) * 12 !== +m[2]) {
        throw Error("Contact credit totals disagree");
      }
      credits.push(
        {
          label: "Broadband add-on",
          monthly: +b[1],
          months: 12,
          condition:
            "Eligible broadband; separate subscription price and promotion conditions required",
        },
        {
          label: "Additional mobile add-on",
          monthly: +m[1],
          months: 12,
          condition:
            "Eligible broadband and Endless mobile; activate SIM within 30 days; subscription costs excluded",
        },
      );
    }
    if (name === "Contact Good Nights") {
      capture(
        new RegExp("Free power from " + span + ", Monday to Friday", "i"),
        weekdays,
        0,
        "Free weekday usage",
      );
    }
    if (name === "Contact Good Weekends") {
      capture(
        new RegExp(
          "Free power from " + span + " every Saturday and Sunday",
          "i",
        ),
        weekend,
        0,
        "Free weekend usage",
      );
    }
    if (name === "Contact Good Charge") {
      capture(
        new RegExp("Half price power from " + span + " every night", "i"),
        every,
        0.5,
        "Half-price night usage",
      );
    }
    notes.push(
      "Daily charges still apply. See the plan terms for meter eligibility and fair use.",
    );
  } else if (name === "Octopus Energy") {
    capture(
      new RegExp(
        "(?:3 free hours\\*? from " +
          span +
          " every day|3 hours of free power every day from " +
          span +
          ")",
        "i",
      ),
      every,
      0,
      "Free Lunch",
    );
    notes.push(
      "Free Lunch plan only. Get Rates shows property pricing and availability.",
    );
  } else if (name === "Genesis") {
    capture(
      new RegExp("50% off variable day rates from " + span, "i"),
      every,
      0.5,
      "EVHome night usage",
    );
    notes.push(
      "EVHome requires EV eligibility; no assumption of gas bundle credit.",
    );
  } else if (name === "Pulse Energy") {
    match(
      t,
      /All power used between midnight Friday and midnight Sunday is half price/i,
    );
    rules.push({
      label: "Power Shift half-price weekend usage",
      windows: [{ days: weekend, start: 0, end: 1440, multiplier: 0.5 }],
    });
    notes.push(
      "Off-peak/night base rates and promo eligibility unverified; separate rates page requests a manual price comparison, while signup has an online address flow.",
    );
  } else if (name === "Electric Kiwi") {
    match(t, /free off-peak hour, every single day/i);
    const m = match(
      t,
      new RegExp(
        "pick any hour between " +
          span +
          " or " +
          span +
          ", including weekends",
        "i",
      ),
    );
    notes.push(
      "Customers choose one free hour each day. The plan does not automatically apply it to the hour with the most usage. Eligible windows " +
        m.slice(1, 5).join(" / ") +
        ".",
    );
    match(
      t,
      /Pay \$(\d+) in advance and get free power every Sunday for your first 12 months when you bundle Electricity with Broadband or Mobile/i,
    );
    notes.push(
      "Free Sundays only with eligible bundle and advance payment; no unconditional weekend discount assumed.",
    );
  } else if (name === "Meridian") {
    const m = match(t, /\$(\d+) per month for your first (\d+) months/i);
    credits.push({
      label: "Advertised new-customer offer",
      monthly: +m[1],
      months: +m[2],
      condition:
        "Freedom or Night Saver eligibility and offer terms require confirmation",
    });
    notes.push(
      "Night Saver has lower night rates; rate amount not published here.",
    );
  } else if (name === "Powershop") {
    const m = match(
      t,
      /the discount increases (\d+)% per year you.re with us, up to a max of (\d+)% after (\w+) years/i,
    );
    const initial = match(
      t,
      /starting with a sweet (\d+)% off the pack.s value/i,
    );
    notes.push(
      "Staying Power: " +
        initial[1] +
        "% off pack value initially; +" +
        m[1] +
        " percentage point(s) per year, maximum " +
        m[2] +
        "%. Undiscounted balance is Standard Power; future pack value not assumed.",
    );
  } else {
    throw Error("Unsupported offer");
  }
  return {
    name,
    source: sources[name],
    rules,
    credits,
    notes,
    status: "Public terms only; no ICP tariff",
  };
}

export function usageMultiplier(rule, day, minute) {
  if (
    !Number.isInteger(day) ||
    day < 0 ||
    day > 6 ||
    !Number.isInteger(minute) ||
    minute < 0 ||
    minute >= 1440
  ) {
    throw Error("Invalid local time");
  }
  const matches = rule.windows.filter(
    (w) => w.days.includes(day) && minute >= w.start && minute < w.end,
  );
  if (matches.length > 1) {
    throw Error("Overlapping offer windows");
  }
  return matches[0]?.multiplier ?? 1;
}
