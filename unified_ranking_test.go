package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestPowershopMonthlyCostsSameWindow(t *testing.T) {
	a, _ := day("2026-01-01")
	z := a.AddDate(0, 1, 0)
	var readings []Interval
	for at := a; at.Before(z); at = at.Add(30 * time.Minute) {
		readings = append(readings, Interval{at, 1})
	}
	rates := func(v float64) map[string][]float64 {
		p := make([]float64, 12)
		for i := range p {
			p[i] = v
		}
		return map[string][]float64{"Peak": p, "Off Peak": p}
	}
	c := &powershopRatecard{Source: "https://www.powershop.co.nz/rates", Plans: map[string]powershopCardPlan{
		"Standard User, Standard Power Rates": {Daily: 2, Rates: rates(.2)},
		"Standard User, Special Rates":        {Daily: 2, Rates: rates(.1)},
	}}
	m := observedMonth{a, z, readings}
	costs, e := powershopMonthlyCosts(c, []observedMonth{m})
	if e != nil || len(costs) != 2 || absDiff(costs[0].Monthly, 359.6) > .001 || absDiff(costs[1].Monthly, 210.8) > .001 {
		t.Fatalf("costs=%+v err=%v", costs, e)
	}
	var out bytes.Buffer
	writePublishedRanking(&out, DirectMarket{}, []observedMonth{m}, 1488, costs...)
	if !strings.Contains(out.String(), "Standard Power (current tariff, no packs) ($359.60/month)") {
		t.Fatal(out.String())
	}
}

func TestImportedMonthlyCostsAndMeterOnlyReport(t *testing.T) {
	root := t.TempDir()
	if e := os.Mkdir(filepath.Join(root, "data"), 0700); e != nil {
		t.Fatal(e)
	}
	a, z := comparisonWindow(time.Now())
	mStart := time.Date(a.Year(), a.Month()+1, 1, 0, 0, 0, 0, nz)
	mEnd := mStart.AddDate(0, 1, 0)
	today, _ := day(time.Now().In(nz).Format("2006-01-02"))
	var readings []Interval
	for at := mStart; at.Before(mEnd); at = at.Add(30 * time.Minute) {
		readings = append(readings, Interval{at, 1})
	}
	h := Household{ICP: "test", Network: "Vector"}
	rate := .2
	plan := Plan{ID: "test", Retailer: "Imported", Name: "Standard", Network: h.Network, ICP: h.ICP, Source: "https://example.org/rates", VerifiedOn: today.Format("2006-01-02"), ValidFrom: today.Format("2006-01-02"), Daily: 2, Flat: &rate, GSTInclusive: true, AnnualCredit: 12}
	save := func(name string, v any) {
		raw, e := json.Marshal(v)
		if e != nil {
			t.Fatal(e)
		}
		if e = os.WriteFile(filepath.Join(root, "data", name), raw, 0600); e != nil {
			t.Fatal(e)
		}
	}
	save("household.json", h)
	save("plans.json", []Plan{plan})
	save("generated-plans.json", []Plan{plan})
	direct := DirectMarket{VerifiedOn: today.Format("2006-01-02"), Region: "Auckland", ICPHash: fmt.Sprintf("%x", sha256.Sum256([]byte(h.ICP))), Rates: []DirectRate{{Retailer: "Public", Name: "Standard", Source: "https://example.org", Daily: 2, Flat: .2, GSTInclusive: true, PublishedComplete: true}}}
	save("direct-market.json", direct)
	costs, e := importedMonthlyCosts(root, h.ICP, h.Network, today, []observedMonth{{mStart, mEnd, readings}})
	if e != nil || len(costs) != 1 || absDiff(costs[0].Monthly, float64(len(readings))*.2+float64((observedMonth{mStart, mEnd, readings}).days())*2-1) > .001 {
		t.Fatalf("costs=%+v err=%v", costs, e)
	}
	if mEnd.After(z) {
		t.Fatal("invalid test window")
	}
	db, e := dbOpen(root)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	if e = insertReadings(db, h.ICP, readings); e != nil {
		t.Fatal(e)
	}
	var out bytes.Buffer
	if e = report(db, root, h, &out); e != nil {
		t.Fatal(e)
	}
	if !strings.Contains(out.String(), "Lowest comparable recurring published tariff: [Imported]") || !strings.Contains(out.String(), "There are no matching bills to use as a savings baseline.") {
		t.Fatal(out.String())
	}
}

func TestHanergyCoverageUsesSameRegisterQualification(t *testing.T) {
	controlled := .1
	d := DirectMarket{Catalogues: []DirectCatalogue{
		{Retailer: "For Our Good", ConditionalRates: []ConditionalRate{{ExactICP: true, ControlledRegisterAbsent: true}}},
		{Retailer: "Hanergy", ConditionalRates: []ConditionalRate{{Name: "Freedom standard", ExactICP: true, ControlledRate: &controlled, PeakSchedule: "Anytime; separate controlled register", Peak: .2, OffPeak: .2}}},
	}}
	got := normalizePublishedMarket(d)
	if !got.Catalogues[1].ConditionalRates[0].PublishedComplete || d.Catalogues[1].ConditionalRates[0].PublishedComplete {
		t.Fatal("incorrect normalization")
	}
	d.Catalogues[0].ConditionalRates[0].ControlledRegisterAbsent = false
	if normalizePublishedMarket(d).Catalogues[1].ConditionalRates[0].PublishedComplete {
		t.Fatal("accepted unqualified controlled rates")
	}
}
