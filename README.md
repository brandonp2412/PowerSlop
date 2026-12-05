# PowerSlop

Compare electricity plans using retailer tariffs and your consumption.

[Compare plans](https://brandonp2412.github.io/PowerSlop/) · [Download tariff data](https://github.com/brandonp2412/PowerSlop/releases/tag/public-tariffs)

## Connect Powershop

Download and unzip the extension. Turn on Developer mode in Chromium's extensions page and load the folder. Open PowerSlop from the toolbar and sign in to Powershop. Select your connection to import usage or save a CSV.

To build the extension: `cd site && npm ci && npm run build`. Load `extension/dist`.

## Project layout

- The root contains the Go CLI and scripts such as `report.sh`.
- `providers/` contains retailer integrations, shared JavaScript modules, and their tests and fixtures.
- `scripts/` contains retailer refreshes, browser discovery utilities, and the JavaScript spacing checker.
- `examples/` contains configuration templates and example systemd units.

## Formatting and tests

With Go and Node.js 24 installed:

```sh
go build -o bin/powerslop .
npm ci
npm run check
cd site && npm ci && npm test && npm run build
```

Run `npm run format` to format Go and JavaScript.

## Tariff coverage

[Live retailer catalogue](https://brandonp2412.github.io/PowerSlop/?page=catalogue) · [Electricity Authority trader register](https://www.emi.ea.govt.nz/Retail/Reports/HR5D1V?MarketSegment=Res&ParentCompany=N&RegionType=REG_COUNCIL&Show=ICPs)

## Run

Install Poppler's `pdftotext` for PDF imports and `notmuch` for mailbox workflows. The Go CLI handles bill imports (`bills`), archiving tariff attachments (`incoming`), and sending tariff requests (`tariff-requests`). The opt-in mail commands are `onboarding-mail --poll` and `credit-consent --automatic`.

Configure `data/household.json` from [household.example.json](examples/household.example.json), then:

```sh
go build -o bin/powerslop .
./bin/powerslop import-meter readings.csv
./bin/powerslop report
```

## Licence

[MIT](LICENSE). Third-party data retains its original licence.
