# Auckland retailer adapters — assigned ten

> Pricing policy (2026-12-02): historical investigation notes below may describe earlier confirmation gates. Applicable official published prices are accepted for comparison without a signed quote or customer acceptance; only actual missing cost components, conflicts and explicit restrictions limit comparability. See AGENTS.md.

Observed 1 December 2026 in Brave/Patchright. Configured household is on Vector. No quote/contact form submitted; no account created or electricity switch initiated.

| Registry trader | Evidence and eligibility | Automated result |
|---|---|---|
| Switch (2degrees) | [Power](https://www.2degrees.nz/power), [help](https://www.2degrees.nz/help/broadband-help/getting-started/help-with-power). Requires a broadband plan and advertises 10% off power while bundled. Address qualification endpoint observed at api.2degrees.nz/sales/v3/qualification/addresses/search; broadband plan cards and offers endpoints are not electricity tariffs. Exact unit was not verified; the first query returned unrelated suggestions and the subsequent exact-unit probe was blocked. | Daily mandatory-bundle evidence; no electricity-only rate. |
| Wise Prepay Energy | [Plan catalogue](https://www.wiseprepay.co.nz/plans), [service fees](https://www.wiseprepay.co.nz/service_fees). Two product IDs, price depends on network/property, quote explicitly requested by address or ICP. | Live catalogue, no unverified price. |
| For Our Good | [Official site](https://www.forourgood.nz/); About and Contact only, no tariff or self-service qualification located. | Live contact-only evidence; eligibility unknown. |
| Hanergy | [12-month Vector bundle](https://hanergy.nz/event/hanergy-12-month-fixed-price-electricity-broadband-bundle/), [address lookup](https://hanergy.nz/join/). Mapbox autocomplete and Firestore observed; no verified tariff response for exact ICP. Advertised low/standard rates exclude GST and are conditional on broadband; referral/bundle discounts not assumed. | Extract published daily/usage prices with GST; not ranked as standalone electricity. |
| Simply Energy | [Electricity supply](https://simplyenergy.co.nz/electricity-supply/) states supply is designed for commercial and industrial customers, with fixed, spot and hybrid offers and a contact form. [Spot pricing](https://simplyenergy.co.nz/help-and-support/spot-pricing/) gives a half-hour formula: (final relevant GXP price in $/MWh divided by 10 + 0.7c/kWh spot fee) × actual load. Tax basis, residential eligibility, household delivery charges and other applicable contract fees are not published. | Spot fee retained as an unverified-tax partial component; no ICP-specific residential comparison. No contact form submitted. |
| Plus Energy | [Community Power FAQs](https://communitypower.co.nz/about-us/faqs/), [terms](https://communitypower.co.nz/about-us/terms-and-conditions/). Existing-bill price-match or bespoke quote. Donation is not a household discount. | Live quote evidence. |
| Gallagher & Co Consultants | [Adonis Energy](https://adonisenergy.net/electricity). Residential indicative peak/off-peak tariffs, separate levy, location-variable daily charges; send invoice for offer. No fixed term/break fee. Exact network schedule and quote not verified. | Live GST-inclusive peak/off-peak and daily prices plus levy, excluded from annual ranking. |
| Deep Energy | [Price schedule](https://www.deepenergy.co.nz/pricing/), [join request](https://www.deepenergy.co.nz/join/). Standard Anytime and Low Fixed Charge Anytime current list prices, GST-inclusive EA levy additional. Low plan requires principal residence, usage under about 8,000 kWh and approval; configured Billy forecast exceeds that threshold. No setup/switch fee; optional fees and up to $500 conditional refundable bond. The public join page asks for name, email, phone, supply address and ICP, states approval is not instant, and says the team will contact the applicant before supply. It offers no read-only property price/eligibility result; submitting the form would initiate an application and was not done. Jan 2027 TOU requires three completed billing cycles and meter criteria; April 2027 prices pre-release. | Public Auckland rates remain regional scenarios; address-specific eligibility and accepted price require a manual application, so not ranked. |
| Stack Energy | Both stackenergy.co.nz and www.stackenergy.co.nz refused connection in Patchright. Registry shows existing residential connections, not new-customer acceptance. | Live unavailable result. |
| PowerHub | [FAQ](https://www.powerhubgroup.com/faqs), [fee schedule](https://www.powerhubgroup.com/powerhub-plans). Half-hourly wholesale price, network/meter/levy pass-through, service/billing/payment/credit/switch fees, membership; refundable prudential separate. Requires property acceptance and actual interval usage plus network and meter charges. | Live fee extraction, no invented flat tariff or projected cost. |

## Implementation and verification

- providers/assigned-auckland.mjs is isolated from other retailer workstreams. It reads official public pages, checks expected evidence, extracts price numbers rather than storing hardcoded rates, and fails closed per retailer.
- refresh-market.mjs calls it during the existing daily report refresh. No extra timer or outbound requests for enrollment. Each status is linked to its source.
- EIEP14A is preferred when available; no validated public EIEP14A endpoint for these ten was identified in this investigation. The [Authority's consumer data guidance](https://www.ea.govt.nz/industry/consumer-data/) provides the request route. Use existing import-eiep and convert-tariffs when the retailer supplies a file; review property, GST, validity and terms before ranking. No new requests were sent in this workstream.
- Live integration: node refresh-market.mjs exited 0; 26 Billy plans, 31 active traders, 4 regional rates (including 2 Deep Energy), 10 assigned catalogue statuses. Stack's connection refusal was recorded, not treated as a successful price.
- Offline: node --test providers/assigned-auckland.test.mjs; go test ./...; go build -o bin/powerslop .; rendered reports/latest.html and visually inspected in Brave.
- Remaining: no ICP-confirmed offer from these ten; 2degrees/Hanergy exact-address qualification and tariff API, quote-only retailers, Adonis schedules and PowerHub interval/charges require additional work/data. Published figures remain distinct from verified property-specific ranking.

## Follow-up verification

Stack Power STAK is listed at https://register.ea.govt.nz/ with current website https://cnergy.co.nz/. Its public site offers an invoice-based quote and app signup; the old website failure is no longer the current evidence. Wise signup page is checked separately: only an explicit live closure notice establishes closure; an empty form does not.

## Glo-Bug property-area match — 2 December 2026

Check the configured postcode against the published retailer region before applying regional rates.

The standard-user selection reflects the verified actual half-hour readings already exceeding the calculator's low-user threshold; the missing 18 dates are not extrapolated. The incomplete interval year is still not used as an annual cost baseline.

## Simply Energy pricing route — 2 December 2026

Patchright Brave loaded the official electricity supply and spot pricing pages with HTTP 200. The public supply page describes commercial and industrial supply to more than 1,300 customers, lists fixed, spot, hybrid and power purchase agreement options, and ends with a name/contact form saying the team will follow up. The form does not provide an automated household quote and was not submitted. The spot pricing explainer publishes the half-hour calculation as `(Energy Charges + Spot Fee) × Load`: final GXP price in $/MWh divided by 10 plus a 0.7c/kWh spot fee, multiplied by the ICP's actual half-hour kWh. The fee's GST basis, all residential eligibility, line/delivery charges, daily fees and complete contractual charges are not published. This is evidence of a spot price component, not a residential tariff or verified ineligibility.

`providers/assigned-auckland.mjs` now refreshes both official pages, extracts and validates the spot formula and fee, and stores the fee as a partial component with unknown tax basis. It remains outside the comparison. No contact form was submitted.
