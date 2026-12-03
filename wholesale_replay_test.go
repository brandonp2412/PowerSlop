package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestTensorSpotFeeProxyUsesMatchingPublicICPSource(t *testing.T) {
	root := t.TempDir()
	icp := "0000000000ZZ999"
	market := DirectMarket{VerifiedOn: time.Now().In(nz).Format("2006-01-02"), Region: "Auckland", ICPHash: fmt.Sprintf("%x", sha256.Sum256([]byte(icp))), Catalogues: []DirectCatalogue{{Retailer: "Simply Energy", Components: []DirectComponent{{Label: "Spot fee", Unit: "kWh", Amount: .007, Source: "https://simplyenergy.co.nz/help-and-support/spot-pricing/"}}}}}
	raw, err := json.Marshal(market)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(filepath.Join(root, "data"), 0700); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(root, "data", "direct-market.json"), raw, 0600); err != nil {
		t.Fatal(err)
	}
	amount, source, ok, err := tensorSpotFeeProxy(root, icp)
	if err != nil || !ok || amount != 0.007 || source != "https://simplyenergy.co.nz/help-and-support/spot-pricing/" {
		t.Fatalf("Tensor comparison proxy: amount=%v source=%q ok=%v err=%v", amount, source, ok, err)
	}
}

func TestPowerEdgeModelRequiresFreshPublicFormulaSources(t *testing.T) {
	root := t.TempDir()
	entry := map[string]any{"Power Edge": map[string]any{
		"status": "scraped", "captured_at": time.Now().UTC().Format(time.RFC3339),
		"sources":           []string{"https://poweredge.nz/tc/", "https://poweredge.nz/fees/", "https://poweredge.nz/faq/"},
		"ea_levy_reference": map[string]any{"typical_monthly_nzd": 1.0},
	}}
	raw, err := json.Marshal(entry)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(root, "public-scraping-a.json"), raw, 0600); err != nil {
		t.Fatal(err)
	}
	if source, levy, ok, err := powerEdgePublicEvidence(root); err != nil || !ok || source != "https://poweredge.nz/tc/" || levy != 1 {
		t.Fatalf("source=%s levy=%v ok=%v err=%v", source, levy, ok, err)
	}
	entry["Power Edge"].(map[string]any)["captured_at"] = time.Now().Add(-73 * time.Hour).UTC().Format(time.RFC3339)
	raw, _ = json.Marshal(entry)
	if err = os.WriteFile(filepath.Join(root, "public-scraping-a.json"), raw, 0600); err != nil {
		t.Fatal(err)
	}
	if _, _, ok, err := powerEdgePublicEvidence(root); err != nil || ok {
		t.Fatalf("stale evidence accepted: ok=%v err=%v", ok, err)
	}
}

func TestWholesaleReplay(t *testing.T) {
	start, _ := day("2026-07-01")
	end := start.AddDate(0, 0, 1)
	h := WholesaleHistory{POC: "ALB1101", Days: []WholesaleDay{{Date: "2026-07-01"}}}
	var readings []Interval
	for i := 0; i < 48; i++ {
		h.Days[0].Prices = append(h.Days[0].Prices, WholesalePrice{i + 1, 100})
		readings = append(readings, Interval{start.Add(time.Duration(i) * 30 * time.Minute), 1})
	}
	r := WholesaleReplayRates{NetworkDaily: 1.922, NetworkPeak: .1047, LossFactor: 1.0659, RetailDaily: .575, RetailPerKWh: .023, TransmissionPerKWh: .0391, MeterDaily: .4945, LevyPerKWh: .00288, Upfront: 5}
	v, e := wholesaleReplay(&r, readings, h, "ALB1101", start, end)
	if e != nil {
		t.Fatal(e)
	}
	// 18 peak half-hours (07-11 and 17-22), plus fixed distribution.
	want := 48*.1*1.0659*1.15 + (18*.1047+1.922)*1.15 + 48*(.023+.0391+.00288) + .575 + .4945
	if math.Abs(v.Ongoing()-want) > 1e-9 || math.Abs(v.FirstYear()-(want+5)) > 1e-9 {
		t.Fatalf("bad calculation: %+v", v)
	}
	if _, e = wholesaleReplay(&r, readings[:47], h, "ALB1101", start, end); e == nil {
		t.Fatal("partial consumption accepted")
	}
	if _, e = wholesaleReplay(&r, readings, h, "OTHER", start, end); e == nil {
		t.Fatal("wrong node accepted")
	}
	h.Days[0].Prices[0].DollarsPerMegawattHour = -100
	v, e = wholesaleReplay(&r, readings, h, "ALB1101", start, end)
	if e != nil || v.Energy >= 48*.1*1.0659*1.15 {
		t.Fatal("negative price mishandled")
	}
}

func TestWholesaleMonthlyFeesProrateObservedCalendarDays(t *testing.T) {
	start, _ := day("2026-01-16")
	end, _ := day("2026-02-01")
	readings := make([]Interval, 0, 16*48)
	h := WholesaleHistory{POC: "ALB1101"}
	for d := start; d.Before(end); d = d.AddDate(0, 0, 1) {
		prices := make([]WholesalePrice, 48)
		for i := range prices {
			prices[i] = WholesalePrice{TradingPeriod: i + 1, DollarsPerMegawattHour: 100}
			readings = append(readings, Interval{At: d.Add(time.Duration(i) * 30 * time.Minute), KWh: 0})
		}
		h.Days = append(h.Days, WholesaleDay{Date: d.Format("2006-01-02"), Prices: prices})
	}
	r := WholesaleReplayRates{LossFactor: 1, Monthly: 31}
	got, err := wholesaleReplay(&r, readings, h, "ALB1101", start, end)
	if err != nil {
		t.Fatal(err)
	}
	if math.Abs(got.Recurring-16) > 1e-9 { // half of the 31-day January fee
		t.Fatalf("monthly subscription prorating = %.4f, want 16", got.Recurring)
	}
}

func TestUnpricedPassThroughIsNeverRenderedAsZero(t *testing.T) {
	for _, fee := range []wholesaleFee{{"Network charges", "pass-through at invoiced rate", 0}, {"Metering", "pass-through at metering provider rate", 0}} {
		got := formatWholesaleFee(fee)
		if strings.Contains(got, "$0") || !strings.Contains(got, "not published") {
			t.Fatalf("unpriced component rendered as price: %q", got)
		}
	}
	if got := formatWholesaleFee(wholesaleFee{"Wholesale energy", "half-hour market price times loss factor", 0}); !strings.Contains(got, "formula published") {
		t.Fatalf("published formula omitted: %q", got)
	}
}

func TestPowerHubEstimateUsesSuccessfulIndependentCatalogueFallback(t *testing.T) {
	root := t.TempDir()
	fees := []wholesaleFee{{"3-year Cat 1 membership", "upfront", 368}, {"Switch-in", "upfront", 5.75}, {"Residential credit check", "upfront", 6.9}}
	payload, err := json.Marshal(map[string]publicScrapingAEntry{"PowerHub": {Status: "scraped", Sources: []string{"https://www.powerhubgroup.com/powerhub-plans", "https://www.powerhubgroup.com/billexplainer"}, Fees: fees, BillingSource: "https://www.powerhubgroup.com/billexplainer"}})
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(root, "public-scraping-a.json"), payload, 0600); err != nil {
		t.Fatal(err)
	}
	catalogue, ok, err := powerHubCatalogue(root, wholesaleMarket{Catalogues: []wholesaleCatalogue{{Retailer: "PowerHub", Status: "Refresh failed"}}})
	if err != nil || !ok || catalogue.Source != "https://www.powerhubgroup.com/powerhub-plans" || catalogue.BillingSource != "https://www.powerhubgroup.com/billexplainer" || len(catalogue.Fees) != len(fees) {
		t.Fatalf("catalogue=%+v ok=%t err=%v", catalogue, ok, err)
	}
}

func TestWholesaleDST(t *testing.T) {
	for _, date := range []string{"2026-04-05", "2026-09-27"} {
		a, _ := day(date)
		b := a.AddDate(0, 0, 1)
		n := int(b.Sub(a) / (30 * time.Minute))
		h := WholesaleHistory{POC: "ALB1101", Days: []WholesaleDay{{Date: date}}}
		var readings []Interval
		for i := 0; i < n; i++ {
			h.Days[0].Prices = append(h.Days[0].Prices, WholesalePrice{i + 1, 0})
			readings = append(readings, Interval{a.Add(time.Duration(i) * 30 * time.Minute), 1})
		}
		if _, e := wholesaleReplay(&WholesaleReplayRates{LossFactor: 1}, readings, h, "ALB1101", a, b); e != nil {
			t.Fatal(date, e)
		}
		h.Days[0].Prices[1].TradingPeriod = 1
		if _, e := wholesaleReplay(&WholesaleReplayRates{LossFactor: 1}, readings, h, "ALB1101", a, b); e == nil {
			t.Fatal("duplicate price")
		}
	}
}

func TestPowerHubKnownCharges(t *testing.T) {
	c := wholesaleCatalogue{Source: "https://www.powerhubgroup.com/powerhub-plans", BillingSource: "https://www.powerhubgroup.com/billexplainer", Fees: []wholesaleFee{{"Consumption service", "kWh", .023}, {"Levy", "kWh", .003335}, {"Billing", "month", 5.75}, {"Direct debit", "payment", .9}, {"3-year Cat 1 membership", "upfront", 368}, {"Switch-in", "upfront", 5.75}, {"Residential credit check", "upfront", 6.9}}}
	x, e := powerHubKnownCharges(c, 100, 1000, 1)
	if e != nil || math.Abs(x.Subtotal-132.985) > 1e-8 || x.Membership != 368 || math.Abs(x.Joining-12.65) > 1e-8 {
		t.Fatalf("unexpected subtotal: %+v %v", x, e)
	}
	c.BillingSource = ""
	if _, e := powerHubKnownCharges(c, 100, 1000, 1); e == nil {
		t.Fatal("unverified billing accepted")
	}
	c.BillingSource = "https://www.powerhubgroup.com/billexplainer"
	c.Fees = c.Fees[1:]
	if _, e := powerHubKnownCharges(c, 100, 1000, 1); e == nil {
		t.Fatal("missing service fee accepted")
	}
}
