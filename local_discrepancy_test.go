package main

import (
	"bytes"
	"strings"
	"testing"
)

func TestLocalRateDiscrepancy(t *testing.T) {
	d, f := 3.1165, .2415
	direct := DirectMarket{Rates: []DirectRate{{Retailer: "Local Energy", Name: "Advertised Auckland rate", Source: "https://switch.local.energy/en_NZ", Daily: 2.70, Flat: .23, GSTInclusive: true}}}
	m := MarketComparison{Plans: []MarketPlan{{Retailer: "Local Energy", Name: "Local Residential Standard", Daily: &d, Flat: &f}}}
	var out bytes.Buffer
	writeLocalRateDiscrepancy(&out, direct, m, BillBaseline{Days: 30, KWh: 1000})
	for _, s := range []string{"+0.4165 NZD", "+1.15¢/kWh", "$311.00", "$335.00", "Pricing uses Local Energy's advertised Auckland rate."} {
		if !strings.Contains(out.String(), s) {
			t.Fatal("missing " + s + " in " + out.String())
		}
	}
	out.Reset()
	direct.Rates = append(direct.Rates, direct.Rates[0])
	writeLocalRateDiscrepancy(&out, direct, m, BillBaseline{})
	if out.Len() != 0 {
		t.Fatal("ambiguous rate compared")
	}
}
