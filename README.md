# PowerSlop

Compare New Zealand electricity plans using your usage and retailer tariffs.

[Compare plans](https://brandonp2412.github.io/PowerSlop/) · [Tariff data](https://github.com/brandonp2412/PowerSlop/releases/tag/public-tariffs)

## What the public estimates cover

The site uses retailers' own tariff files where they work, and their websites or sample quotes where they don't. Wholesale-price retailers are estimated from last year's market prices and listed after fixed prices.

Retailers are asked for tariff files under clause 11.32G of the Electricity Industry Participation Code. These ones have not met it, so treat their prices with extra care (as of 9 December 2026, reported to the Electricity Authority, which has not ruled):

- Genesis Energy and Ecotricity did not supply tariff data by the deadline.
- Mercury supplied a file that gives two prices for the same dates.

Public estimates are not quotes for your address. A self-hosted copy set up with your own ICP can collect address-specific quotes from the retailers whose quote tools it supports. A retailer's tool can be down or not recognise an address. Self-hosting also needs `pdftotext` (Poppler).

Go CLI: `go build -o bin/powerslop .`

Website: `cd site && npm ci && npm run build`

[MIT](LICENSE)
