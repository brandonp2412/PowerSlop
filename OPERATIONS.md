# Powerslop operations

Manually run the monthly Powershop Staying Power purchase on Glass using the existing Brave/Patchright runtime, Bitwarden username and local mail.

```sh
cd ~/powerslop
node powerslop.mjs --self-test
node powerslop.mjs --inspect
node powerslop.mjs --max-price=70.00
node powerslop.mjs --max-price=70.00 --pay
```

`--inspect` never adds anything or pays. The default preview with an explicit maximum price may add one pack to an empty cart and stops at checkout. `--pay` also requires typing the exact displayed amount before clicking Pay Now once. The existing direct debit must be selected; the script never changes payment methods.

the example $70 cap is not a default. Set your own cap. Property and ICP are configured in private data/household.json; environment overrides are supported. Brave must already be running with its local debugging port (9223). Uses its existing browser context and a new tab (foreground for manual preview/payment, background for inspection). No passwords or magic links are logged. Private screenshots and monthly payment attempt journal live in runs/; the journal blocks repeat attempts even if the outcome was uncertain. Reconcile purchases via Activity and invoice before any manual recovery. No schedule configured. A successful click is not proof of payment; confirmation selectors have not been observed.

Original evidence: 2026-12-01/workflow.md and five screenshots.

## Electricity comparison engine

```sh
cd ~/powerslop
go build -o bin/powerslop .
./bin/powerslop bills
./bin/powerslop import-eiep path/to/retailer-file.csv
./bin/powerslop import-meter path/to/timestamp-kwh.csv
./bin/powerslop report
```

Copy household.example.json to data/household.json and fill in your ICP, network, property and current retailer; keep it private. The local SQLite store is private. PDF extraction uses pypdf and the existing notmuch mail index. On Nox, `powerslop-report.timer` regenerates reports daily at 09:30 NZ time with persistent missed-run handling and bounded retries; its unit files are stored under `~/slop/powerslop/`. The latest report is reports/latest.md. Bill cost means Powerpack acquisition cost allocated to the period; it excludes separate account/promotional credits. Old and new invoice formats are supported.

EIEP13A imports validated single-register actual half-hour readings (prefer fixed NZST); ambiguous daylight-saving timestamps, estimated reads and multiple registers fail closed. EIEP14A CSV/JSON is validated and archived with plan attributes. Property-specific tariffs can be compared from directly published rates or imported catalogues; automatic EIEP14A normalization is implemented for supported flat/time-of-use schedules. The Go Plan/Band structs document the catalogue shape. Use GST-inclusive NZD, weekday Sunday=0, time in local minutes (0–1440), and split midnight windows. Fresh source verification is required. Complete observed calendar months are sufficient for the recurring monthly comparison; annual replay requires a complete year. Unsupported fees, complex conditional offers, public holiday schedules, register-specific rates and Powerpack projections must not be entered as verified simple plans. Do not enter sample tariffs into the real catalogue.

FOSS upstream: github.com/lightswitchnz/eiep-validate (MPL-2.0), modernc.org/sqlite, pypdf. Silly Billy and Powershop NZ were researched as references; not integrated as runtime dependencies. REQUESTS.md contains retailer data request drafts. Outreach state is stored privately.

## Automated incoming data and tariff conversion

The daily service collects matching retailer CSV/JSON/ZIP attachments into private data/incoming/, validates and archives them, then writes data/tariff-candidates.json and data/generated-plans.json. Use applicable official published prices without manual customer acceptance or approval. Include disclosed mandatory charges and only withhold incomplete or conflicting tariffs, explicit exclusions and unsupported calculations. For EIEP imports, data/tariff-reviews.json supplies reusable tariff mapping (retailer, plan ID, ICP, network code, price category, register and tax basis); source updates are revalidated automatically without a new approval. No synthetic tariff enters the catalogue. The initial automated collector matches known sender domains and request subjects; treat attachments as untrusted until verified.

Meter adapter: `node meter.mjs --self-test`; `node meter.mjs --full` retrieves actual half-hour readings through an authenticated Patchright session. Private data remains under `$HOME/slop/powerslop/meter-data/`. Coverage and reconciliation are calculated at runtime.

Matrix: configure private data/matrix.json with Homeserver, UserID, RoomID and TokenEnv (access token in a protected service environment). The sender checks invite-only, unencrypted rooms and sends only a changed verified top-ranked plan, not raw bills. No destination configured: existing default room could not be verified, and no message was sent. Encrypted rooms need a suitable E2EE sender.

Public retailer feed URLs are not available yet; email attachment ingestion runs daily, not recurring outbound emails. No auto-switching or purchase action is scheduled.

## Retailer API adapters

See POWERSHOP-API.md for verified API findings and the common retailer integration workflow. Run `node --test providers/powershop.test.mjs` for offline provider contract tests. Authenticated half-hour retrieval is verified. The opt-in daily API refresh uses an existing authenticated session; missing readings are never synthesized.

## External market comparison

A private, manually captured bill-based comparison can be stored as data/market-comparison.json (schema MarketComparison in market.go). Reports validate the current household, source date and latest invoice; rank modeled annual costs separately from actual interval replay; show verified introductory credits and reprice observed billed usage for flat tariffs. This is a provisional market snapshot, not an automated live tariff adapter or verified annual replay. Never use this section to trigger automated switching or notifications.

See LOCAL-ENERGY-API.md for the public signup form and safe provider transition workflow. The Local Energy account adapter requires an approved supplier application and portal activation.

## Automatic market refresh

Run `node refresh-market.mjs` to refresh regulator coverage and direct public rates, with optional saved Billy comparison. Billy is retained as a cross-validation input and never supplies a Powerslop recommendation. An absent, invalid or failed Billy refresh keeps its prior dated snapshot while independent public adapters continue. A regulator refresh failure does not stop retailer adapters. See BILLY-API.md for setup, evidence, limitations and coverage. The daily report invokes the same command. The comparison URL is private and must be updated when the underlying bill changes; no new invoice is automatically sent to Billy.

## Retailer email and opt-in credit consent

Connect the customer's mailbox using their own Maildir/IMAP sync, notmuch index and msmtp account. Configure the private household ICP once; generate all outbound tariff drafts with `python tariff_requests.py --retailer Nova --to info@novaenergy.co.nz` or `python tariff_requests.py` for the private queue. The generator inserts the configured ICP and never sends a request.

For a pending supplier application, copy `credit-consent.example.json` to `data/credit-consent.json` (0600). Explicit consent to the credit check must be captured from that customer for that application before setting consentEnabled. Set an application ID, submission and expiry timestamps (maximum 30 days), exact supplier sender, expected subject and DKIM signing domain, trusted receiving MTA authserv ID (the MTA must remove forged auth results), and the customer account/Maildir/SMTP account. For manual processing pin the exact incoming Message-ID. Preview using `python credit_consent.py --manual --dry-run`, then execute `python credit_consent.py --manual` only when the customer has authorized the exact YES reply. Automatic mode requires separate autoReplyEnabled opt-in; use `python credit_consent.py --automatic --dry-run` to validate before installing the supplied user systemd service/timer examples (remove .example and use matching credit-consent.service/.timer names). Run the mailbox sync independently. The script accepts only the verified specific request and a single one-word reply per application, journals the attempt before SMTP, and refuses retries on uncertain outcomes. No default consent, no blanket future permission, no automatic reply to unauthenticated messages.

The actual-consumption comparison replays independently retrieved conditional and regional rates on contiguous actual half-hours, reports complete calendar-month averages, and withholds annual totals unless a full actual year is available. Wholesale replay uses the matching registry GXP, settled half-hour prices, current network tariff, loss factor, and published retailer charges; partial components remain explicitly outside the verified ranking.

## Retailer rate previews

The daily market refresh runs these read-only price previews.

- [Contact](https://journey.contact.co.nz/residential/find-a-plan) qualifies the address and captures the Basic, Good Weekends, Good Nights and Good Charge responses from the browser's price requests. The adapter uses the campaign-specific day and night rates and checks the effective dates. Basic has a separately itemized EA levy. The Good plans publish their free or reduced rates directly. Broadband and mobile credits require the relevant subscriptions.
- [Electric Kiwi](https://www.electrickiwi.co.nz/power/prices) qualifies the address and ICP in the public pricing flow before retrieving Everyday, MoveMaster and Sunday Saver. The replay uses 21:00–22:00 as a fixed eligible Hour of Power selection. Sunday Saver requires a broadband or mobile bundle and advance payment. The report includes a first-year scenario with Choice mobile at its advertised 5 GB base price. The $250 advance payment is credited toward the bill. The long-run comparison still needs the exact half-price Sunday tariff or a priced three-service bundle.
- [Ecotricity](https://onboarding.ecotricity.co.nz/) returns seasonal ecoANYTIME and ecoSAVER schedules for the configured ICP. Powerslop checks the weekday and weekend charts against the retail, distribution and transmission components, including the separate levy, metering and administration. Both plans can have time-varying import costs.
- [Mercury](https://www.mercury.co.nz/electricity-open-term) matches the address and ICP, then fetches Flat and Flex rates from the public join application's offer API. The same flow retrieves the one-year offer and its current credit terms. The emailed catalogue still has duplicate rates with conflicting effective dates and validator findings. The comparison uses the independently retrieved public rates.
- [Meridian](https://join.meridianenergy.nz/) uses the public home and ICP qualification to reach the Freedom and Night Saver cards. The prices include GST and the EA levy. The new-customer credit and solar buy-back conditions are shown separately from recurring import costs.
- [Nova](https://www.novaenergy.co.nz/join) qualifies the exact ICP and retrieves standard and low-user residential prices through the public Visualforce quote flow. Powerslop adds the separately itemized EA levy to the composite usage rate and includes GST.
- [Octopus](https://octopusenergy.nz/signup?rates) qualifies the ICP as a main home without solar, then reads the Flexi and Free Lunch cards with GST on and rounding off. The adapter checks the displayed time bands and retains the retailer's plan IDs.
- [Toast](https://www.toastelectric.nz/electricity-pricing) returns GST-inclusive daily and uncontrolled charges for eligible properties. The configured Auckland ICP is outside its supply area. The adapter was also tested live against an eligible Orion quote.

The two free-period adapters retain the retailers' fair-use limits. If replayed usage crosses a limit, Powerslop withholds that calculation because any subsequent adjustment depends on the retailer's discretion.

## Unresolved tariff components

The daily [market](refresh-market.mjs), [catalogue](refresh-remaining-nine.mjs), and [wholesale](refresh-wholesale-six.mjs) refreshes record source changes. Mail ingestion rechecks recognized tariff attachments.

| Retailer | Latest evidence |
|---|---|
| Pulse | The daily public ICP check records the price calculator result. The latest lookup returned no rates. When the previous lookup returned product metadata, the next screen requested contact details to proceed. |
| Simply Energy | Published spot margin and commercial supply terms. Metering and administration amounts and an applicable residential tariff are missing. |
| Plus Energy / Community Power | The public join flow requests a bill for a discretionary price match. The service-fee schedule supplies no import tariff. |
| Gallagher / Adonis | The electricity page publishes indicative usage rates and says daily rates can vary by location. The applicable daily charge is still missing. |
| Stack / C+nergy | The public quote page resolves the address and ICP and offers to email pricing after review. |
| PowerHub | The published billing rules support the known-charge subtotal. Full replay needs the meter-provider rental and PowerHub's allocation of Vector's trader-level transmission charge. |
| Power Edge | Public ICP lookup qualifies registry details. The solar-owner quote flow gives no applicable import rate. |
| Aotea | The battery and subscription are mandatory. Its published Northern network schedule matches Vector’s distribution row for the configured ICP. Current transmission and the battery’s effect on metered imports remain unresolved. The daily refresh rechecks the network schedule. |
| Telnet Energy | The public application describes individual offers and solar terms without a residential import schedule. |
| Lodestone | The exact ICP is outside the supply area. Hawke's Bay and Waikato pages both lead to a property quote. The general EASY Plan describes evening pricing and annual carry-over settlement without publishing the unit prices. |
| Paua to the People | Metering, administration and levy amounts are published. The fee table's GST basis and Auckland transmission allocation remain unresolved. |
| Tensor NZ | The prices page points to a contact form. The customer terms require a remotely communicating smart meter. No import schedule was found. |
| Orange Services | The current participant register has no supplier website. The historic audit states no new connections. Present enrolment terms remain unknown. |

See [assigned retailers](ASSIGNED-AUCKLAND-RETAILERS.md), [wholesale follow-up](WHOLESALE-SIX.md), and [eligibility follow-up](FIVE-RETAILER-FOLLOWUP.md) for source links and earlier probes.


## Browser investigation log

Start retailer website investigations with local Jev. Use Patchright for browser work that the Jev attempt could not complete and record the reason here. The scheduled scrapers use deterministic browser calls.

On 3 December 2026, OpenJev MCP reached the shared Brave allocator but failed before navigation with “Automation tab creation failed”. The local Jev SDK successfully opened Electric Kiwi, Nova and Pulse in isolated Brave sessions. Jev verified Nova’s ICP and returned two residential quotes. Pulse’s manual ICP step loaded, but its price calculator returned a retailer error.

| Patchright fallback | Jev attempt and reason |
|---|---|
| Electric Kiwi | The local Jev SDK rendered the pricing page. Its autocomplete script threw an error reading `then` and the page stayed on the pricing landing page after the address step. Isolated Patchright reached connection discovery, verified the ICP and reproduced the sequential validation and price requests. |
