package main

import (
	"math"
	"testing"
	"time"
)

func TestCostEngineDSTAndUnknownCharges(t *testing.T) {
	for _, date := range []string{"2026-04-05", "2026-09-27"} {
		a, _ := day(date)
		z := a.AddDate(0, 0, 1)
		rows := make([]Interval, int(z.Sub(a)/(30*time.Minute)))
		for i := range rows {
			rows[i] = Interval{a.Add(time.Duration(i) * 30 * time.Minute), 1}
		}
		v, e := replayElectricity(rows, a, z, 2, func(time.Time) (float64, error) { return .2, nil })
		if e != nil || math.Abs(v-(2+.2*float64(len(rows)))) > 1e-8 {
			t.Fatal(v, e)
		}
		rows[1] = rows[0]
		if _, e := replayElectricity(rows, a, z, 2, func(time.Time) (float64, error) { return .2, nil }); e == nil {
			t.Fatal("accepted duplicate")
		}
	}
	a, _ := day("2026-01-01")
	z := a.AddDate(0, 2, 0)
	broadband, fee := 60.0, .4
	b, e := addCostCharges(100, a, z, []CostCharge{{Name: "Fibre", Amount: &broadband, Unit: "month", Household: true}, {Name: "Card top-up", Amount: &fee, Unit: "event", Count: 4}, {Name: "Unknown levy", Unit: "day"}})
	if e != nil || b.Complete || b.MandatoryOther != 120 || b.Electricity != 101.6 || len(b.Missing) != 1 {
		t.Fatal(b, e)
	}
}
