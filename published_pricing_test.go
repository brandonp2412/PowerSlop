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
	if err := os.WriteFile(filepath.Join(root, "public-scraping-a.json"), []byte(`{"Stack Energy":{"status":"scraped","rates":[{"Name":"Residential ICP pricing plan","Daily":2.6,"Volume":0.21,"DailyUnit":"NZD/day","VolumeUnit":"NZD/kWh","TaxBasis":"GST-exclusive"}]}}`), 0600); err != nil {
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
	if math.Abs(got[0].Monthly-1.15*(2.6*31+(0.21+0.0019)*1488)) > 1e-8 || !got[0].Unconditional {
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
	if math.Abs(got[0].Monthly-expected) > 1e-8 || got[0].Unconditional || !strings.Contains(got[0].Name, "reference scenario") || !strings.Contains(got[0].Note, "new residential customers") || !strings.Contains(got[0].Note, "Eligibility for this ICP is unverified") {
		t.Fatalf("unexpected Pulse reference scenario: got %.8f want %.8f (%+v)", got[0].Monthly, expected, got[0])
	}
}

func TestPulseBillyCitedKiwiSwitchReferenceReplaysAndSupersedesOlderSelectraCard(t *testing.T) {
	root := t.TempDir()
	fixture := `{"Pulse Energy Alliance":{"status":"scraped","partial_components":{"selectra_comparable_reference":{"plan":"Power Shift Plan","daily_nzd_per_day":3.22,"weekday_peak_nzd_per_kwh":0.4459,"weekday_off_peak_nzd_per_kwh":0.345,"weekday_night_nzd_per_kwh":0.2805,"source":"https://selectra.nz/energy/providers/pulse-energy","tax_basis":"GST-inclusive per Selectra Auckland comparator","network":"Vector Auckland","data_basis":"Selectra third-party comparable rate reference","typical_annual_usage_kwh":7000},"kiwiswitch_comparable_reference":{"plan":"Power Shift Plan","daily_nzd_per_day":3.243,"weekday_peak_nzd_per_kwh":0.4459,"weekday_off_peak_nzd_per_kwh":0.345,"weekday_night_nzd_per_kwh":0.2805,"weekend_peak_nzd_per_kwh":0.2229,"weekend_off_peak_nzd_per_kwh":0.1725,"weekend_night_nzd_per_kwh":0.1402,"source":"https://kiwiswitch.co.nz/power-companies/","tax_basis":"GST-inclusive per KiwiSwitch citation to Billy","network":"Vector Auckland","data_basis":"Third-party comparison citing the Electricity Authority Billy result for an Auckland (Vector) address; not a Pulse quote","typical_annual_usage_kwh":8000}}}}`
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
	expected := 31*3.243 + 22*16*(.4459+.345+.2805) + 9*16*(.4459+.345+.2805)/2
	if math.Abs(got[0].Monthly-expected) > 1e-8 || !strings.Contains(got[0].Name, "Billy-cited") || !strings.Contains(got[0].Note, "$3.243/day") {
		t.Fatalf("unexpected newer Pulse comparison scenario: got %.8f want %.8f (%+v)", got[0].Monthly, expected, got[0])
	}
}

func TestPowerComparePulseApproximateRatesReplayActualUsageAndSeparateWelcomeCredit(t *testing.T) {
	root := t.TempDir()
	fixture := `{"Pulse Energy Alliance":{"status":"scraped","partial_components":{"selectra_comparable_reference":{"plan":"Power Shift Plan","daily_nzd_per_day":3.22,"weekday_peak_nzd_per_kwh":0.4459,"weekday_off_peak_nzd_per_kwh":0.345,"weekday_night_nzd_per_kwh":0.2805,"source":"https://selectra.nz/energy/providers/pulse-energy","tax_basis":"GST-inclusive per Selectra Auckland comparator","network":"Vector Auckland","data_basis":"Selectra third-party comparable rate reference","typical_annual_usage_kwh":7000},"power_compare_reference":{"plan":"Price Promise Standard (Standard User)","source":"https://www.powercompare.co.nz/plan/pulse-energy-freedom-standard?media=print","data_basis":"Third-party public plan page; explicitly labeled approximate, calculated from its default data and may differ from the actual monthly bill.","tax_basis":"No GST basis stated on the plan page; consumer-facing amounts are used as displayed.","network":"Auckland (Power Compare default context)","configured_icp_qualification":false,"daily_nzd_per_day":3.4178,"anytime_nzd_per_kwh":0.2844,"welcome_credit_nzd":180,"credit_expires":"2026-12-31","minimum_term_months":12,"default_usage_kwh_per_period":800,"default_period_days":30,"displayed_estimate_30_days_nzd":330.05,"new_residential_customers_only":true,"fixed_price":false,"early_exit_credit_repayment":"Pro-rata portion of $180 repaid based on days remaining; falls to zero after 12 months."},"price_promise_schedule":{"source":"https://www.pulseenergy.co.nz/assets/pulse-energy/terms-and-conditions/2026/Pulse-Energy-Terms-and-Conditions-Price-Promise-Product-Schedule-260301-v2.pdf","numeric_energy_rates_published":false,"signup_discount":{"duration_months":12,"applies_monthly_to_account":true,"nontransferable":true},"included_components":["Delivery Charges","Network Services","Metering","Billing","Electricity Authority Levy"],"delivery_charges":"Pulse seeks to pass through Network Service Charges in accordance with Standard Terms","late_payment_fee_nzd":10,"late_payment_fee_condition":"Invoice not paid in full within 10 days after due date"}}}}`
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
	if err != nil || len(got) < 2 || len(got) > 3 {
		t.Fatalf("cost=%+v err=%v", got, err)
	}
	expected := 31*3.4178 + 1488*.2844
	if math.Abs(got[1].Monthly-expected) > 1e-8 || got[1].Unconditional || !strings.Contains(got[1].Basis, "GST basis not stated") || !strings.Contains(got[1].Note, "Not a Pulse quote") || !strings.Contains(got[1].Note, "nontransferable") || !strings.Contains(got[1].Note, "Electricity Authority Levy") || !strings.Contains(got[1].Note, "optional $10.00 late-payment fee") || !strings.Contains(got[1].Note, "No separate levy was added") {
		t.Fatalf("unexpected Power Compare base scenario: got %.8f want %.8f (%+v)", got[1].Monthly, expected, got[1])
	}
	if len(got) == 3 && math.Abs(got[2].Monthly-(expected-15)) > 1e-8 {
		t.Fatalf("unexpected credit-amortized scenario: %.8f want %.8f", got[2].Monthly, expected-15)
	}
}

func TestTelnetPublishedVectorPlansReplayActualIntervalsAndUserClass(t *testing.T) {
	root := t.TempDir()
	fixture := `{"Telnet Energy":{"status":"scraped","network":"Vector","rates":[{"name":"Everyday Anytime","user_class":"standard","mode":"anytime","source":"https://energy.telnetnz.co.nz/","daily_nzd_per_day_inc_gst":3.06,"anytime_nzd_per_kwh_inc_gst":0.267},{"name":"Time of Use Saver","user_class":"standard","mode":"time_of_use","source":"https://energy.telnetnz.co.nz/","daily_nzd_per_day_inc_gst":3.39,"daytime_nzd_per_kwh_inc_gst":0.314,"night_nzd_per_kwh_inc_gst":0.153},{"name":"Everyday Anytime","user_class":"low_user","mode":"anytime","source":"https://energy.telnetnz.co.nz/","daily_nzd_per_day_inc_gst":1.97,"anytime_nzd_per_kwh_inc_gst":0.316},{"name":"Time of Use Saver","user_class":"low_user","mode":"time_of_use","source":"https://energy.telnetnz.co.nz/","daily_nzd_per_day_inc_gst":1.97,"daytime_nzd_per_kwh_inc_gst":0.378,"night_nzd_per_kwh_inc_gst":0.189}]}}`
	if err := os.WriteFile(filepath.Join(root, "public-scraping-a.json"), []byte(fixture), 0600); err != nil {
		t.Fatal(err)
	}
	start, _ := day("2026-01-01")
	end := start.AddDate(0, 1, 0)
	readings := make([]Interval, int(end.Sub(start)/(30*time.Minute)))
	for i := range readings {
		readings[i] = Interval{At: start.Add(time.Duration(i) * 30 * time.Minute), KWh: 1}
	}
	month := observedMonth{Start: start, End: end, Readings: readings}
	got, err := telnetMonthlyCosts(root, "Vector", []observedMonth{month}, 1488, 31)
	if err != nil || len(got) != 2 {
		t.Fatalf("standard plans=%+v err=%v", got, err)
	}
	wantAnytime := 31*3.06 + 1488*.267
	wantTOU := 31*3.39 + 31*(28*.314+20*.153)
	if math.Abs(got[0].Monthly-wantAnytime) > 1e-8 || math.Abs(got[1].Monthly-wantTOU) > 1e-8 || got[0].Unconditional || got[1].Unconditional {
		t.Fatalf("unexpected standard Telnet costs: got=%+v anytime=%.8f tou=%.8f", got, wantAnytime, wantTOU)
	}
	for i := range readings {
		readings[i].KWh = .1
	}
	month.Readings = readings
	low, err := telnetMonthlyCosts(root, "Vector", []observedMonth{month}, 148.8, 31)
	if err != nil || len(low) != 2 || !strings.Contains(low[0].Name, "low_user") || math.Abs(low[0].Monthly-(31*1.97+148.8*.316)) > 1e-8 {
		t.Fatalf("low-user pricing not selected from observed usage: %+v err=%v", low, err)
	}
	if exact, err := telnetMonthlyCosts(root, "Vector", []observedMonth{month}, 8000*31.0/365, 31); err != nil || len(exact) != 0 {
		t.Fatalf("exact 8,000-kWh threshold should remain unresolved: %+v err=%v", exact, err)
	}
	if foreign, err := telnetMonthlyCosts(root, "Powerco", []observedMonth{month}, 148.8, 31); err != nil || len(foreign) != 0 {
		t.Fatalf("Vector example used on non-Vector network: %+v err=%v", foreign, err)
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
