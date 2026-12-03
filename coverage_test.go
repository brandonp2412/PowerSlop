package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCoverageAliasAndDirectRates(t *testing.T) {
	root := t.TempDir()
	if e := os.Mkdir(filepath.Join(root, "data"), 0700); e != nil {
		t.Fatal(e)
	}
	for n, s := range map[string]string{
		"retailer-coverage.json": `{"Region":"Auckland","Period":"2026-10-31","Source":"https://www.emi.ea.govt.nz/test","Total":100,"Traders":[{"Name":"Genesis Energy","Connections":80},{"Name":"Glo-Bug","Connections":10},{"Name":"Other","Connections":10}]}`,
		"direct-market.json":     `{"VerifiedOn":"2026-12-01","Region":"Auckland","Rates":[{"Retailer":"Glo-Bug","Name":"Standard","Source":"https://example.org","Daily":3,"Flat":0.25,"GSTInclusive":true}]}`,
	} {
		if e := os.WriteFile(filepath.Join(root, "data", n), []byte(s), 0600); e != nil {
			t.Fatal(e)
		}
	}
	asOf, _ := day("2026-12-01")
	m := MarketComparison{CurrentRetailer: "Genesis", CurrentPlan: "Existing", ForecastKWh: 10000, Plans: []MarketPlan{{Retailer: "Genesis", Name: "Existing", Annual: 4000}}}
	var out bytes.Buffer
	if e := writeCoverage(&out, root, m, BillBaseline{Days: 30, KWh: 1000}, asOf); e != nil {
		t.Fatal(e)
	}
	for _, s := range []string{"0 of 3 active residential traders", "| Regional or partial pricing | 1 |", "| Unresolved | 2 |", "$340.00", "Not yet priced"} {
		if !strings.Contains(out.String(), s) {
			t.Fatal("missing " + s + " in " + out.String())
		}
	}
}

func TestMultipleDirectPlansRemainDirect(t *testing.T) {
	root := t.TempDir()
	if e := os.Mkdir(filepath.Join(root, "data"), 0700); e != nil {
		t.Fatal(e)
	}
	for n, s := range map[string]string{
		"retailer-coverage.json": `{"Region":"Auckland","Period":"2026-10-31","Source":"https://www.emi.ea.govt.nz/test","Total":1,"Traders":[{"Name":"Deep Energy","Connections":1}]}`,
		"direct-market.json":     `{"VerifiedOn":"2026-12-01","Region":"Auckland","Rates":[{"Retailer":"Deep Energy","Name":"One","Source":"https://example.org","Daily":3,"Flat":0.25,"GSTInclusive":true},{"Retailer":"Deep Energy","Name":"Two","Source":"https://example.org","Daily":2,"Flat":0.4,"GSTInclusive":true}],"Catalogues":[{"Retailer":"Deep Energy","Source":"https://example.org","Status":"ICP not confirmed"}]}`,
	} {
		if e := os.WriteFile(filepath.Join(root, "data", n), []byte(s), 0600); e != nil {
			t.Fatal(e)
		}
	}
	asOf, _ := day("2026-12-01")
	var out bytes.Buffer
	if e := writeCoverage(&out, root, MarketComparison{ForecastKWh: 10000}, BillBaseline{}, asOf); e != nil {
		t.Fatal(e)
	}
	if strings.Contains(out.String(), "$3595.00") || strings.Contains(out.String(), "Billy + direct") || !strings.Contains(out.String(), "Regional or partial pricing — ICP not confirmed") {
		t.Fatal(out.String())
	}
}

func TestConditionalCoverageNotRanked(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "data"), 0700); err != nil {
		t.Fatal(err)
	}
	for name, body := range map[string]string{
		"retailer-coverage.json": `{"Region":"Auckland","Period":"2026-10-31","Source":"https://www.emi.ea.govt.nz/test","Total":2,"Traders":[{"Name":"Hanergy","Connections":1},{"Name":"Other","Connections":1}]}`,
		"direct-market.json":     `{"VerifiedOn":"2026-12-01","Region":"Auckland","Catalogues":[{"Retailer":"Hanergy","Source":"https://example.org","Status":"Bundle required","ConditionalRates":[{"Name":"Standard plus fibre","Daily":3,"Peak":0.3,"OffPeak":0.2,"PeakSchedule":"Weekdays","BroadbandFirstYear":630,"AnnualFee":24,"Note":"Conditional offer"}]}]}`,
	} {
		if err := os.WriteFile(filepath.Join(root, "data", name), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	asOf, _ := day("2026-12-01")
	var w bytes.Buffer
	if err := writeCoverage(&w, root, MarketComparison{ForecastKWh: 10000}, BillBaseline{}, asOf); err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{"0 of 2 active residential traders", "| Regional or partial pricing | 1 |", "$24.00", "$630.00", "missing wholesale components are modeled separately"} {
		if !strings.Contains(w.String(), expected) {
			t.Fatal("missing "+expected, w.String())
		}
	}
}
