# Powershop API discovery

Observed 1 December 2026 using the account owner's browser. This is an unofficial authenticated API, not an open public tariff feed.

| Component | Evidence |
|---|---|
| Web login | Device-bound single-use link (six-hour validity stated in the email), despite OTP-labelled UI |
| GraphQL | Live HTTP 200 at https://api.powershop.nz/v1/graphql/ |
| Account/property | One account, expected ICP uniquely matched |
| Hourly/daily consumption | Live two-day sample returned 48 hourly and two daily ACTUAL readings |
| Frequency schema | Live enum includes RAW_INTERVAL, FIVE_MIN_INTERVAL, FIFTEEN_MIN_INTERVAL, THIRTY_MIN_INTERVAL, HOUR_INTERVAL, DAY_INTERVAL, WEEK_INTERVAL, MONTH_INTERVAL, QUARTER_INTERVAL, DAILY, POINT_IN_TIME, INTERVALIZED |
| Bills, agreements, vouchers, transactions, balances | Authenticated read-only account data |
| Half-hour consumption | Actual interval data, subject to availability |
| REA | Passive page evidence retained; full static analysis incomplete |

Current frontend bundle: __common-e9dfb7c0d5d1a9390822f1cc5742de21.js. Source reference: https://github.com/PMKA/powershop-nz/tree/4ca7f1740b50f638d758548a464708b02067bfb6 .

Measurement values are decimal strings, unit kwh, explicit timezone offset, inclusive startOn/endOn date filters and cursor pagination. Use timestamps as instants; repeated daylight-saving wall-clock times are not duplicates. Only actual readings go into pricing. No interpolation from coarser readings. Do not assume enum availability implies historical coverage. Do not guess money units for balance/voucher/charge fields; reconcile against invoices before normalizing those fields.

Provider module: providers/powershop.mjs. Transport injection decouples query contracts from login. Only fixed read operations are exposed; no mutations. The meter CLI uses the existing authenticated Brave page's Firebase client token in page context; it never exports or persists that token. It can refresh the token through the existing page session, and does not perform email sign-in.

Private REA evidence and screenshot: data/powershop-discovery/. The empty network-capture files reflect the unsuccessful request-body capture, not an absence of network activity.

## Repeatable retailer workflow

1. Identify official public tariff endpoints, and record eligibility/region/GST/fees and date coverage. Use the official account login only where needed and with authorization.
2. Inspect shipped frontend query or API contracts; use REA's passive browser inventory with exact origin scope and keep bounded local evidence. Do not capture or retain tokens, passwords, cookies, signed URLs, or payment instruments.
3. Implement read-only provider methods: identify ICP, measurements, tariffs/agreements, bills, applicable credits and vouchers. Keep auth separate from query contracts.
4. Label evidence as live, static frontend, upstream, or fixture. Test decimal units, DST, paging, stale data, estimates and missing dates. Reconcile costs and kWh to issued bills.
5. Run one authorized live probe before enabling automated refresh. Treat access controls, provider terms, rate limits and safety blocks as boundaries. Never guess missing records or silently broaden property/account scope.
6. Keep EIEP13A/14A ingestion as fallback and independent validation. No supplier switching or payment mutations in a comparison adapter.

Test: node --test providers/powershop.test.mjs

## Authenticated transition audit — 1 December 2026

Existing authenticated browser session remained usable at `https://app.powershop.nz/dashboard`; no new login or credential export was necessary. The legacy `https://secure.powershop.co.nz/` presents a separate password login. Do not assume it authenticates the current frontend.

| UI route / screen | Observed behavior | Corresponding recovered operations (not newly validated) |
|---|---|---|
| /dashboard | Shop, billing period selector, pack value/price/savings, available and cart states | billingPeriods, vouchers |
| /dashboard/usage | Weekly usage and gross cost, links to detailed trends, heatmap, meter reads | measurements |
| /dashboard/usage/trends | Daily/monthly/billing period/yearly, kWh/cost toggle, quality legend | measurements, agreements |
| /dashboard/usage/usage-pattern | Linked heat map | measurements |
| /dashboard/usage/meter-readings | Linked meter reads | measurements |
| /dashboard/bills | Account review PDFs, transaction filters, account balance | bills, transactions, balance |
| /dashboard/bills/pantry | Purchased pack costs, values, remaining balances split into current and future availability | vouchers |

Yearly UI selects `usagePeriod=MONTH_INTERVAL`, `startOn=YYYY-01-01`, `endOn=YYYY-12-31`; cost view adds `usageType=cost`. Daily selects `DAY_INTERVAL`. These are UI route parameters, not API endpoints. The annual view distinguishes estimates and actual bars, so do not import the displayed total as an actual complete year. Observed current plan time bands from 1 April 2026: weekdays peak 07:00–11:00 and 17:00–21:00; other weekday hours and weekends off-peak. Use agreements for actual effective dates, not hardcoded windows.

Browser network list showed 13 POSTs to the existing GraphQL endpoint during the trend session. Attempted passive operation-name capture returned no usable operation names; no raw payloads, headers, credentials or session tokens were retained. The prior schema/operation evidence classifications remain unchanged. Added fixture-tested methods for billing periods, raw balance/payment summaries and ledger-scoped transactions. No new live API result is claimed.

Switching: https://www.powershop.co.nz/refunds-policy/ sections 1.2(b) and 2.1(b) allow applications to cancel excess Powerpacks and request a refund on switching away. Refunds are not automatic/guaranteed. Treat pack value and refundable cost separately. Private observed balances and screenshot are under data/powershop-discovery; never commit them. No shopping-cart mutation, payment, cancellation, or account closure was performed.

## Authenticated interval retrieval

Run `node meter.mjs --full` to retrieve actual half-hour data. Coverage, reconciliation and personal account history are private.
