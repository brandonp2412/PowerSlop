const zone = "Pacific/Auckland";

const dateOf = new Intl.DateTimeFormat("en-CA", {
  timeZone: zone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export async function listProperties(provider) {
  const data = await provider.read("accounts", {
    allowedBrandCodes: ["POWERSHOP"],
  });
  return [
    ...new Set(
      (data.viewer?.accounts ?? [])
        .flatMap((a) =>
          (a.properties ?? []).flatMap((p) =>
            (p.meterPoints ?? []).map((m) => m.marketIdentifier),
          ),
        )
        .filter((icp) => /^[0-9]{10}[A-Z0-9]{5}$/i.test(icp)),
    ),
  ];
}

export async function readYear(
  provider,
  icp,
  { now = new Date(), pause = async () => {} } = {},
) {
  if (!/^[0-9]{10}[A-Z0-9]{5}$/i.test(icp)) {
    throw Error("Invalid ICP.");
  }
  const property = await provider.identify(icp);
  if (!(await provider.getFrequencies()).includes("THIRTY_MIN_INTERVAL")) {
    throw Error(
      "Powershop does not expose actual half-hour readings for this connection.",
    );
  }
  const anchor = new Date(dateOf.format(now) + "T12:00:00Z");
  anchor.setUTCDate(anchor.getUTCDate() - 2);
  const end = new Date(anchor.getTime() + 86400000);
  const start = new Date(end);
  start.setUTCFullYear(start.getUTCFullYear() - 1);
  const days = (end - start) / 86400000;
  const dateOffset = (offset) =>
    new Date(anchor.getTime() - offset * 86400000).toISOString().slice(0, 10);
  const values = new Map();

  for (let offset = 0; offset < days; offset += 7) {
    const rows = await provider.getMeasurements(property, {
      startOn: dateOffset(Math.min(days, offset + 7) - 1),
      endOn: dateOffset(offset),
      frequency: "THIRTY_MIN_INTERVAL",
      minutes: 30,
      pause,
    });
    for (const row of rows) {
      const date = dateOf.format(new Date(row.timestamp));
      if (date < dateOffset(days - 1) || date > dateOffset(0)) {
        throw Error("Reading outside requested dates.");
      }
      if (values.has(row.timestamp) && values.get(row.timestamp) !== row.kwh) {
        throw Error("Conflicting readings.");
      }
      values.set(row.timestamp, row.kwh);
    }
    await pause();
  }

  if (!values.size) {
    throw Error("No actual readings found.");
  }
  let network = "";

  try {
    const meters = await provider.getAgreements(property);
    const code = meters.find((m) => m.marketIdentifier === icp)?.networkHistory
      ?.edges?.[0]?.node?.distributor?.code;
    if (["VECT", "UNET"].includes(code)) {
      network = code;
    }
  } catch {
    /* User can select their network if the optional lookup fails. */
  }

  return {
    version: 1,
    retailer: "Powershop",
    icp,
    network,
    readings: [...values]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([timestamp, kwh]) => ({ timestamp, kwh })),
  };
}
