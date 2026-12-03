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
	if status["ecosmart"] != "Quote required" || !strings.Contains(w.String(), "Partial components only") || !strings.Contains(w.String(), "Published components are shown as known subtotals") {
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
	for _, want := range []string{"$9.00/day", "$270.00 per 30 days", "not a customer quote or applicable ICP tariff", "carry-over rates remain unavailable"} {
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
