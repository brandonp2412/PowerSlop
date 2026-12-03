# Independent pricing workstream — 2 December 2026

> Pricing policy (2026-12-02): historical investigation notes below may describe earlier confirmation gates. Applicable official published prices are accepted for comparison without a signed quote or customer acceptance; only actual missing cost components, conflicts and explicit restrictions limit comparability. See AGENTS.md.


Scope: eleven previously Billy-modeled retailers. No outbound emails, applications, or switches in this workstream. Billy is cross-validation only. A public page HTTP 200 is not a tariff or proof of eligibility.

## Live Patchright discovery

| Retailer | Official read-only pricing surface | Evidence / next action |
|---|---|---|
| Mercury | https://www.mercury.co.nz/electricity-open-term | HTTP 200; join link https://www.mercury.co.nz/join; no visible quote field on landing page during first probe. Inspect hydrated join flow. |
| Contact Energy | https://contact.co.nz/personal/all-plans/good-nights | HTTP 200; visible address_search field. No exact ICP response verified. Repeat for Basic, Good Nights, Good Weekends and Good Charge. |
| Genesis Energy | https://www.genesisenergy.co.nz/join | Homepage HTTP 200, join link and Next.js frontend; inspect join flow and rate payloads. |
| Meridian | https://www.meridianenergy.co.nz/join-now/ | HTTP 200, redirects to https://join.meridianenergy.nz/; quote controls not hydrated during initial probe. |
| Octopus Energy | https://octopusenergy.nz/time-of-use | HTTP 200, Downshift address/ICP field, public calculator; https://octopusenergy.nz/signup?rates is separate rate-only route. |
| Ecotricity | https://onboarding.ecotricity.co.nz/ | HTTP 200; hidden ICP/address controls, planmappings.json and questions-default.jsonc; RESTATTEST challenge/token observed in normal frontend traffic. Use ordinary UI; do not bypass attestation. |
| Electric Kiwi | https://www.electrickiwi.co.nz/power/prices | HTTP 200; no visible input during first probe; join and power plans linked, Google Maps initialized. |
| Nova Energy | https://www.novaenergy.co.nz/help-advice/billing-payments/what-are-your-energy-rates | HTTP 200; official rates FAQ links to https://www.novaenergy.co.nz/join for property prices. |
| Pulse Energy | https://signup.pulseenergy.co.nz/ | HTTP 200; visible address field, read-only GET /home/getDataFromBackend observed during initial load. Plans page explicitly offers online rate preview without commitment. |
| Powershop | https://api.powershop.nz/v1/graphql/ | Existing authenticated API returned ICP-matched agreement, rates, time bands and voucher history. GST fields unexpectedly identical, no independent tax reconciliation yet. |
| Local Energy | https://switch.local.energy/en_NZ | Existing live regional adapter. Advertised NZD 2.70/day and 0.23/kWh including GST, versus Billy property model 3.1165/day and 0.2415/kWh. Neither Billy nor the regional advertisement establishes the actual signed agreement. Existing application awaiting confirmation; no duplicate request or application. |

Nine initial public website probes executed successfully through local Patchright/Brave after the connector returned UNKNOWN. The subsequent configured-ICP probing call was blocked by tool safety checks before execution; no new ICP response, tariff, or retailer-side blocker was established. These are unresolved adapters, not quote-only conclusions. The public online quote surfaces must still be exhausted. No rate values were borrowed from third-party comparison sites.

## Powershop Staying Power

Staying Power redemption accounting distinguishes standard and future packs.

Remaining: obtain complete ICP-specific schedules and effective dates; confirm GST and levies; quantify mandatory bundles and credits; reconcile Powershop rates with invoices and forecast future pack values only when published; add verified tariffs to the independent catalogue. Do not move unresolved evidence into the ranking.


## Second pass — public quote contracts and offer rules

Inspected live, publicly served JavaScript in Patchright Brave. No household identifiers were submitted during this pass.

- Genesis: [frontend bundle](https://www.genesisenergy.co.nz/_next/static/chunks/4502-ce2b1bbf8b3bf5a1.js) calls POST /api/npa/proxy/supplyPoint/getICPList (ICPDetail with ICPIdentifier and includeMeter) and POST /api/npa/proxy/online/pricing/getOffers. The latter uses the qualified supply point and plan types. Response normalization and live property qualification are outstanding.
- Electric Kiwi: [frontend bundle](https://join.electrickiwi.co.nz/main.a9ae654c3b695aa8.js) declares GET join/power/v3/connection/validation/{ICP}, GET join/power/v3/connection/validate/{ICP}, and GET join/power/v3/priceplans/{ICP}, hosted by https://api.electrickiwi.co.nz/. No verified response schema or household result. Opening the public join page initializes a transient anonymous progress session automatically; no personal fields, application or switch submitted.
- Meridian: [join application](https://join.meridianenergy.nz/) uses /api/graphql and displays Home/Business qualification; extract named read-only operations next.
- Nova: [frontend bundle](https://www.novaenergy.co.nz/sites/default/files/sf/static/js/main.chunk.js) uses Visualforce remoting makeECServiceCall and campaignList for address qualification and campaign pricing. The official join UI states address details are used to provide pricing. No submission.
- Ecotricity: the official onboarding page explicitly permits address or ICP lookup and quote retrieval. Use the ordinary attested frontend; no attempt to defeat the attestation.
- Octopus: rates-only flow reached a property qualification screen using a browser-restored address. This was not verified as the configured household and was not used for pricing. Main-home and solar selection precede plan selection.
- Pulse: the [rates page](https://pulseenergy.co.nz/customer-hub/your-freedom-plan/our-rates/) explicitly requests a manual comparison, but the separate online signup has an address field, so this is not proof that all online pricing routes are unavailable.

Automated public offer terms: providers/major-terms.mjs and refresh-major-terms.mjs. Live refresh 10/10 public plan pages; explicit weekday/weekend/night usage multipliers, conditional credits, loyalty-pack terms, selectable free-hour constraints. Daily report refresh calls this independently of Billy. No price or eligibility is inferred from terms alone; unknown base rates and mandatory bundle costs remain withheld.

## Third pass — retailer-supplied EIEP14A and agreement reconciliation

Retailer EIEP14A replies are validated before import.

Agreement reconciliation is supported; personal results are kept privately.

Local Energy's welcome email confirms that the application is still being processed; no tariff schedule was attached. The public regional rate is not a confirmed property tariff, and Billy is not evidence of the signed rate.

Automated tests and report generation were run.

## Fourth pass — validated independent Powershop seasonal tariff

Powershop's official [ratecard index](https://www.powershop.co.nz/our-rates/) links the Auckland North & West residential PDF. The new refresh follows the current link rather than a dated hardcoded path, validates the region, units, GST/levies, four user/discount sections, ordered twelve monthly columns and identical controlled/uncontrolled rates. The parser matches the authenticated current ICP agreement, UNET network, standing charge, effective date and full weekday/weekend schedule, and requires current authenticated evidence. The standard rates are checked against private invoice usage charges. The actual-consumption replay and conditional special-rate scenario are calculated locally. The latter requires all Specials, Staying Power at the published baseline discount, and estimated monthly pack usage; it is not a guaranteed bill or an additional whole-bill loyalty discount. No annual extrapolation. The daily refresh runs after meter import and the report shows monthly rates, audit and coverage separately from Billy. Coverage now identifies Powershop's independent current plan, not a newly qualified switch offer. The PDF text parser uses uv and pinned pypdf 6.1.3; missing dependencies or invalid/changed evidence withhold results.

## Fifth pass — tariff import correctness and Local Energy discrepancy

Public page link discovery through Patchright: Mercury electricity-open-term and flex-rates returned HTTP 200 with no downloadable tariff link; Genesis products HTTP 200 with no tariff-file links; Meridian pricing-rates HTTP 200 with plan links but no ratecard; Ecotricity home page links to its onboarding price flow; Electric Kiwi plan page links to /power/prices; Nova rates FAQ HTTP 200 and no structured price file; Contact direct HTTP 403 and Octopus direct HTTP 429 (browser-rendered pages previously reachable). No property lookups were attempted. These HTTP responses do not demonstrate permanent external barriers or lack of online quotes. Pulse link enumeration failed on an invalid link URL; previous public signup discovery stands.

EIEP conversion now handles padded/omitted trailing CSV fields, exactly matches reviewed NSP, distributor price category and loss category against published allowed lists, rejects contradictory effective dates and duplicate active tariff types, and propagates active tariff date bounds into the resulting plan. Regression fixtures cover mismatches, ambiguous dates and rates, and expiry. Mercury's invalid catalogue remains unchanged and excluded.

Local Energy cross-validation compares published and external model tariffs using private billed usage.
