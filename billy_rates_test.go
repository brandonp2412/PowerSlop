package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestBillyRatesFillOnlyUncoveredRetailers(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "data"), 0700); err != nil {
		t.Fatal(err)
	}
	asOf := time.Date(2026, 12, 10, 0, 0, 0, 0, time.UTC)
	file := `{"VerifiedOn":"2026-12-09","ICP":"0000000000XX000","ForecastKWh":10000,"Source":"https://billy.govt.nz/","Plans":[
 {"Retailer":"Mercury NZ","Name":"Flat","IntroCredit":150,"Charges":[
   {"Label":"Daily","Quantity":365,"Unit":"days","Rate":3,"Cost":1095},
   {"Label":"Anytime","Quantity":10000,"Unit":"kWh","Rate":0.25,"Cost":2500}]},
 {"Retailer":"Genesis","Name":"TOU","Charges":[
   {"Label":"Daily","Quantity":365,"Unit":"days","Rate":2,"Cost":730},
   {"Label":"Day","Quantity":6000,"Unit":"kWh","Rate":0.3,"Cost":1800},
   {"Label":"Night","Quantity":4000,"Unit":"kWh","Rate":0.2,"Cost":800}]},
 {"Retailer":"Contact Energy","Name":"Levy","Charges":[
   {"Label":"Daily","Quantity":365,"Unit":"days","Rate":3,"Cost":1095},
   {"Label":"All day","Quantity":10000,"Unit":"kWh","Rate":0.25,"Cost":2500},
   {"Label":"Levy","Quantity":10000,"Unit":"kWh","Rate":0.002,"Cost":20}]},
 {"Retailer":"Octopus Energy","Name":"Covered","Charges":[
   {"Label":"Daily","Quantity":365,"Unit":"days","Rate":3,"Cost":1095},
   {"Label":"Anytime","Quantity":10000,"Unit":"kWh","Rate":0.25,"Cost":2500}]}]}`
	if err := os.WriteFile(filepath.Join(root, "data", "billy-rates.json"), []byte(file), 0600); err != nil {
		t.Fatal(err)
	}
	m := observedMonth{Start: time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC), End: time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC), Readings: []Interval{{KWh: 1000}}}
	got, err := billyMonthlyCosts(root, "0000000000XX000", []observedMonth{m}, map[string]bool{"octopus energy": true}, asOf)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 3 {
		t.Fatalf("want the three uncovered plans, got %d", len(got))
	}
	for _, c := range got {
		if c.Retailer == "Octopus Energy" {
			t.Fatal("a covered retailer must keep its exact quote")
		}
		if c.Retailer == "Mercury NZ" && (!c.Unconditional || c.FirstYearCredit != 150 || c.Monthly < 339 || c.Monthly > 341) {
			t.Fatalf("flat plan should be unconditional with its credit: %+v", c)
		}
		if c.Retailer == "Contact Energy" && (!c.Unconditional || c.Monthly < 341.9 || c.Monthly > 342.1) {
			t.Fatalf("a per-kWh add-on must be added once, not split the usage: %+v", c)
		}
		if c.Retailer == "Genesis" && c.Unconditional {
			t.Fatal("blended time-of-use plan must stay conditional")
		}
	}
	stale, _ := billyMonthlyCosts(root, "0000000000XX000", []observedMonth{m}, nil, asOf.AddDate(0, 0, 30))
	if len(stale) != 0 {
		t.Fatal("an old snapshot must not be used")
	}
	other, _ := billyMonthlyCosts(root, "0000000001YY111", []observedMonth{m}, nil, asOf)
	if len(other) != 0 {
		t.Fatal("another ICP's rates must not be used")
	}
}
