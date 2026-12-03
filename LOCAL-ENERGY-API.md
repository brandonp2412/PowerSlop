# Local Energy provider discovery

> Pricing policy (2026-12-02): historical investigation notes below may describe earlier confirmation gates. Applicable official published prices are accepted for comparison without a signed quote or customer acceptance; only actual missing cost components, conflicts and explicit restrictions limit comparability. See AGENTS.md.


Observed 1 December 2026 through the official websites, using Patchright.

## Pricing

- Retailer: Local Energy, Local Residential Standard.
- Public Auckland offer at https://switch.local.energy/en_NZ : NZD 2.70/day and 0.23/kWh including GST.
- Property-specific Billy comparison at https://billy.govt.nz/start showed different rates (private evidence retained under data/market-evidence). General offer is not a property-specific tariff. Require confirmed rates, eligibility, effective date and fees before submission.
- https://www.local.energy/buy-power confirms no lock-in/break fee for this offering; prices may change. https://www.local.energy/terms-conditions sections 1.3, 2 and 3 explain application acceptance, possible bond/credit criteria, and transfer from existing supplier.
- Quote contact: https://www.local.energy/contact, hello@local.energy.

## Signup surface (public frontend)

GET https://switch.local.energy/en_NZ/sign-up renders an Odoo-style website form. DOM form method POST, action https://switch.local.energy/website/form/; actual submission response and wire contract have not been observed. Do not directly post to the action; use the official browser workflow only after the user has reviewed the quote, applicable terms, personal data and consent. No standalone account/password field is presented; submitting begins a supplier transfer application.

| Field name | Purpose | Required / conditions |
|---|---|---|
| name | Full name | Yes |
| email | Email | Yes |
| phone | Phone | Yes |
| x_studio_date_of_birth_internal | Date of birth, DD/MM/YYYY | Yes |
| Is your property residential or commercial | Residential / Commercial | Yes |
| company_name, x_studio_commercial_type | Business details | Conditional commercial |
| x_studio_icp_ | ICP | Optional in UI, required by our own identity validation |
| street, street2, city, zip | Address, suburb, region, postcode | Street and city required |
| x_studio_plan_id | Plan ID | Hidden by default; do not populate hidden fields directly |
| x_studio_tariff_type | Low User / Standard | Yes |
| x_studio_billing_freq | Weekly / Monthly | Yes |
| x_studio_movingswitchover_date | Requested switch date | Optional |
| x_studio_credit_check_approved | Credit check consent | Optional, never infer |
| x_studio_previous_address, x_studio_previous_suburb, x_studio_previous_city | Prior address | Optional |
| x_studio_referred_by | Referral | Optional |
| Agree to Term & Conditions | Contract assent | Required; explicit authorization only |

The DOM exposes hidden conditional fields for financial vulnerability and medical dependence. Do not infer or fill them. Hidden plan select contains region codes AKL, CHC, TAU, WLG, HAM, QTN, WHG, DUN, PMN, NAP each with -RES-STD and -RES-LOW. Codes are observed candidates, not proof of coverage or eligibility.

## Repeatable onboarding sequence

1. Identify the ICP using verified household configuration and retrieve public tariffs and a property-specific written quote.
2. Reconcile cost and contractual obligations; identify outgoing credits/refund rules and pending scheduled purchases.
3. Open the official signup form, choose Residential, confirmed tariff category and billing frequency, enter only verified customer information.
4. Show full form, quote, switch date, terms and credit-check status for explicit user authorization.
5. Submit once through the UI, retain non-secret outcome and correspondence; never retry an uncertain submission blindly.
6. Wait for retailer confirmation before marking the supplier switched; record acceptance, effective date, portal activation flow, billing and meter data contracts. Capture only redacted schemas, not credentials or raw personal data.
7. Verify first invoice against quoted terms and consumption; use outgoing provider final invoice and settlement to close the old account history.

Personal application outcomes and operational records are stored privately. See ONBOARDING.md for reusable implementation.
