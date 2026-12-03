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

func TestPowershopRatecardReport(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "data"), 0700); err != nil {
		t.Fatal(err)
	}
	now, _ := time.Parse(time.RFC3339, "2026-12-02T12:00:00+13:00")
	c := powershopRatecard{Source: "https://www.powershop.co.nz/public/Ratecards/test.pdf", VerifiedOn: "2026-12-02", Effective: "2026-04-01", ICPHash: fmt.Sprintf("%x", sha256.Sum256([]byte("test"))), Region: "Auckland North and West", SHA256: strings.Repeat("a", 64), AccountVerifiedAt: "2026-12-02T09:00:00+13:00", GSTInclusive: true, LeviesIncluded: true, SpecialDiscountAssumption: 20}
	plan := powershopCardPlan{Daily: 3, Rates: map[string][]float64{}}
	for _, band := range []string{"Peak", "Off Peak", "Anytime"} {
		plan.Rates[band] = make([]float64, 12)
	}
	c.Plans = map[string]powershopCardPlan{"Standard User, Standard Power Rates": plan, "Standard User, Special Rates": plan}
	c.Audit.InvoiceMatched = 1
	c.Audit.ObservedDays = 2
	c.Audit.ObservedStart = "2026-11-29"
	c.Audit.ObservedEnd = "2026-11-30"
	c.Audit.StandardNZD = 100
	c.Audit.ConditionalSpecialNZD = 80
	save := func() {
		b, _ := json.Marshal(c)
		if err := os.WriteFile(filepath.Join(root, "data", "powershop-ratecard.json"), b, 0600); err != nil {
			t.Fatal(err)
		}
	}
	save()
	var w bytes.Buffer
	if err := writePowershopRatecard(&w, root, "test", now); err != nil {
		t.Fatal(err)
	}
	for _, s := range []string{"authenticated current plan", "$100.00", "$80.00", "Those prices are conditional.", "December"} {
		if !strings.Contains(w.String(), s) {
			t.Fatal("missing ", s)
		}
	}
	if card, err := loadPowershopRatecard(root, "wrong", now); err != nil || card != nil {
		t.Fatal("wrong ICP accepted")
	}
	if card, err := loadPowershopRatecard(root, "test", now.AddDate(0, 0, 4)); err != nil || card != nil {
		t.Fatal("stale card accepted")
	}
	c.Audit.InvoiceDiscrepancies = 1
	save()
	if card, err := loadPowershopRatecard(root, "test", now); err != nil || card != nil {
		t.Fatal("discrepant card accepted")
	}
}
