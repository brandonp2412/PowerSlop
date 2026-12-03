package main

import (
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestStackPublicICPPriceIsInMonthlyComparison(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "public-scraping-a.json"), []byte(`{"Stack Energy":{"status":"scraped","rates":[{"Name":"Residential ICP pricing plan","Daily":2.6,"Volume":0.21,"DailyUnit":"NZD/day","VolumeUnit":"NZD/kWh","TaxBasis":"GST-inclusive"}]}}`), 0600); err != nil {
		t.Fatal(err)
	}
	start, _ := day("2026-01-01")
	end := start.AddDate(0, 1, 0)
	readings := make([]Interval, 48*31)
	for i := range readings {
		readings[i] = Interval{At: start.Add(time.Duration(i) * 30 * time.Minute), KWh: 1}
	}
	got, err := stackMonthlyCosts(root, []observedMonth{{Start: start, End: end, Readings: readings}})
	if err != nil || len(got) != 1 {
		t.Fatalf("cost=%+v err=%v", got, err)
	}
	if math.Abs(got[0].Monthly-(2.6*31+0.21*1488)) > 1e-8 || !got[0].Unconditional {
		t.Fatalf("unexpected stack cost: %+v", got[0])
	}
}

func TestPulseSelectraReferenceReplaysPublishedBandsAndWeekendDiscount(t *testing.T) {
	root := t.TempDir()
	fixture := `{"Pulse Energy Alliance":{"status":"scraped","partial_components":{"selectra_comparable_reference":{"plan":"Power Shift Plan","daily_nzd_per_day":3.22,"weekday_peak_nzd_per_kwh":0.4459,"weekday_off_peak_nzd_per_kwh":0.345,"weekday_night_nzd_per_kwh":0.2805,"source":"https://selectra.nz/energy/providers/pulse-energy","tax_basis":"GST-inclusive per Selectra Auckland comparator","network":"Vector Auckland","data_basis":"Selectra third-party comparable rate reference","typical_annual_usage_kwh":7000}}}}`
	if err := os.WriteFile(filepath.Join(root, "public-scraping-a.json"), []byte(fixture), 0600); err != nil {
		t.Fatal(err)
	}
	start, _ := day("2026-01-01")
	end := start.AddDate(0, 1, 0)
	readings := make([]Interval, int(end.Sub(start)/(30*time.Minute)))
	for i := range readings {
		readings[i] = Interval{At: start.Add(time.Duration(i) * 30 * time.Minute), KWh: 1}
	}
	got, err := pulseComparableMonthlyCosts(root, []observedMonth{{Start: start, End: end, Readings: readings}})
	if err != nil || len(got) != 1 {
		t.Fatalf("cost=%+v err=%v", got, err)
	}
	// January 2026 has 22 weekdays and nine weekend days; the synthetic
	// readings use 1 kWh per half-hour, so each eight-hour band has 16 kWh.
	// Weekend rates are halved; daily charges stay full.
	expected := 31*3.22 + 22*16*(.4459+.345+.2805) + 9*16*(.4459+.345+.2805)/2
	if math.Abs(got[0].Monthly-expected) > 1e-8 || got[0].Unconditional || !strings.Contains(got[0].Name, "reference scenario") {
		t.Fatalf("unexpected Pulse reference scenario: got %.8f want %.8f (%+v)", got[0].Monthly, expected, got[0])
	}
}

func TestPlusPriceMatchIsShownAsConditionalScenario(t *testing.T) {
	got := plusPriceMatchScenario([]publishedCost{{Retailer: "Powershop", Name: "Standard Power (current tariff, no packs)", Monthly: 321.45}})
	if len(got) != 1 || got[0].Monthly != 321.45 || got[0].Unconditional || !strings.Contains(got[0].Note, "may be unable to match") {
		t.Fatalf("unexpected price-match scenario: %+v", got)
	}
	if other := plusPriceMatchScenario([]publishedCost{{Retailer: "Powershop", Name: "Special rates (conditional)", Monthly: 300}}); len(other) != 0 {
		t.Fatalf("unexpected special-rate match: %+v", other)
	}
}

func TestPublishedPricingWithoutAcceptance(t *testing.T) {
	a, _ := day("2026-06-01")
	z := a.AddDate(0, 1, 0)
	m := observedMonth{Start: a, End: z}
	for at := a; at.Before(z); at = at.Add(30 * time.Minute) {
		m.Readings = append(m.Readings, Interval{at, 1})
	}
	fee, bb := 0.4, 60.0
	r := ConditionalRate{Name: "Standard", Daily: 2, Peak: .2, OffPeak: .2, PeakSchedule: "Anytime", PublishedComplete: true, WeeklyInvoiceFee: &fee, BroadbandOngoingMonthly: &bb}
	restricted := r
	restricted.Name = "EV"
	restricted.Restriction = "EV required"
	partial := r
	partial.Name = "Incomplete"
	partial.PublishedComplete = false
	d := DirectMarket{Catalogues: []DirectCatalogue{{Retailer: "Provider", Source: "https://example.org", ConditionalRates: []ConditionalRate{r, restricted, partial}}}, Rates: []DirectRate{{Retailer: "Regional", Name: "Standard", Source: "https://example.org", Daily: 3, Flat: .2, GSTInclusive: true, PublishedComplete: true}}}
	costs := publishedCosts(d, []observedMonth{m}, 10000)
	if len(costs) != 2 || costs[0].Retailer != "Regional" || math.Abs(costs[1].Monthly-(60+1440*.2+fee*30/7+bb)) > 1e-8 {
		t.Fatal(costs)
	}
}

func TestAdonisAdvertisedRegionalRatesEnterComparison(t *testing.T) {
	a, _ := day("2026-06-01")
	z := a.AddDate(0, 1, 0)
	m := observedMonth{Start: a, End: z}
	for at := a; at.Before(z); at = at.Add(30 * time.Minute) {
		m.Readings = append(m.Readings, Interval{at, .7})
	}
	d := DirectMarket{Catalogues: []DirectCatalogue{{Retailer: "Gallagher & Co Consultants", Source: "https://adonisenergy.net/electricity", ConditionalRates: []ConditionalRate{{Name: "Standard Everyday", Daily: 2.35, Peak: .303, OffPeak: .266, PeakSchedule: "Weekdays 07:00–11:00 and 17:00–21:00 (including public holidays); weekends off-peak"}}}}}
	costs := publishedCosts(d, []observedMonth{m}, 10000)
	if len(costs) != 1 || !costs[0].Unconditional || !strings.Contains(costs[0].Basis, "advertised regional") {
		t.Fatalf("Adonis public rate omitted: %+v", costs)
	}
}
func TestValidatePlanDoesNotRequireAcceptance(t *testing.T) {
	a, _ := day("2026-12-02")
	rate := .2
	p := Plan{ID: "standard", Retailer: "Retailer", Name: "Standard", Network: "Vector", ICP: "x", Source: "https://example.org", VerifiedOn: "2026-12-02", ValidFrom: "2026-12-02", Flat: &rate, GSTInclusive: true}
	if err := validatePlan(p, a, "x", "Vector"); err != nil {
		t.Fatal(err)
	}
	if err := validatePlan(p, a, "different", "Vector"); err == nil {
		t.Fatal("wrong ICP accepted")
	}
}
