package main

import (
	"bytes"
	"math"
	"strings"
	"testing"
	"time"
)

func TestObservedWindowDSTAndGap(t *testing.T) {
	a, _ := day("2026-04-04")
	z := a.AddDate(0, 0, 3)
	var r []Interval
	for x := a; x.Before(z); x = x.Add(30 * time.Minute) {
		r = append(r, Interval{x, 1})
	}
	rows, start, end, e := observedWindow(r, a.AddDate(0, 0, -1), z.AddDate(0, 0, 1))
	if e != nil || len(rows) != 146 || !start.Equal(a) || !end.Equal(z) {
		t.Fatalf("invalid observed window %d %v", len(rows), e)
	}
	bad := append(append([]Interval{}, r[:50]...), r[51:]...)
	if _, _, _, e = observedWindow(bad, a, z); e == nil {
		t.Fatal("internal gap accepted")
	}
}

func TestObservedConditionalTOU(t *testing.T) {
	a, _ := day("2026-07-01")
	z := a.AddDate(0, 0, 1)
	m := observedMonth{Start: a, End: z}
	for x := a; x.Before(z); x = x.Add(30 * time.Minute) {
		m.Readings = append(m.Readings, Interval{x, 1})
	}
	r := ConditionalRate{Daily: 2, Peak: .3, OffPeak: .2, PeakSchedule: "Weekdays 07:00–11:00 and 17:00–21:00 (including public holidays); weekends off-peak"}
	v, e := conditionalObservedCost(r, m)
	if e != nil || math.Abs(v-(2+16*.3+32*.2)) > 1e-9 {
		t.Fatalf("wrong %v %v", v, e)
	}
	r.PeakSchedule = "Anytime; separate controlled register"
	if _, e = conditionalObservedCost(r, m); e == nil {
		t.Fatal("unverified register accepted")
	}
}

func TestObservedGenesisEVWeekend(t *testing.T) {
	a, _ := day("2026-07-04")
	z := a.AddDate(0, 0, 1)
	m := observedMonth{Start: a, End: z}
	for x := a; x.Before(z); x = x.Add(30 * time.Minute) {
		m.Readings = append(m.Readings, Interval{x, 1})
	}
	r := ConditionalRate{Daily: 2, Peak: .3, OffPeak: .15, PeakSchedule: "Genesis EVHome daily 07:00–21:00; night 21:00–07:00"}
	v, e := conditionalObservedCost(r, m)
	if e != nil || math.Abs(v-(2+28*.3+20*.15)) > 1e-9 {
		t.Fatalf("EVHome weekend replay %v %v", v, e)
	}
}

func TestPublishedBandsAndFreeUsageLimit(t *testing.T) {
	a, _ := day("2026-07-04")
	z := a.AddDate(0, 0, 1)
	m := observedMonth{Start: a, End: z}
	for x := a; x.Before(z); x = x.Add(30 * time.Minute) {
		m.Readings = append(m.Readings, Interval{x, 1})
	}
	r := ConditionalRate{Daily: 2, FreeUsageWeeklyLimitKWh: 6, Bands: []Band{
		{Start: 0, End: 660, Rate: .3},
		{Start: 660, End: 840, Rate: 0},
		{Start: 840, End: 1440, Rate: .3},
	}}
	v, err := conditionalObservedCost(r, m)
	if err != nil || math.Abs(v-(2+42*.3)) > 1e-9 {
		t.Fatalf("band replay = %v, %v", v, err)
	}
	r.FreeUsageWeeklyLimitKWh--
	if _, err := conditionalObservedCost(r, m); err == nil {
		t.Fatal("price accepted above free-usage limit")
	}
}

func TestAdvertisedMonthlyCreditUsesObservedFullMonths(t *testing.T) {
	a, _ := day("2026-07-01")
	z := a.AddDate(0, 1, 0)
	m := observedMonth{Start: a, End: z}
	for x := a; x.Before(z); x = x.Add(30 * time.Minute) {
		m.Readings = append(m.Readings, Interval{x, 0.25})
	}
	credit := 10.0
	plan := ConditionalRate{Name: "Freedom", Daily: 2, Peak: .25, OffPeak: .25, PeakSchedule: "Anytime", IntroCreditMonthly: &credit, IntroCreditMonths: 12}
	var report bytes.Buffer
	writeProviderCosts(&report, DirectMarket{Catalogues: []DirectCatalogue{{Retailer: "Meridian Energy", ConditionalRates: []ConditionalRate{plan}}}}, []observedMonth{m}, m.kwh())
	for _, want := range []string{"| Meridian Energy — Freedom | $155.00", "$10.00/month for 12 months ($120.00 total)", "with the credit: $145.00"} {
		if !strings.Contains(report.String(), want) {
			t.Fatalf("missing %q in %s", want, report.String())
		}
	}
	oneOff := 150.0
	plan.IntroCreditMonthly, plan.IntroCreditOnce = nil, &oneOff
	report.Reset()
	writeProviderCosts(&report, DirectMarket{Catalogues: []DirectCatalogue{{Retailer: "Mercury", ConditionalRates: []ConditionalRate{plan}}}}, []observedMonth{m}, m.kwh())
	if !strings.Contains(report.String(), "credit: $150.00 one time") || !strings.Contains(report.String(), "over 12 months: $142.50") {
		t.Fatal(report.String())
	}

}

func TestIntroBundleProratesObservedCalendarDays(t *testing.T) {
	start, _ := day("2026-07-01")
	end := start.AddDate(0, 1, 0)
	m := observedMonth{Start: start, End: end}
	for at := start; at.Before(end); at = at.Add(30 * time.Minute) {
		m.Readings = append(m.Readings, Interval{at, .25})
	}
	mobile := 1.3
	r := ConditionalRate{Name: "Sunday Saver", Daily: 2, Peak: .25, OffPeak: .25, PeakSchedule: "Anytime", IntroBundleDaily: &mobile}
	var out bytes.Buffer
	market := DirectMarket{Catalogues: []DirectCatalogue{{Retailer: "Electric Kiwi", ConditionalRates: []ConditionalRate{r}}}}
	writeProviderCosts(&out, market, []observedMonth{m}, m.kwh())
	if !strings.Contains(out.String(), "$474.50 (365 days)") || !strings.Contains(out.String(), "First-year offer: $195.30/month") {
		t.Fatal(out.String())
	}
}
