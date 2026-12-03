package main

import (
	"fmt"
	"io"
)

func writeLocalRateDiscrepancy(w io.Writer, direct DirectMarket, m MarketComparison, b BillBaseline) {
	// Compare only uniquely identified standalone rates. Use Billy to check
	// for pricing discrepancies. Its estimates cannot verify acceptance of a property tariff.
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
	fmt.Fprintln(w, "\n## Local Energy price discrepancy\n\nPricing uses Local Energy's advertised Auckland rate. The comparison uses Billy's modelled price for the property only to check for discrepancies.\n\n| Source | Daily charge | Usage rate |\n|---|---:|---:|")
	fmt.Fprintf(w, "| [Official Auckland advertisement](%s) | $%.4f | %.2f¢/kWh |\n| Billy modelled property tariff | $%.4f | %.2f¢/kWh |\n| Difference (Billy minus advertisement) | %+.4f NZD | %+.2f¢/kWh |\n", r.Source, r.Daily, r.Flat*100, *p.Daily, *p.Flat*100, *p.Daily-r.Daily, (*p.Flat-r.Flat)*100)
	if b.Days > 0 && validMarketAmount(b.KWh) {
		published := flatInvoiceCost(b, r.Daily, r.Flat)
		modeled := flatInvoiceCost(b, *p.Daily, *p.Flat)
		fmt.Fprintf(w, "\nApplied to the same %d invoiced days and %.2f kWh: advertised $%.2f, modelled $%.2f, difference %+.2f NZD.\n", b.Days, b.KWh, published, modeled, modeled-published)
	}
	fmt.Fprintln(w, "\nNo separate retailer confirmation is required to compare the official advertised rate.")
}
