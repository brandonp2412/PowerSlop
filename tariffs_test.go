package main

import (
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"testing"
)

func fixtureTariff() []byte {
	lines := []string{
		"HDR,PRCSCHD,1.0,ASRL,ASRL,ANY,2026-12-01T12:23:45+13,,c7d90f3a-d62b-4923-95c4-4aef120d831e,%d,E,I",
		"RETAILER,ASRL,ASRL,Fixture retailer",
		"TARIFFREGION,TR_A,",
		"NETWORK,VECT,,RSU,",
		"TARIFFTYPE,TT_day,Daily,F,Day,B,,,",
		"TARIFFTYPE,TT_any,Anytime,V,kWh,X,UN-24,,",
		"CUSTOMER,General domestic,",
		"PLAN,PLAN_A,Standard,2026-01-01,,,N,",
		"TARIFF,DAILY,TR_A,TT_day,2.0,",
		"TARIFF,ENERGY,TR_A,TT_any,0.2,",
	}
	lines[0] = fmt.Sprintf(lines[0], len(lines))
	return []byte(strings.Join(lines, "\n") + "\n")
}

func approvedReview() Review {
	return Review{Hash: "fixture", Retailer: "Fixture retailer", PlanID: "PLAN_A", ICP: "test", Network: "Vector", NetworkCode: "VECT", PriceCategory: "RSU", Register: "UN-24", VerifiedOn: "2026-12-01", GSTExclusive: true, EligibilityConfirmed: true, TermsReviewed: true}
}

func TestTariffConversion(t *testing.T) {
	rs, e := readTariffs(fixtureTariff())
	if e != nil {
		t.Fatal(e)
	}
	p := rs[0].Plans[0]
	r := approvedReview()
	c := candidate(rs[0], p, r, "2026-12-01")
	if len(c.Issues) > 0 || c.Plan.Flat == nil || math.Abs(*c.Plan.Flat-.23) > 1e-9 || math.Abs(c.Plan.Daily-2.30) > 1e-9 {
		t.Fatal(c)
	}
	r.EligibilityConfirmed = false
	r.TermsReviewed = false
	c = candidate(rs[0], p, r, "2026-12-01")
	if len(c.Issues) != 0 || !c.Plan.EligibilityConfirmed {
		t.Fatal("valid tariff incorrectly requires manual approval")
	}
	r = approvedReview()
	r.PriceCategory = "WRONG"
	if len(candidate(rs[0], p, r, "2026-12-01").Issues) == 0 {
		t.Fatal("wrong category passed")
	}
	r = approvedReview()
	r.GSTInclusive = true
	if len(candidate(rs[0], p, r, "2026-12-01").Issues) == 0 {
		t.Fatal("ambiguous GST passed")
	}
}

func TestTariffScheduleCoverage(t *testing.T) {
	rs, e := readTariffs(fixtureTariff())
	if e != nil {
		t.Fatal(e)
	}
	rt := rs[0]
	p := rt.Plans[0]
	ty := rt.Types["TT_any"]
	ty.Schedules = "night day"
	rt.Types["TT_any"] = ty
	rt.Schedules["night"] = RawSchedule{"1", "00:00", "07:00", "ANY", "ANY"}
	rt.Schedules["day"] = RawSchedule{"1", "07:00", "24:00", "ANY", "ANY"}
	if c := candidate(rt, p, approvedReview(), "2026-12-01"); len(c.Issues) != 0 || len(c.Plan.Bands) != 2 {
		t.Fatal(c)
	}
	rt.Schedules["day"] = RawSchedule{"1", "07:30", "24:00", "ANY", "ANY"}
	if len(candidate(rt, p, approvedReview(), "2026-12-01").Issues) == 0 {
		t.Fatal("gap accepted")
	}
}

func TestJSONTariffDecode(t *testing.T) {
	doc := map[string]any{"FileType": "PRCSCHD", "Retailers": []any{map[string]any{"RetailerBrandName": "Fixture retailer", "TariffTypes": []any{map[string]any{"TariffTypeId": "TT_any", "FixedVariable": "V", "Unit": "kWh", "FlowDirection": "X", "RCC-POA": []any{[]any{"UN", 24}}}}, "CustomerGroups": []any{map[string]any{"CustomerGroup": "domestic", "Plans": []any{map[string]any{"Plan": "PLAN_A", "Description": "Standard", "Tariffs": []any{map[string]any{"TariffType": "TT_any", "Rate": 0.2}}}}}}}}}
	b, _ := json.Marshal(doc)
	rs, e := readJSONTariffs(b)
	if e != nil || len(rs) != 1 || rs[0].Types["TT_any"].Register != "UN-24" || rs[0].Plans[0].Rates[0].Rate != "0.2" {
		t.Fatal(rs, e)
	}
}

func TestNetworkQualificationAndPaddedRows(t *testing.T) {
	data := strings.Replace(string(fixtureTariff()), "NETWORK,VECT,,RSU,", "NETWORK,VECT,ALB1101UNET ALB0331UNET,RSU RSX,LOSS1 LOSS2,,,,", 1)
	rs, err := readTariffs([]byte(data))
	if err != nil {
		t.Fatal(err)
	}
	r := approvedReview()
	r.NSP = "ALB1101UNET"
	r.LossCategory = "LOSS1"
	p := rs[0].Plans[0]
	if c := candidate(rs[0], p, r, "2026-12-02"); len(c.Issues) != 0 {
		t.Fatal(c.Issues)
	}
	r.NSP = ""
	if c := candidate(rs[0], p, r, "2026-12-02"); len(c.Issues) == 0 {
		t.Fatal("missing NSP accepted")
	}
	r.NSP = "OTHER"
	if c := candidate(rs[0], p, r, "2026-12-02"); len(c.Issues) == 0 {
		t.Fatal("wrong NSP accepted")
	}
	r.NSP = "ALB1101UNET"
	r.LossCategory = "OTHER"
	if c := candidate(rs[0], p, r, "2026-12-02"); len(c.Issues) == 0 {
		t.Fatal("wrong loss category accepted")
	}
}

func TestConflictingDateAndDailyRatesWithheld(t *testing.T) {
	rs, err := readTariffs(fixtureTariff())
	if err != nil {
		t.Fatal(err)
	}
	rt := rs[0]
	p := rt.Plans[0]
	r := approvedReview()
	p.Rates = append(p.Rates, RawTariff{Region: "TR_A", Type: "TT_day", Rate: "2.5"})
	c := candidate(rt, p, r, "2026-12-02")
	if c.Plan.EligibilityConfirmed || !strings.Contains(strings.Join(c.Issues, " "), "multiple active rates") {
		t.Fatal(c)
	}
	p.Rates = p.Rates[:2]
	rt.Attributes["old"] = RawAttribute{Code: "TARIFF_START_DATE", Date: "2026-01-01"}
	rt.Attributes["future"] = RawAttribute{Code: "TARIFF_START_DATE", Date: "2027-01-01"}
	p.Rates[0].Attr = "old future"
	c = candidate(rt, p, r, "2026-12-02")
	if c.Plan.EligibilityConfirmed || !strings.Contains(strings.Join(c.Issues, " "), "conflicting dates") {
		t.Fatal(c)
	}
}

func TestTariffLevelEffectiveDates(t *testing.T) {
	rs, err := readTariffs(fixtureTariff())
	if err != nil {
		t.Fatal(err)
	}
	rt := rs[0]
	p := rt.Plans[0]
	rt.Attributes["starts"] = RawAttribute{Code: "TARIFF_START_DATE", Date: "2026-11-01"}
	rt.Attributes["ends"] = RawAttribute{Code: "TARIFF_END_DATE", Date: "2026-12-31"}
	p.Rates[0].Attr = "starts ends"
	c := candidate(rt, p, approvedReview(), "2026-12-02")
	if len(c.Issues) != 0 || c.Plan.ValidFrom != "2026-11-01" || c.Plan.ValidUntil != "2026-12-31" {
		t.Fatal(c)
	}
}

func TestPublishedMonetaryAttributes(t *testing.T) {
	rs, err := readTariffs(fixtureTariff())
	if err != nil {
		t.Fatal(err)
	}
	rt, p := rs[0], rs[0].Plans[0]
	rt.Attributes["join"] = RawAttribute{Code: "SIGNON_FEE", Number: "50", Text: "NZD"}
	rt.Attributes["exit"] = RawAttribute{Code: "EXIT_FEE", Number: "100", Text: "$"}
	rt.Attributes["bonus"] = RawAttribute{Code: "SIGNON_BONUS", Number: "20", Text: "$"}
	rt.Attributes["term"] = RawAttribute{Code: "FIXED_TERM_DATE", Date: "2027-12-01"}
	rt.Attributes["discount"] = RawAttribute{Code: "DISCOUNT_PROMPT_PAYMENT", Number: "10", Text: "%"}
	p.Attr = "join exit bonus term discount"
	c := candidate(rt, p, approvedReview(), "2026-12-02")
	if len(c.Issues) != 0 || math.Abs(c.Plan.SetupFee-57.5) > 1e-8 || math.Abs(c.Plan.ExitFee-115) > 1e-8 || math.Abs(c.Plan.FirstYearCredit-23) > 1e-8 || c.Plan.FixedTermUntil != "2027-12-01" || c.Plan.AnnualCredit != 0 {
		t.Fatal(c)
	}
	r := approvedReview()
	r.TermsReviewed = false
	if len(candidate(rt, p, r, "2026-12-02").Issues) == 0 {
		t.Fatal("unreviewed bonus counted")
	}
	p.Attr = "join"
	rt.Attributes["join"] = RawAttribute{Code: "SIGNON_FEE", Number: "50", Text: "%"}
	if len(candidate(rt, p, r, "2026-12-02").Issues) == 0 {
		t.Fatal("ambiguous charge counted")
	}
}
