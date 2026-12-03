package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRemainingCoverageEvidence(t *testing.T) {
	root := t.TempDir()
	os.Mkdir(filepath.Join(root, "data"), 0700)
	f := filepath.Join(root, "data", "remaining-nine-market.json")
	content := `{"VerifiedOn":"2026-12-01","Region":"Auckland","Catalogues":[{"Retailer":"Ecosmart","Source":"https://example.org","Status":"Quote required","Note":"Partial components only"}]}`
	if e := os.WriteFile(f, []byte(content), 0600); e != nil {
		t.Fatal(e)
	}
	var w bytes.Buffer
	status := map[string]string{}
	d, _ := day("2026-12-01")
	if e := remainingCoverage(&w, root, d, status, "test-icp"); e != nil {
		t.Fatal(e)
	}
	if status["ecosmart"] != "Quote required" || !strings.Contains(w.String(), "Partial components only") || !strings.Contains(w.String(), "Subtotals use published charges.") {
		t.Fatal(w.String(), status)
	}
	stale, _ := day("2027-02-01")
	status = map[string]string{}
	if e := remainingCoverage(&w, root, stale, status, "test-icp"); e != nil || len(status) != 0 {
		t.Fatal(e, status)
	}
	if e := os.WriteFile(f, []byte(strings.ReplaceAll(content, "Partial components only", "bad|cell")), 0600); e != nil {
		t.Fatal(e)
	}
	if e := remainingCoverage(&w, root, d, status, "test-icp"); e == nil {
		t.Fatal("accepted malformed evidence")
	}
}

func TestPauaWellingtonFormulaRemainsRegionalEvidence(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "data"), 0700); err != nil {
		t.Fatal(err)
	}
	content := `{"VerifiedOn":"2026-12-03","Region":"Auckland","ICP":"test-icp","Catalogues":[{"Retailer":"Paua to the People","Source":"https://pauatothepeople.co.nz/electricity/","Status":"Wholesale components published; full cost unverified","Note":"Third-party Wellington-only formula: spot + 2.86–15.00c/kWh + $9.90–$51.75/month; no GST basis or Auckland offer.","PublicRegionalPricing":{"Plan":"Paua to the People - Cheap As Tariff","WholesaleBasis":"New Zealand Half Hourly Wholesale Price","Region":"Wellington","RegionRestricted":true,"VariableAdderMinNZDcPerKWh":2.86,"VariableAdderMaxNZDcPerKWh":15,"MonthlyAdderMinNZD":9.9,"MonthlyAdderMaxNZD":51.75,"Source":"https://priicer.com/plans/99779892-cc2a-4e36-9e1f-3e0a8fbddd0d","Classification":"Third-party regional formula; not an official rate card or Auckland offer"}}]}`
	if err := os.WriteFile(filepath.Join(root, "data", "remaining-nine-market.json"), []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
	d, _ := day("2026-12-03")
	status := map[string]string{}
	var out bytes.Buffer
	if err := remainingCoverage(&out, root, d, status, "test-icp"); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), "Third-party Wellington-only formula") || status["paua to the people"] == "" {
		t.Fatal(out.String(), status)
	}
	bad := strings.Replace(content, `"Region":"Wellington"`, `"Region":"Auckland"`, 1)
	if err := os.WriteFile(filepath.Join(root, "data", "remaining-nine-market.json"), []byte(bad), 0600); err != nil {
		t.Fatal(err)
	}
	if err := remainingCoverage(&out, root, d, map[string]string{}, "test-icp"); err == nil {
		t.Fatal("accepted an unverified Auckland classification")
	}
}

func TestLodestoneIllustrativeDailyPriceIsShownAsPartialEvidence(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "data"), 0700); err != nil {
		t.Fatal(err)
	}
	content := `{"VerifiedOn":"2026-12-03","Region":"Auckland","ICP":"test-icp","Catalogues":[{"Retailer":"Lodestone Energy","Source":"https://lodestone.co.nz/join-us/","Status":"ICP ineligible — supply unavailable","Note":"The exact configured ICP is outside the current supply area.","Eligibility":"excluded","PublicPricingExample":{"annualAllocationKWh":10000,"dailyAllocationKWh":30,"fixedDailyChargeNZD":9,"source":"https://lodestone.co.nz/your-bill/","classification":"Illustrative example only; not an applicable quoted tariff"}}]}`
	if err := os.WriteFile(filepath.Join(root, "data", "remaining-nine-market.json"), []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
	d, _ := day("2026-12-03")
	var out bytes.Buffer
	status := map[string]string{}
	if err := remainingCoverage(&out, root, d, status, "test-icp"); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"$9.00/day", "$270.00 per 30 days", "neither a customer quote nor an applicable ICP tariff", "carry-over rates remain unavailable"} {
		if !strings.Contains(out.String(), want) {
			t.Fatalf("report missing %q: %s", want, out.String())
		}
	}
	if !strings.Contains(status["lodestone energy"], "ICP ineligible") {
		t.Fatal(status)
	}
	bad := strings.Replace(content, "https://lodestone.co.nz/your-bill/", "https://example.org/", 1)
	if err := os.WriteFile(filepath.Join(root, "data", "remaining-nine-market.json"), []byte(bad), 0600); err != nil {
		t.Fatal(err)
	}
	if err := remainingCoverage(&out, root, d, map[string]string{}, "test-icp"); err == nil {
		t.Fatal("accepted illustrative price from an unexpected source")
	}
}

func TestRemainingExclusionBoundToICP(t *testing.T) {
	root := t.TempDir()
	os.Mkdir(filepath.Join(root, "data"), 0700)
	f := filepath.Join(root, "data", "remaining-nine-market.json")
	content := `{"VerifiedOn":"2026-12-01","Region":"Auckland","ICP":"test-icp","Catalogues":[{"Retailer":"Toast Electric","Source":"https://signup.toastelectric.nz/","Status":"ICP ineligible — supply unavailable","Note":"Explicit refusal","Eligibility":"excluded"}]}`
	if err := os.WriteFile(f, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
	d, _ := day("2026-12-01")
	var w bytes.Buffer
	status := map[string]string{}
	if err := remainingCoverage(&w, root, d, status, "other-icp"); err != nil || len(status) != 0 {
		t.Fatal(err, status)
	}
	if err := remainingCoverage(&w, root, d, status, "test-icp"); err != nil || !strings.Contains(status["toast electric"], "ICP ineligible") {
		t.Fatal(err, status)
	}
}
