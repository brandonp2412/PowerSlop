# Powerslop

Find the cheapest electricity plan for your ICP using independently retrieved retailer tariffs and actual household consumption.

## Auckland retailer pricing

**20/31** with working public tariff extraction. Partial public price components are documented where full tariff costs are unavailable. Checkmarks describe extracted tariff coverage, not eligibility at your ICP.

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
- [x] [Glo-Bug](https://www.globug.co.nz/pricing-plans/) — new connections paused
- [x] [Ecotricity](https://ecotricity.co.nz/)
- [x] [Wise Prepay Energy](https://www.wiseprepay.co.nz/plans)
- [x] [For Our Good / Nau Mai Rā](https://check.naumaira.nz/)
- [x] [Octopus Energy](https://octopusenergy.nz/)
- [x] [Hanergy](https://hanergy.nz/join/)
- [ ] [Simply Energy](https://simplyenergy.co.nz/) — public spot fee/formula only; residential delivery rates unavailable
- [ ] [Plus Energy / Community Power](https://communitypower.co.nz/) — public one-off service fees; no tariff rate card
- [x] [Gallagher & Co Consultants / Adonis Energy](https://adonisenergy.net/electricity) — published Auckland usage/daily rates and service-fee schedule; location-specific new-customer variation stated
- [x] [Deep Energy](https://www.deepenergy.co.nz/pricing/)
- [x] [Stack Energy / C+nergy](https://app.cnergy.co.nz/quote)
- [ ] [PowerHub](https://www.powerhubgroup.com/powerhub-plans) — partial
- [ ] [Power Edge](https://poweredge.nz/)
- [ ] [Aotea Energy](https://www.aoteaenergy.com/power-plan) — partial
- [x] [Local Energy](https://switch.local.energy/en_NZ)
- [x] [Ecosmart](https://www.ecosmart.co.nz/legal/rates/2026-09-01/) — historical wholesale import replay
- [x] [Telnet Energy](https://energy.telnetnz.co.nz/) — published Auckland/Vector example rates; exact ICP prices vary by address
- [ ] [Lodestone Energy](https://lodestoneenergy.co.nz/) — allocation/settlement terms are public; numeric tariff amounts are not
- [ ] Paua to the People — wholesale billing model and daily/usage fees published; spot and delivery total incomplete
- [ ] Tensor NZ — public GST-inclusive service charges; residential import quote is contact-only
- [x] [Toast Electric](https://toastelectric.nz/) — full GST-inclusive rates for four non-Auckland network areas; Auckland/Vector tariff not listed
- [ ] Orange Services — public residential offer, but no numeric tariff verified; official site TLS certificate is invalid

## Run

Configure `data/household.json` from [household.example.json](household.example.json), then:

```sh
go build -o bin/powerslop .
./bin/powerslop import-meter readings.csv
./bin/powerslop report
```

See [operations](OPERATIONS.md) for retailer refreshes, invoices, EIEP imports, notifications and Powershop purchases; [calculation policy](CALCULATION-RELIABILITY.md) for comparison methodology.

## License

Powerslop source code is licensed under the [MIT License](LICENSE). Third-party retailer documents and datasets retain their respective rights; this license does not grant rights to redistribute them.
