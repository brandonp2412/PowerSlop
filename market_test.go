package main

import (
	"math"
	"testing"
)

func TestMarketComparison(t *testing.T) {
	a, _ := day("2026-12-01")
	c := Household{ICP: "fixture", CurrentRetailer: "Existing"}
	b := []Bill{{Start: "2026-11-01", End: "2026-11-30", KWh: 600, Paid: 200}}
	d, f := 3.0, .25
	m := MarketComparison{Source: "https://example.org", VerifiedOn: "2026-12-01", ICP: c.ICP, CurrentRetailer: c.CurrentRetailer, CurrentPlan: "Existing plan", BillStart: b[0].Start, BillEnd: b[0].End, BillKWh: 600, BillPaid: 200, ForecastKWh: 7000, Plans: []MarketPlan{{Retailer: "Existing", Name: "Existing plan", Annual: 2400}, {Retailer: "Alternative", Name: "Flat", Annual: 2300, Daily: &d, Flat: &f, IntroCredit: 100}}}
	if e := validateMarket(m, c, b, a); e != nil {
		t.Fatal(e)
	}
	if v := flatInvoiceCost(BillBaseline{Days: 30, KWh: 600}, d, f); math.Abs(v-240) > 1e-9 {
		t.Fatal(v)
	}
	m.Plans[0].IntroCredit = 100
	if e := validateMarket(m, c, b, a); e == nil {
		t.Fatal("accepted existing-customer introductory credit")
	}
	m.Plans[0].IntroCredit = 0
	m.BillPaid = 201
	if e := validateMarket(m, c, b, a); e == nil {
		t.Fatal("accepted mismatched bill")
	}
	m.BillPaid = 200
	m.VerifiedOn = "2026-10-01"
	if e := validateMarket(m, c, b, a); e == nil {
		t.Fatal("accepted stale quote")
	}
}
