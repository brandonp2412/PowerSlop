package main

import (
	"fmt"
	"io"
)

func writeLocalRateDiscrepancy(w io.Writer, direct DirectMarket, m MarketComparison, b BillBaseline) {
	// Only compare uniquely identified standalone rates. Billy is diagnostic,
	// not evidence of an accepted property tariff.
	var public []DirectRate
	var model []MarketPlan
	for _, r := range direct.Rates {
		if canonicalRetailer(r.Retailer) == "local energy" && r.Name == "Advertised Auckland rate" && r.GSTInclusive && validMarketAmount(r.Daily) && validMarketAmount(r.Flat) && r.Source == "https://switch.local.energy/en_NZ" {
			public = append(public, r)
		}
	}
	for _, p := range m.Plans {
		if canonicalRetailer(p.Retailer) == "local energy" && p.Name == "Local Residential Standard" && !p.Excluded && p.Daily != nil && p.Flat != nil && validMarketAmount(*p.Daily) && validMarketAmount(*p.Flat) {
			model = append(model, p)
		}
	}
	if len(public) != 1 || len(model) != 1 {
		return
	}
	r, p := public[0], model[0]
	fmt.Fprintln(w, "\n## Local Energy price discrepancy — cross-validation only\n\nThe retailer's advertised Auckland price and Billy's modeled property price are different sources. The official advertisement takes precedence for pricing; Billy is diagnostic only.\n\n| Source | Daily charge | Usage rate |\n|---|---:|---:|")
	fmt.Fprintf(w, "| [Official Auckland advertisement](%s) | $%.4f | %.2f¢/kWh |\n| Billy modeled property tariff | $%.4f | %.2f¢/kWh |\n| Difference (Billy minus advertisement) | %+.4f NZD | %+.2f¢/kWh |\n", r.Source, r.Daily, r.Flat*100, *p.Daily, *p.Flat*100, *p.Daily-r.Daily, (*p.Flat-r.Flat)*100)
	if b.Days > 0 && validMarketAmount(b.KWh) {
		published := flatInvoiceCost(b, r.Daily, r.Flat)
		modeled := flatInvoiceCost(b, *p.Daily, *p.Flat)
		fmt.Fprintf(w, "\nApplied to the same %d invoiced days and %.2f kWh: advertised $%.2f, modeled $%.2f, discrepancy %+.2f NZD. The official advertised rate is used for comparison.\n", b.Days, b.KWh, published, modeled, modeled-published)
	}
	fmt.Fprintln(w, "\nNo separate retailer confirmation is required to compare the official advertised rate.")
}
