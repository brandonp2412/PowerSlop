// Public electricity qualification, no application or order.
const base = "https://api.2degrees.nz/sales/v3/qualification/";

const valid = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0;

const round = (n) => Number(n.toFixed(8));

const need = (ok, msg) => {
  if (!ok) {
    throw Error(msg);
  }
};

async function get(page, url, query) {
  const u = new URL(url);

  for (const [k, v] of Object.entries(query)) {
    u.searchParams.set(k, v);
  }

  const r = await page.request.get(u.href, {
    timeout: 10000,
    headers: {
      Origin: "https://checkout.2degrees.nz",
      Referer: "https://checkout.2degrees.nz/",
    },
  });
  need(r.ok(), "Public lookup HTTP " + r.status());
  return r.json();
}

export function switchRates(data, icp, discount) {
  const p = data?.energyProduct;
  need(p?.icpNumber === icp, "Wrong electricity ICP");
  need(valid(discount) && discount < 1, "Invalid discount");
  const core = p.coreProducts?.filter(
    (x) => x.coreProductKey === "ELECTRICITY",
  );
  need(core?.length === 1, "Missing electricity product");
  const components = core[0].coreProductComponents?.filter(
    (x) => x.coreProductComponentService === "electricity",
  );
  need(components?.length === 1, "Missing electricity component");
  const plans = components[0].coreProductComponentPlans;
  need(Array.isArray(plans) && plans.length > 0, "No plans");
  return plans.map((x) => {
    need(
      x.planKey &&
        x.planDisplayName &&
        x.isTou === false &&
        ["Low", "Standard"].includes(x.planType) &&
        x.expiryDate === null,
      "Unsupported plan",
    );
    need(x.charges?.length === 2, "Unknown charges");
    const f = x.charges.find(
      (y) =>
        y.chargeCategory === "Fixed" &&
        y.chargeType === "Daily" &&
        y.unit === "day",
    );
    const v = x.charges.find(
      (y) =>
        y.chargeCategory === "Variable" &&
        y.unit === "kWh" &&
        /all-inclusive/i.test(y.displayName),
    );
    for (const y of [f, v]) {
      need(
        y &&
          valid(y.chargeIncludingGst) &&
          valid(y.chargeExcludingGst) &&
          Math.abs(y.chargeIncludingGst - y.chargeExcludingGst * 1.15) < 0.0001,
        "Missing charge or GST mismatch",
      );
    }
    const daily = round(f.chargeIncludingGst * (1 - discount)),
      flat = round(v.chargeIncludingGst * (1 - discount));
    return {
      ExactICP: true,
      Name:
        "2degrees " +
        x.planDisplayName +
        (discount > 0
          ? " (" + Math.round(discount * 100) + "% power discount)"
          : " (base electricity rates)"),
      Daily: daily,
      Peak: flat,
      OffPeak: flat,
      PeakSchedule: "Anytime",
      Note:
        "Exact ICP; base GST-inclusive $" +
        f.chargeIncludingGst +
        "/day, $" +
        v.chargeIncludingGst +
        "/kWh; EA levy included. " +
        (x.planType === "Low"
          ? "Low-user eligibility depends on annual usage and primary residence. "
          : "") +
        "Mandatory broadband; optional service fees excluded.",
    };
  });
}

export function selectSwitchLocation(data, addr) {
  const matches = data?.addresses?.filter(
    (x) =>
      x.addressText?.toLowerCase().startsWith(addr.unit.toLowerCase() + ",") &&
      x.suburb?.toLowerCase() === addr.suburb.toLowerCase() &&
      x.postCode === addr.postcode,
  );
  need(
    matches?.length === 1 && matches[0].locationId,
    "Exact broadband location not found",
  );
  return matches[0].locationId;
}

export function switchBroadband(data, offers) {
  const product = data?.coreServices
    ?.find((x) => x.coreServiceKey === "Naked")
    ?.coreProducts?.find((x) => x.coreProductBroadbandCategory === "UFB100/20");
  const plan = product?.coreProductComponents
    ?.find((x) => x.coreProductComponentService === "Internet")
    ?.coreProductComponentPlans?.filter((x) => x.minimumContractTerm === 0);
  need(plan?.length === 1, "No unique starter fibre plan");
  const monthly = plan[0].charges?.find(
    (x) => x.unit === "Month" && x.billFrequency === "Monthly",
  )?.chargeIncludingGst;
  const offer = offers?.filter(
    (x) => x.offerKey === "2d_Bundle_Discount_Power_10_Ongoing",
  );
  const discount = offer?.[0]?.monthlyAmountIncludingGst;
  need(
    offer?.length === 1 &&
      valid(monthly) &&
      valid(discount) &&
      discount <= monthly,
    "Missing broadband discount",
  );
  return { monthly, discount, annual: round(12 * (monthly - discount)) };
}

// The verified registry suburb for this ICP may differ
// from the postal suburb. Never use another ICP's address.
export async function registrySuburb(page, icp) {
  const d = await get(page, base + "energy/products", {
    icp,
    salesChannel: "OnlineSignup",
    businessGroup: "2degrees",
  });
  need(d?.energyProduct?.icpNumber === icp, "Registry address ICP mismatch");
  const suburb = d.energyProduct.address?.suburb;
  need(typeof suburb === "string" && suburb.trim(), "Missing registry suburb");
  return suburb.trim();
}

export function switchPromo(qualified, offers, b, powerText) {
  const plan = qualified?.coreServices
    ?.find((x) => x.coreServiceKey === "Naked")
    ?.coreProducts?.find((x) => x.coreProductBroadbandCategory === "UFB100/20")
    ?.coreProductComponents?.find(
      (x) => x.coreProductComponentService === "Internet",
    )
    ?.coreProductComponentPlans?.find((x) => x.minimumContractTerm === 0);
  if (
    !plan?.serviceType ||
    !/50% off for six months/i.test(powerText) ||
    !/12.month fixed term/i.test(powerText)
  ) {
    return null;
  }
  const found = offers.filter(
    (x) =>
      x.amountType === "Percentage" &&
      x.durationType === "Fixed" &&
      x.discountPercentage === 0.5 &&
      x.durationMonths === 6 &&
      x.minimumTerm === 12 &&
      /Half Price Broadband Plan/i.test(x.description) &&
      x.offerQualifications?.some((q) =>
        q.serviceGroupServices?.some(
          (y) =>
            y.service === "access" &&
            y.serviceType === plan.serviceType &&
            (!y.ratePlan || y.ratePlan === plan.planKey),
        ),
      ),
  );
  if (found.length !== 1) {
    return null;
  }
  const first = round(
      b.monthly * (1 - found[0].discountPercentage) - b.discount,
    ),
    after = round(b.monthly - b.discount);
  if (first < 0) {
    return null;
  }
  return {
    first,
    after,
    annual: round(first * 6 + after * 6),
    months: 6,
    term: 12,
  };
}

export function switchPowerDiscount(text) {
  need(
    /Power is only available when bundled/i.test(text),
    "Bundle terms missing",
  );
  const match = text.match(/(\d+(?:\.\d+)?)%\s+off your monthly Power bill/i);
  if (match) {
    return Number(match[1]) / 100;
  }
  // Current terms advertise a broadband discount only. Never carry an older
  // electricity promotion forward; report the undiscounted API tariff.
  need(
    /\$10 off your monthly Broadband bill when Power is bundled with Broadband/i.test(
      text,
    ) &&
      /\$10 discount on your 2degrees Broadband Plan monthly charge/i.test(
        text.replace(/\s+/g, " "),
      ),
    "Current broadband-only discount terms missing",
  );
  return 0;
}

export async function liveSwitchExact(page, h, addr, powerText) {
  const params = { salesChannel: "OnlineSignup", businessGroup: "2degrees" };
  const discount = switchPowerDiscount(powerText);
  const data = await get(page, base + "energy/products", {
    icp: h.ICP,
    ...params,
  });
  const rows = switchRates(data, h.ICP, discount);
  const locationId = selectSwitchLocation(
    await get(page, base + "addresses/search", { address: addr.search }),
    addr,
  );
  const [broadband, offers] = await Promise.all([
    get(page, base + "qualify", { locationId, ...params }),
    get(page, "https://api.2degrees.nz/sales/v3/catalog/offers/v2", params),
  ]);
  const b = switchBroadband(broadband, offers);

  for (const r of rows) {
    r.PublishedComplete = true;
    r.Restriction = r.Name.includes("Low")
      ? "Low-user usage and residence requirements"
      : "";
    r.BroadbandFirstYear = b.annual;
    r.BroadbandOngoingMonthly = round(b.monthly - b.discount);
    r.Note +=
      (discount === 0
        ? " No electricity discount assumed: current page advertises broadband discount only."
        : "") +
      " Qualified Fibre Starter BYO modem $" +
      (b.monthly - b.discount).toFixed(2) +
      "/month including ongoing bundle discount; open term.";
  }

  const promo = switchPromo(broadband, offers, b, powerText);
  let standardInstallFree = false;
  if (promo) {
    try {
      const response = await page.request.get(
        "https://www.2degrees.nz/broadband/plans",
        { timeout: 8000 },
      );
      if (response.ok()) {
        const html = (await response.text())
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ");
        standardInstallFree =
          /Join on any 12-month plan and your standard install and connection are free/i.test(
            html,
          );
      }
    } catch {}
  }

  if (promo) {
    return [
      ...rows,
      ...rows.map((r) => ({
        ...r,
        Name: r.Name + " + 12-month fibre promo",
        BroadbandFirstYear: promo.annual,
        BroadbandPromoMonthly: promo.first,
        BroadbandPromoMonths: promo.months,
        StandardInstallFree: standardInstallFree,
        Note: r.Note.replace(
          "open term.",
          "new eligible broadband customers only; 12-month fixed term. First six months $" +
            promo.first.toFixed(2) +
            "/month, then $" +
            promo.after.toFixed(2) +
            "/month; early exit and credit clawback terms apply. No mobile subscription assumed.",
        ),
      })),
    ];
  }
  return rows;
}

// The serviceable ICP result enables the GST label on the same price card
// that renders the transaction fee. Require both contracts to remain true.
export function nauFeeGSTExclusive(source) {
  return (
    /Fee per invoice:[\s\S]{0,1000}showGstMessage[\s\S]{0,250}Prices excluding GST\./.test(
      source,
    ) &&
    /We can service your whare[\s\S]{0,350}address-result-cost[\s\S]{0,160}showGstMessage:!0/.test(
      source,
    )
  );
}

export function nauRates(data, icp, fee, terms, feeExGST = false) {
  need(
    data?.type === "ADDRESS_LOOKUP_RESULTS",
    "Unexpected estimator response",
  );
  const matches = data.payload?.icps?.filter((x) => x.icpNumber === icp);
  need(matches?.length === 1, "Missing unique ICP");
  const x = matches[0];
  need(
    x.canService === true &&
      x.isBlackListed === false &&
      Array.isArray(x.reasons) &&
      x.reasons.length === 0,
    "ICP not serviceable",
  );
  need(
    x.retailerName === "Nau Mai Ra - Standard" &&
      x.hasCN === false &&
      x.hasEG === false &&
      x.hasDailyCharge === true,
    "Unsupported register or alternative plan",
  );
  need(x.upcomingPriceList === null, "Upcoming tariff change requires review");
  const p = x.currentPrices;
  need(
    valid(p?.priceUncontrolled) && valid(p.priceFixedDailyCharge),
    "Incomplete rates",
  );
  const published = terms.match(/weekly invoice fee of \$([\d.]+)/i);
  need(
    valid(fee) &&
      /weekly basis/i.test(terms) &&
      published &&
      Number(published[1]) === fee,
    "Invoice fee mismatch or missing terms",
  );
  const daily = round(p.priceFixedDailyCharge * 1.15),
    flat = round(p.priceUncontrolled * 1.15);
  return [
    {
      PublishedComplete: true,
      Name: "Nau Mai Rā Standard",
      Daily: daily,
      Peak: flat,
      OffPeak: flat,
      PeakSchedule: "Anytime",
      WeeklyInvoiceFee: feeExGST ? round(fee * 1.15) : fee,
      WeeklyInvoiceGSTInclusive: feeExGST,
      ExactICP: true,
      ControlledRegisterAbsent: true,
      Note:
        "Exact ICP serviceable; electricity rates GST-inclusive. Estimator and published terms agree on $" +
        fee.toFixed(2) +
        " weekly invoice fee. " +
        (feeExGST
          ? "Serviceable-price card explicitly labels rates and the invoice fee excluding GST; $" +
            round(fee * 1.15).toFixed(2) +
            " incl. GST per weekly invoice."
          : "The fee uses the amount shown to customers. We could not verify whether it includes GST."),
    },
  ];
}

export async function liveNau(page, h) {
  const origin = "https://check.naumaira.nz";
  const initResponse = page.waitForResponse(
    (r) =>
      r.url() === "https://fog-prod-server.azurewebsites.net/api/?INIT_STORE" &&
      r.request().method() === "POST" &&
      r.ok(),
    { timeout: 10000 },
  );
  await page.goto(origin + "/", {
    waitUntil: "domcontentloaded",
    timeout: 12000,
  });
  const init = await (await initResponse).json();
  await page.locator("input[name=address-finder]").waitFor({ timeout: 7000 });
  const script = await page
    .locator('script[src*="index_bundle"]')
    .getAttribute("src", { timeout: 4000 });
  const bundle = new URL(script, page.url());
  need(bundle.origin === origin, "Unexpected bundle origin");
  const js = await page.request.get(bundle.href, { timeout: 7000 });
  const source = await js.text();
  need(
    js.ok() &&
      source.includes("ADDRESS_LOOKUP") &&
      source.includes("Prices excluding GST.") &&
      source.includes("parentRetailerId=2") &&
      source.includes("Fee per invoice:"),
    "Estimator contract changed",
  );
  const post = async (type, payload) => {
    const r = await page.request.post(
      "https://fog-prod-server.azurewebsites.net/api/?" + type,
      {
        data: { type, emit: true, parentRetailerId: 2, payload },
        headers: { Origin: origin, Referer: origin + "/" },
        timeout: 10000,
      },
    );
    need(r.ok(), "Estimator HTTP " + r.status());
    return r.json();
  };
  const data = await post("ADDRESS_LOOKUP", {
    searchInput: h.ICP,
    preventRedirect: true,
    preventSignups: true,
    isIcpSearch: true,
  });
  need(init?.type === "INIT_VALUES", "Unexpected initialization response");
  const fee = init?.payload?.transactionFee;
  need(
    typeof fee === "string" && /^\$\d+(?:\.\d{2})$/.test(fee),
    "Unexpected invoice fee",
  );
  // The terms site renders the same live transactionFee via its INIT_STORE
  // response. Validate the delivered template and exact retailer initialization,
  // without relying on background-tab React rendering.
  const termsOrigin = "https://whare.naumaira.nz";
  const termsPage = await page.request.get(termsOrigin + "/legals/terms", {
    timeout: 10000,
  });
  need(termsPage.ok(), "Terms page unavailable");
  const termsHTML = await termsPage.text();
  const termsScript = termsHTML.match(
    /<script[^>]+src="([^"]*index_bundle[^"]*)"/,
  )?.[1];
  need(termsScript, "Terms bundle missing");
  // Relative assets on this SPA are resolved against its document base.
  const baseTag = termsHTML.match(/<base[^>]+href="([^"]+)"/)?.[1];
  const asset = new URL(
    termsScript,
    baseTag ? new URL(baseTag, termsOrigin) : termsOrigin + "/",
  );
  need(asset.origin === termsOrigin, "Unexpected terms bundle origin");
  const termsJS = await page.request.get(asset.href, { timeout: 10000 });
  const template = await termsJS.text();
  need(
    termsJS.ok() &&
      template.includes("weekly basis") &&
      template.includes(
        'weekly invoice fee of ",this.props.content.transactionFee',
      ) &&
      template.includes("parentRetailerId=2"),
    "Terms template changed",
  );
  const termsInit = await page.request.post(
    "https://fog-prod-server.azurewebsites.net/api/?INIT_STORE",
    {
      data: { type: "INIT_STORE", emit: true, parentRetailerId: 2 },
      headers: { Origin: termsOrigin, Referer: termsOrigin + "/" },
      timeout: 10000,
    },
  );
  need(termsInit.ok(), "Terms initialization failed");
  const termsData = await termsInit.json();
  need(
    termsData?.type === "INIT_VALUES" &&
      typeof termsData.payload?.transactionFee === "string",
    "Terms fee unavailable",
  );
  return nauRates(
    data,
    h.ICP,
    Number(fee.slice(1)),
    "weekly basis; weekly invoice fee of " + termsData.payload.transactionFee,
    nauFeeGSTExclusive(source),
  );
}

export function wiseRates(text, icp) {
  need(
    text.includes("ICP " + icp) && /Your address/i.test(text),
    "Wise preview ICP mismatch",
  );
  const rows = [
    ...text.matchAll(
      /(Low User|Standard User \[Open term\])\s+Pay for what you use - \$([\d.]+) per kWh\s+Plus a fixed cost of - \$([\d.]+) per day\s+Include GST/gi,
    ),
  ];
  need(
    rows.length === 2 && new Set(rows.map((x) => x[1])).size === 2,
    "Missing complete GST-inclusive Wise tariffs",
  );
  return rows.map((x) => {
    const flat = Number(x[2]),
      daily = Number(x[3]);
    need(valid(flat) && valid(daily), "Invalid Wise charge");
    return {
      ExactICP: true,
      PublishedComplete: true,
      Restriction:
        x[1] === "Low User" ? "Low-user usage and residence requirements" : "",
      Name: "Wise " + x[1],
      Daily: daily,
      Peak: flat,
      OffPeak: flat,
      PeakSchedule: "Anytime",
      Note:
        "Exact ICP and service check matched. This is a prepaid plan. Internet banking top-ups are free, with paid options also available. " +
        (x[1] === "Low User"
          ? "Low-user eligibility requires qualifying usage and residence."
          : "Open term."),
    };
  });
}

export async function liveWiseExact(page, h) {
  const token = await page.locator("#csrfToken").inputValue({ timeout: 4000 });
  const service = await page.evaluate(
    async ({ icp, token }) => {
      const r = await fetch("/join/check_service", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-TOKEN": token,
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({ icpnum: icp }),
      });
      return { status: r.status, data: await r.json() };
    },
    { icp: h.ICP, token },
  );
  need(
    service.status === 200 &&
      String(service.data?.error) === "0" &&
      /service available/i.test(service.data?.message),
    "Wise service not confirmed",
  );
  const u = new URL("https://www.wiseprepay.co.nz/join/switch_now_step1");
  u.searchParams.set("icpNo", h.ICP);
  u.searchParams.set("_token", token);
  const response = await page.goto(u.href, {
    waitUntil: "domcontentloaded",
    timeout: 10000,
  });
  need(
    response?.ok() && new URL(page.url()).pathname === "/join/switch_now_step1",
    "Wise price preview unavailable",
  );
  return wiseRates(await page.locator("body").innerText(), h.ICP);
}
