# WattSnipe

Compare New Zealand electricity plans using your usage and retailer tariffs.

[Compare plans](https://brandonp2412.github.io/WattSnipe/) · [Tariff data](https://github.com/brandonp2412/WattSnipe/releases/tag/public-tariffs)

## Where prices come from

Retailers' own tariff files first, then their websites, then prices shown for one sample address. Wholesale-price retailers are estimated from last year's market prices and listed last.

Retailers are asked for tariff files under clause 11.32G of the Electricity Industry Participation Code. Reported to the Electricity Authority on 9 December 2026:

- Genesis Energy and Ecotricity didn't supply one by the deadline.
- Mercury's file gives two prices for the same dates.

## Self-hosting

Set it up with your ICP to collect quotes for your address from the retailers whose quote tools it supports. Needs `pdftotext` (Poppler).

Go CLI: `go build -o bin/wattsnipe .`

Website: `cd site && npm ci && npm run build`

[MIT](LICENSE)
