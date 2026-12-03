# Billy and retailer coverage

Observed 1 December 2026 via Patchright on Glass.

- Billy is a Next.js site. The ordinary comparison route renders retailer names, plan names, annual amounts and a detailed pricing dialog for each plan. No distinct public JSON endpoint was identified by the browser network/resource observation. This is an automated **UI adapter**, not a verified private API.
- The private saved annual comparison URL lives in data/billy-discovery/config.json. It may identify a household: never commit or share it. Capture is read-only: no signup, switching, cookie extraction, profile creation or invoice uploads.
- All 26 pricing dialogs were read successfully. Each card and detail identity is checked, values are GST-inclusive, and the importer validates the displayed bill against the configured ICP and imported baseline. Bill/retailer changes require a new comparison profile.
- Annual estimates are Billy's model, not actual interval replay. Reopening a saved profile does not prove tariff freshness; see https://billy.govt.nz/faqs. Exact itemized amounts are retained privately.
- https://www.emi.ea.govt.nz/Retail/Reports/HR5D1V provides the active residential trader registry by region. The adapter selects the Residential and Trader report dimensions; duplicate display rows are deduplicated, direct purchasers/generators excluded. Existing customers do not imply signup eligibility.
- Direct adapters: https://www.globug.co.nz/pricing-plans/ (Auckland North/West, cents converted to dollars); https://switch.local.energy/en_NZ (advertised Auckland GST-inclusive rates); https://www.wiseprepay.co.nz/plans (plan IDs, quote needed). Regional rates are kept separate from property-specific comparisons and are not used for automatic switching.
- Refresh: node refresh-market.mjs. Existing daily report timer runs it when the private configuration exists. Browser is opened in an owned background tab and only that tab is closed. A failed refresh never invents a price. No credentials or comparison URLs appear in source or logs intentionally.
- Coverage as of 31 October 2026: 31 active residential traders, 11 in Billy plus GloBug separately priced, 19 not yet priced. Prioritize Switch/2degrees, Wise Prepay, For Our Good and Hanergy. Check availability at the ICP before recommending them.
