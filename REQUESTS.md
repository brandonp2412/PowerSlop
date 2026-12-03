# Retailer data requests (not sent)

Powershop — to hello@team.powershop.co.nz

Subject: EIEP13A consumption information request

Please provide the most recent 24 months of half-hourly electricity consumption data for my current ICP in EIEP13A format, including actual/estimated status, timezone convention and register identifiers. Please also provide the current plan's EIEP14A tariff and applicable product identification code, including all Powerpack terms.

For each competing retailer:

Subject: EIEP14A retail tariff information request — Vector Auckland

Please provide all generally available residential retail electricity tariff plans applicable to my Vector Auckland ICP in EIEP14A CSV or JSON format, including product identification codes, effective dates, eligibility, GST basis, time schedules, fees, discounts, sign-on credits, and terms. Please identify any plan restrictions requiring a different meter or distributor price category.

Official source: https://www.ea.govt.nz/industry/consumer-data/

## Remaining unpriced retailers — 1 December 2026

Private draft queue: data/tariff-request-queue.json. Official contact emails obtained from https://register.ea.govt.nz/ and retailer contact pages. No new messages sent. Aotea has a contact form; Orange has no listed email. No household identifiers are included in the generic EIEP14A draft. The Authority states generally available tariffs must be provided within five business days: https://www.ea.govt.nz/industry/consumer-data/.

## ICP requirement
Generate drafts through `tariff_requests.py`; it loads the private household ICP (or explicit environment override), validates it and includes it in every request. Earlier generic requests omitted it; do not repeat that error.
