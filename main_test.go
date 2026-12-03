package main

import (
	"testing"
	"time"
)

func TestReplayDST(t *testing.T) {
	start, _ := day("2026-09-27")
	end := start.AddDate(0, 0, 1)
	n := int(end.Sub(start) / (30 * time.Minute))
	if n != 46 {
		t.Fatal(n)
	}
	r := []Interval{}
	for i := 0; i < n; i++ {
		r = append(r, Interval{start.Add(time.Duration(i) * 30 * time.Minute), 1})
	}
	flat := .20
	p := Plan{Flat: &flat, Daily: 2}
	q, e := replay(p, r, start, end)
	if e == nil {
		t.Fatal(q, e)
	}
	if _, e = replay(p, r[:45], start, end); e == nil {
		t.Fatal("accepted incomplete data")
	}
}

func TestBands(t *testing.T) {
	a, _ := day("2026-12-01")
	p := Plan{Bands: []Band{{Start: 0, End: 420, Rate: 0}, {Start: 420, End: 1440, Rate: .3}}}
	if x, e := price(p, a.Add(6*time.Hour)); e != nil || x != 0 {
		t.Fatal(x, e)
	}
	if x, e := price(p, a.Add(7*time.Hour)); e != nil || x != .3 {
		t.Fatal(x, e)
	}
	p.Bands = append(p.Bands, Band{Start: 0, End: 1440, Rate: .2})
	if _, e := price(p, a); e == nil {
		t.Fatal("overlapping bands accepted")
	}
}

func TestStale(t *testing.T) {
	a, _ := day("2026-12-01")
	v := .2
	p := Plan{ID: "1", Retailer: "test", Name: "test", Network: "Vector", ICP: "x", Source: "test", VerifiedOn: "2026-10-01", ValidFrom: "2026-01-01", Flat: &v, EligibilityConfirmed: true, GSTInclusive: true}
	if validatePlan(p, a, "x", "Vector") == nil {
		t.Fatal("accepted stale tariff")
	}
}

func TestEIEPMeterNZST(t *testing.T) {
	data := []byte("HDR,ICPCONS,1.4,GENE,GENE,CUST,06/08/2026,uid,1,01/08/2026,06/08/2026\nDET,,0000000000ZZ998,000,NZST,SERIAL1,X,UN,24,01/08/2026 00:00:01,01/08/2026 00:30:00,RD,1.23,\n")
	rows, e := eiepMeterRows(data, "0000000000ZZ998")
	if e != nil || len(rows) != 1 || rows[0].At.UTC().Format(time.RFC3339) != "2026-07-31T12:00:00Z" || rows[0].KWh != 1.23 {
		t.Fatal(rows, e)
	}
}
