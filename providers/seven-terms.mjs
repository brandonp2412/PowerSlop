// Published ancillary charges and explicit quote restrictions. Never invent a tariff.
import { createHash } from "node:crypto";

const need = (ok, msg) => {
  if (!ok) {
    throw Error(msg);
  }
};

const cash = (n) => "$" + n.toFixed(2);

const get = async (page, url) => {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 12000 });
  return page.locator("body").innerText({ timeout: 5000 });
};

export function simplySpot(text) {
  const fee = text.match(/This is set at ([\d.]+) c\/kWh/i);
  need(
    fee &&
      /Energy Charges\s*\+\s*Spot Fee/i.test(text) &&
      /final price at the relevant Grid Exit Point/i.test(text),
    "Missing Simply spot evidence",
  );
  return (
    " Published spot formula: final GXP price plus " +
    Number(fee[1]) +
    "c/kWh spot fee; fee GST basis unspecified. Metering/administration, network charges, levy and residential availability not established."
  );
}

export function plusTerms(text) {
  text = text.replace(/\s+/g, " ");
  need(
    /price match \(or less\) promise is based on standard pricing/i.test(
      text,
    ) && /reserve the right to decline switching/i.test(text),
    "Price-match terms changed",
  );
  return " Terms limit price matching to standard existing-customer rates; retailer may decline unprofitable offers. The retailer accepts residential applications for review. A price match and ICP eligibility are not guaranteed.";
}

export function plusFees(text) {
  text = text.replace(/\s+/g, " ");
  need(/all fees are exclusive of GST/i.test(text), "Fee GST basis missing");
  need(
    /Prices are effective 1 February 2017/i.test(text),
    "Fee schedule date changed",
  );
  const lower = text.toLowerCase();
  const section = (start, end) => {
    const i = lower.indexOf(start.toLowerCase());
    need(i >= 0, "Missing published Plus fee section: " + start);
    const j = end ? lower.indexOf(end.toLowerCase(), i + start.length) : -1;
    return text.slice(i, j > i ? j : Math.min(text.length, i + 240));
  };
  const amount = (body, pattern, label) => {
    const m = body.match(pattern);
    need(m, "Missing published Plus fee: " + label);
    return Number(m[1]) * 1.15;
  };
  const fee = (label, body, pattern) =>
    label + " " + cash(amount(body, pattern, label));
  const reconnect = section(
    "Reconnection of supply",
    "Disconnection of supply",
  );
  const disconnect = section("Disconnection of supply", "Special/final read");
  const read = section("Special/final read", "Price plan change");
  const planChange = section("Price plan change", "Meter configuration change");
  const meterConfig = section("Meter configuration change", "New connection");
  const certification = section(
    "Certification",
    "Installing or changing meter equipment",
  );
  const investigation = section(
    "Meter investigations/test",
    "Capacity upgrade/downgrade",
  );
  const capacity = section(
    "Capacity upgrade/downgrade",
    "Site visit for a requested site visit",
  );
  const siteVisit = section(
    "Site visit for a requested site visit",
    "Cancelled site visit",
  );
  const cancelledVisit = section(
    "Cancelled site visit",
    "Rural and Remote Locations",
  );
  const fees = [
    fee(
      "remote reconnection",
      reconnect,
      /if reconnection can be done remotely \$([\d.]+)/i,
    ),
    fee(
      "site-visit reconnection",
      reconnect,
      /if a site visit is required \$([\d.]+)/i,
    ),
    fee(
      "remote disconnection",
      disconnect,
      /if disconnection can be done remotely \$([\d.]+)/i,
    ),
    fee(
      "site-visit disconnection",
      disconnect,
      /if a site visit is required \$([\d.]+)/i,
    ),
    fee(
      "remote special/final read",
      read,
      /if reading can be done remotely \$([\d.]+)/i,
    ),
    fee(
      "site-visit special/final read",
      read,
      /if a site visit is required \$([\d.]+)/i,
    ),
    fee(
      "remote plan change",
      planChange,
      /if price plan change can be done remotely \$([\d.]+)/i,
    ),
    fee(
      "site-visit plan change",
      planChange,
      /if a site visit is required \$([\d.]+)/i,
    ),
    fee(
      "meter configuration change",
      meterConfig,
      /to change your meter configuration \$([\d.]+)/i,
    ),
    fee(
      "certification visit",
      certification,
      /additional visit required to certify site after energisation \$([\d.]+)/i,
    ),
    fee(
      "meter investigation/test",
      investigation,
      /to investigate\/test your meter \$([\d.]+)/i,
    ),
    fee(
      "capacity upgrade/downgrade",
      capacity,
      /to upgrade\/downgrade your capacity \$([\d.]+)/i,
    ),
    fee(
      "requested site visit",
      siteVisit,
      /for a requested site visit \$([\d.]+)/i,
    ),
    fee(
      "cancelled site visit",
      cancelledVisit,
      /where you cancel a pre arranged site visit \$([\d.]+)/i,
    ),
  ];
  need(
    /no charge for a new meter installation or for changing your meter when using our preferred meter equipment provider/i.test(
      text,
    ),
    "Preferred meter-provider terms changed",
  );
  return (
    " Published ancillary fees (schedule effective 1 Feb 2017; source says subject to change), GST-inclusive conversions: " +
    fees.join("; ") +
    ". Meter installation or changes are free with the preferred provider. Work by other providers is charged on a time-and-materials basis. These fees are separate from recurring supply charges."
  );
}

export function adonisFeeDocument(bytes) {
  const digest = createHash("sha256").update(bytes).digest("hex");
  // Use the visually checked official PDF, effective 22 October 2024, only if its hash matches.
  need(
    digest ===
      "96f7f12875d44c2ed499beac7b101433b8445f99534e7282fdd932c3bcd931a7",
    "Adonis fee document changed; requires review",
  );
  return " Official fee schedule (effective 22 Oct 2024): direct debit and internet/phone banking free; paper bill $2.50 incl. GST; card, PayPal and Afterpay per separate terms. [Fee PDF](https://terms.adonisenergy.net/servicefees.pdf).";
}

export async function additionalEvidence(page, name) {
  if (name === "Simply Energy") {
    const spot = simplySpot(
      await get(
        page,
        "https://simplyenergy.co.nz/help-and-support/spot-pricing/",
      ),
    );
    await get(
      page,
      "https://simplyenergy.co.nz/help-and-support/bill-explainer/",
    );
    const t = await page.locator("body").textContent();
    return (
      spot +
      (/administration fee covers metering equipment costs/i.test(t)
        ? " Administration fee includes metering (unless owned/leased), data collection and reconciliation; amount not published."
        : "")
    );
  }
  if (name === "Plus Energy") {
    await get(
      page,
      "https://communitypower.co.nz/about-us/terms-and-conditions/",
    );
    const t = plusTerms(await page.locator("body").textContent());
    return (
      t +
      plusFees(
        await get(
          page,
          "https://communitypower.co.nz/account-enquiries/additional-fees-and-charges/",
        ),
      )
    );
  }
  if (name === "Gallagher & Co Consultants") {
    const r = await page.request.get(
      "https://terms.adonisenergy.net/servicefees.pdf",
      { timeout: 8000 },
    );
    need(
      r.ok() && /application\/pdf/i.test(r.headers()["content-type"]),
      "Fee PDF unavailable",
    );
    return adonisFeeDocument(await r.body());
  }
  return "";
}
