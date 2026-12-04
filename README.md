# Powerslop

Find the cheapest electricity plan for your ICP using independently retrieved retailer tariffs and actual household consumption.

[Open the web comparison](https://brandonp2412.github.io/PowerSlop/) — regional estimates and public tariff evidence. Full connection-specific comparison remains dependent on coverage and a secure ICP lookup.

## Connect your electricity account

The [PowerSlop website](https://brandonp2412.github.io/PowerSlop/) offers a Chromium extension download. Unzip it, enable Developer mode on the browser extensions page, then load the unpacked folder. Alternatively build it locally with `cd site && npm ci && npm run build`, and load `extension/dist`.

Click PowerSlop in the browser toolbar, sign in to Powershop normally, find your ICP, and retrieve actual half-hour readings. Open the comparison directly or save a CSV. No credentials or tokens leave the retailer tab; only the chosen ICP, network code (if available) and usage are transferred locally to the PowerSlop page. This is a read-only integration for Powershop, not a public API or a universal retailer login. Other providers remain manual. The site ranks public examples, not exact connection-qualified offers.

## Project layout

- The root contains the Go CLI and operational entry points such as `report.sh`.
- `providers/` contains retailer integrations, shared JavaScript modules, and their tests and fixtures.
- `scripts/` contains retailer refreshes, browser discovery utilities, and the JavaScript spacing checker.
- `examples/` contains configuration templates and example systemd units.

## Formatting and tests

Run `go build -o bin/powerslop .` before the JavaScript tests. With Node.js 24, run `npm ci` to install the JavaScript tooling.
`npm run format` formats `.mjs` and `.cjs` files and adds blank lines between
top-level statements. Consecutive imports and `require` declarations can stay together. In the outermost
blocks, it also separates loops, `try` blocks, and other large constructs
from adjacent statements. `npm run lint`
checks lint and top-level spacing. `npm run check` also checks formatting
and runs the Node.js tests. GitHub Actions runs it on pushes and pull requests.
`npm run spacing:go` checks `gofmt` and requires a blank line between Go
declarations. Consecutive imports and declarations within the same group can
stay together. `npm run format` also applies the Go formatting rules.

## Auckland retailer pricing

[Electricity Authority residential trader register (October 2026)](https://www.emi.ea.govt.nz/Retail/Reports/HR5D1V?MarketSegment=Res&ParentCompany=N&RegionType=REG_COUNCIL&Show=ICPs).

- [x] [Mercury](https://www.mercury.co.nz/)
- [x] [Contact Energy](https://contact.co.nz/)
- [x] [Genesis Energy](https://www.genesisenergy.co.nz/join)
- [x] [Powershop](https://www.powershop.co.nz/our-rates/)
- [x] [Meridian Energy](https://www.meridianenergy.co.nz/)
- [x] [Switch / 2degrees](https://www.2degrees.nz/power)
- [x] [Electric Kiwi](https://www.electrickiwi.co.nz/)
- [x] [Nova Energy](https://www.novaenergy.co.nz/)
- [ ] [Pulse Energy Alliance](https://pulseenergy.co.nz/)
- [x] [Glo-Bug](https://www.globug.co.nz/pricing-plans/) (new connections paused)
- [x] [Ecotricity](https://ecotricity.co.nz/)
- [x] [Wise Prepay Energy](https://www.wiseprepay.co.nz/plans)
- [x] [For Our Good / Nau Mai Rā](https://check.naumaira.nz/)
- [x] [Octopus Energy](https://octopusenergy.nz/)
- [x] [Hanergy](https://hanergy.nz/join/)
- [ ] [Simply Energy](https://simplyenergy.co.nz/). The public spot fee and formula are available. Residential delivery rates are unavailable.
- [ ] [Plus Energy / Community Power](https://communitypower.co.nz/). One-off service fees are public. No tariff rate card is available.
- [x] [Gallagher & Co Consultants / Adonis Energy](https://adonisenergy.net/electricity). Auckland usage rates, daily rates and the service-fee schedule are published. Rates for new customers can vary by location.
- [x] [Deep Energy](https://www.deepenergy.co.nz/pricing/)
- [x] [Stack Energy / C+nergy](https://app.cnergy.co.nz/quote)
- [ ] [PowerHub](https://www.powerhubgroup.com/powerhub-plans) (partial)
- [ ] [Power Edge](https://poweredge.nz/)
- [ ] [Aotea Energy](https://www.aoteaenergy.com/power-plan) (partial)
- [x] [Local Energy](https://switch.local.energy/en_NZ)
- [x] [Ecosmart](https://www.ecosmart.co.nz/legal/rates/2026-09-01/) (historical wholesale import replay)
- [x] [Telnet Energy](https://energy.telnetnz.co.nz/). Telnet publishes Auckland/Vector example rates. Exact ICP prices vary by address.
- [ ] [Lodestone Energy](https://lodestoneenergy.co.nz/). Allocation and settlement terms are public. Tariff amounts are unpublished.
- [ ] Paua to the People. The wholesale billing model, daily fees and usage fees are published. The spot and delivery total is incomplete.
- [ ] Tensor NZ. Service charges are public and include GST. Contact Tensor for a residential import quote.
- [x] [Toast Electric](https://toastelectric.nz/). Full GST-inclusive rates are available for four network areas outside Auckland. No Auckland/Vector tariff is listed.
- [ ] Orange Services. There is a public residential offer. Tariff amounts remain unverified and the official site's TLS certificate is invalid.

## Run

Install Poppler's `pdftotext` for PDF imports and `notmuch` for mailbox workflows. The Go CLI handles bill imports (`bills`), tariff attachment archiving (`incoming`), and tariff request submission (`tariff-requests`). The opt-in mail commands are `onboarding-mail --poll` and `credit-consent --automatic`.

Configure `data/household.json` from [household.example.json](examples/household.example.json), then:

```sh
go build -o bin/powerslop .
./bin/powerslop import-meter readings.csv
./bin/powerslop report
```

## Licence

Powerslop source code is licensed under the [MIT License](LICENSE). Third-party retailer documents and datasets retain their respective rights; this licence does not grant rights to redistribute them.
