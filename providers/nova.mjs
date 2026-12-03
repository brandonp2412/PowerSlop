export const novaSource = "https://www.novaenergy.co.nz/join";

export function novaRates({ qualification: q, prices }, icp) {
  if (
    q?.icp?.Name !== icp ||
    q.isMatched !== true ||
    q.isValidRegion !== true ||
    q.isCustomer !== false ||
    q.icp.unmFlag__c !== false ||
    q.mtWrap?.meterType !== "Composite" ||
    q.mtWrap.variableList?.length !== 1 ||
    !Array.isArray(prices)
  ) {
    throw Error("Nova property did not qualify for composite pricing");
  }
  const amount = (value) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0;
  const nzd = (cents) => Number((cents * 0.0115).toFixed(9));
  const rows = [];

  for (const { user_type, quote } of prices) {
    if (
      !["Standard user", "Low user"].includes(user_type) ||
      !Array.isArray(quote)
    ) {
      throw Error("Unsupported Nova user type");
    }
    for (const { camp, pbe, eaLevy } of quote) {
      if (
        camp?.Type__c !== "Pricing" ||
        pbe?.Pricebook__c !== camp.Pricebook__c ||
        pbe?.Pricebook__r?.Pricebook_Type__c?.toLowerCase() !==
          user_type.toLowerCase() ||
        pbe?.Product_c__r?.Customer_Type__c !== "Residential" ||
        pbe.Meter_Type__c !== q.mtWrap.meterType ||
        ![eaLevy, pbe.Daily_Charge__c, pbe.Variable_1__c].every(amount) ||
        pbe.Variable_1__c === 0 ||
        [
          "Capacity_Charge__c",
          "Demand_Charge__c",
          ...Array.from({ length: 5 }, (_, i) => "Variable_" + (i + 2) + "__c"),
        ].some((key) => pbe[key] !== 0)
      ) {
        throw Error("Unsupported Nova tariff component");
      }
      const low = user_type === "Low user",
        flat = nzd(pbe.Variable_1__c + eaLevy);
      rows.push({
        ID: pbe.Name,
        Name:
          "Residential electricity — " + (low ? "Low" : "Standard") + " User",
        Daily: nzd(pbe.Daily_Charge__c),
        Peak: flat,
        OffPeak: flat,
        PeakSchedule: "Anytime",
        ExactICP: true,
        PublishedComplete: true,
        ControlledRegisterAbsent: true,
        Restriction: low ? "Low-user usage and residence requirements" : "",
        Note:
          "Exact ICP, composite meter. GST-inclusive electricity and EA levy. Product " +
          pbe.Name +
          ".",
      });
    }
  }

  if (!rows.length) {
    throw Error("No Nova residential price preview");
  }
  return rows;
}

// Runs in the page's main world to use the website's own Visualforce client.
// These two operations qualify a connection and preview prices.
async function previewNova(icp) {
  const deadline = Date.now() + 10000;

  while (!window.Visualforce?.remoting?.Manager && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200));
  }

  if (!window.Visualforce?.remoting?.Manager) {
    throw Error("Nova Visualforce did not load");
  }
  const run = (name, ...args) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error("Nova remoting timed out")),
        7000,
      );
      window.Visualforce.remoting.Manager.invokeAction(
        "WebResApplicationController." + name,
        ...args,
        (value, event) => {
          clearTimeout(timer);
          if (event.status) {
            resolve(value);
          } else {
            reject(Error("Nova remoting failed"));
          }
        },
      );
    });
  const q = await run("checkIfECGasCustomer", "Electricity", icp);
  if (
    q?.icp?.Name !== icp ||
    q.isMatched !== true ||
    q.isValidRegion !== true ||
    q.isCustomer !== false
  ) {
    throw Error("Nova returned no exact eligible connection");
  }
  const icpObject = {
    icp_id: q.icpId,
    is_existing: false,
    icp_identifier: q.icpIdentifier,
    is_matched: true,
    add_unit: q.icp.unit__c || "",
    add_number: q.icp.number__c || "",
    add_street: q.icp.street__c || "",
    add_suburb: q.icp.suburb__c || "",
    add_town: q.icp.Town__c || "",
  };
  const meterObject = {
    meter_count: q.mtWrap.meterCount,
    meter_type: q.mtWrap.meterType,
  };
  const primary_residence = "Yes",
    setting = q.newWrapper.showprimaryresidencescreen ? "S" : "N";
  const types =
    setting === "S" ? ["Standard user", "Low user"] : ["Standard user"];
  const prices = [];

  for (const user_type of types) {
    const fuel = JSON.stringify({
      icpObject,
      region: q.newWrapper.selectedregion,
      meterObject,
      user_type,
      primary_residence,
    });
    prices.push({
      user_type,
      quote: await run(
        "campaignList",
        "Electricity",
        user_type,
        primary_residence,
        fuel,
        true,
        false,
        false,
        false,
        setting,
        false,
      ),
    });
  }

  return { qualification: q, prices };
}

export async function liveNova(page, { ICP }) {
  await page.goto(novaSource, {
    waitUntil: "domcontentloaded",
    timeout: 15000,
  });
  const origin = new URL(page.url()).origin;
  if (
    ![
      "https://www.novaenergy.co.nz",
      "https://novaenergy.my.salesforce-sites.com",
    ].includes(origin)
  ) {
    throw Error("Unexpected Nova quote host");
  }
  const cdp = await page.context().newCDPSession(page);

  try {
    const result = await cdp.send("Runtime.evaluate", {
      expression:
        "(" + previewNova.toString() + ")(" + JSON.stringify(ICP) + ")",
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails || !result.result.value) {
      throw Error("Nova quote preview did not return prices");
    }
    return {
      Retailer: "Nova Energy",
      Source: novaSource,
      Status: "Exact ICP residential composite tariff",
      ConditionalRates: novaRates(result.result.value, ICP),
    };
  } finally {
    await cdp.detach();
  }
}
