# Auckland remaining nine traders — 2026-12-01

> Pricing policy (2026-12-02): historical investigation notes below may describe earlier confirmation gates. Applicable official published prices are accepted for comparison without a signed quote or customer acceptance; only actual missing cost components, conflicts and explicit restrictions limit comparability. See AGENTS.md.


Read-only catalogue investigation. The configured household is on Vector. No switch, account application, or quote request was submitted. The active residential registry is not an enrolment register.

| Trader | Source | Decision |
|---|---|---|
| Power Edge | https://poweredge.nz/join-power-edge/ and https://poweredge.nz/tc/ | Solar-owner packages, individual contract import prices. Export rate is not an import tariff. |
| Aotea Energy | https://www.aoteaenergy.com/power-plan | AE-1 battery installation required; $20/month subscription and wholesale pass-through. Equipment and installation costs cannot be ignored. |
| Ecosmart | https://www.ecosmart.co.nz/legal/rates/ and https://www.ecosmart.co.nz/electricity/api/ | Open residential application (https://join.ecosmart.co.nz/), but delivery charges, loss factor and settled half-hour spot price not included in fee table. API key only available after switching; WITS is authoritative. No fixed term or exit fee; refundable bond. |
| Telnet Energy | https://www.telnetnz.co.nz/en/energy/ | Residential and commercial applications; quote discussed after application. No public all-in price. |
| Lodestone Energy | https://lodestone.co.nz/ and https://lodestone.co.nz/join-us/ | EASY Plan daily allocation, annual carry-over settlement. Address checker is embedded in Zoho Creator; iframe did not return readable controls in browser investigation. ICP eligibility unresolved. |
| Paua to the People | https://pauatothepeople.co.nz/electricity/ | Cheap As wholesale tariff; weekly billing, network and spot pass-through, published partial fees. GST basis not confirmed. Contact for enrolment and property pricing. |
| Tensor NZ | https://www.tensor.co.nz/prices/ | Smart meter customers only; prices link redirects to contact. Residential/commercial, quote needed. |
| Toast Electric | https://www.toastelectric.nz/electricity-pricing | New-customer tariffs list Wellington Electricity, Electra, Powerco Wairarapa and Orion; no Vector tariff listed. |
| Orange Services | https://www.ea.govt.nz/documents/5131/Orange_Services_Limited_-_17_May_Audit_report.pdf#page=26 | Historical regulatory audit explicitly states no new connections; current registry still has active connections, no public offer established. |

No usable public EIEP14A dataset was verified for these traders. The EA describes requesting datasets directly from retailers (https://www.ea.govt.nz/industry/consumer-data/); use the existing REQUESTS.md and tariff-file validation/review process for any responses. Absence of a public file is not proof that no EIEP14A data exists. No requests were sent during this work.

Daily: `node refresh-remaining-nine.mjs` writes its own atomic catalogue file; report.sh calls it independently of the other direct-adapter workstream. Source changes fail closed and expose refresh failure. Catalogue status is kept distinct from ranked pricing. Orange historical evidence is cross-checked against the existing market registry, not represented as a newly verified enrolment policy.

Tests: `node --test providers/remaining-nine.test.mjs`, `go test ./...`. Live: `node refresh-remaining-nine.mjs`. 
