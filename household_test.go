package main

import (
	"bytes"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestHouseholdConfig(t *testing.T) {
	t.Setenv("POWERSLOP_ICP", "")
	t.Setenv("POWERSLOP_NETWORK", "")
	root := t.TempDir()
	if _, e := loadHousehold(root); e == nil {
		t.Fatal("accepted missing config")
	}
	if e := os.Mkdir(filepath.Join(root, "data"), 0700); e != nil {
		t.Fatal(e)
	}
	if e := os.WriteFile(filepath.Join(root, "data", "household.json"), []byte(`{"ICP":"test","Network":"Orion"}`), 0600); e != nil {
		t.Fatal(e)
	}
	c, e := loadHousehold(root)
	if e != nil || c.Network != "Orion" {
		t.Fatal(c, e)
	}
	a, _ := day("2026-12-01")
	v := .2
	p := Plan{ID: "p", Retailer: "r", Name: "n", Network: "Orion", ICP: "test", Source: "fixture", VerifiedOn: "2026-12-01", ValidFrom: "2026-01-01", Flat: &v, EligibilityConfirmed: true, GSTInclusive: true}
	if e := validatePlan(p, a, c.ICP, c.Network); e != nil {
		t.Fatal(e)
	}
	if e := validatePlan(p, a, c.ICP, "Vector"); e == nil {
		t.Fatal("accepted wrong network")
	}
}

func TestPrivateMeterEvidenceInReport(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("POWERSLOP_PRIVATE_DATA_DIR", dir)
	if err := writeMeterCoverage(&bytes.Buffer{}); err != nil {
		t.Fatal(err)
	}
	body := `{"startOnInclusive":"2026-01-01","endOnInclusive":"2026-12-31","expectedLocalDates":365,"coveredLocalDates":300,"intervals":14400,"internalGaps":0,"complete":false,"observedKWh":6000,"invoiceReconciliation":{"segments":12,"coveredSegments":10,"matchedSegments":10,"mismatchedSegments":0,"coveredDays":200,"coveredBilledKWh":4000,"intervalKWh":4000,"deltaKWh":0,"consumptionGrossNZD":1200,"currency":"NZD"},"packs":{"purchases":10,"redemptions":8,"faceValueNZD":1000,"paidNZD":950,"discountsNZD":50},"stayingPower":{"purchased":2,"redeemed":2,"faceValueNZD":200,"paidNZD":160,"realizedDiscountNZD":40}}`
	if err := os.WriteFile(filepath.Join(dir, "powershop-meter-manifest.json"), []byte(body), 0600); err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := writeMeterCoverage(&out); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"300/365 Auckland local dates", "Annual baseline withheld", "10/12 consumption segments fully covered", "4000.00 kWh from actual intervals", "$50.00 observed discounts", "$40.00 realised discount", "discount applies only to consumption covered by the packs"} {
		if !strings.Contains(out.String(), want) {
			t.Fatalf("report missing %q: %s", want, out.String())
		}
	}
}

func TestInvoiceBaseline(t *testing.T) {
	a, _ := day("2026-01-01")
	z, _ := day("2027-01-01")
	bills := []Bill{{Start: "2026-01-01", End: "2026-01-31", KWh: 100, Paid: 20, Gross: 25}, {Start: "2026-09-01", End: "2026-09-30", KWh: 200, Paid: 30, Gross: 35}}
	b, e := billBaseline(bills, a, z)
	if e != nil || b.Days != 61 || b.KWh != 300 || math.Abs(b.Paid-50) > 1e-8 {
		t.Fatal(b, e)
	}
	bills[1].Start = "2026-01-30"
	if _, e := billBaseline(bills, a, z); e == nil {
		t.Fatal("accepted overlapping invoice periods")
	}
}
