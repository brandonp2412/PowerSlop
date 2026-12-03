package main

import (
	"math"
	"testing"
	"time"
)

func TestComparisonWindowAndAnnualReplay(t *testing.T) {
	now, _ := day("2026-12-02")
	a, z := comparisonWindow(now)
	if a.Format("2006-01-02") != "2025-12-01" || z.Format("2006-01-02") != "2026-12-01" {
		t.Fatal(a, z)
	}
	for _, year := range []string{"2024-01-01", "2025-01-01"} {
		a, _ := day(year)
		z := a.AddDate(1, 0, 0)
		n := int(z.Sub(a) / (30 * time.Minute))
		rows := make([]Interval, n)
		for i := range rows {
			rows[i] = Interval{a.Add(time.Duration(i) * 30 * time.Minute), 1}
		}
		flat := 0.2
		q, e := replay(Plan{Flat: &flat, Daily: 2, AnnualCredit: 5, FirstYearCredit: 10}, rows, a, z)
		days := 365
		if a.Year() == 2024 {
			days = 366
		}
		expected := float64(n)*flat + 2*float64(days) - 5
		if e != nil || math.Abs(q.Cost-expected) > 1e-6 || math.Abs(q.FirstYear-(expected-10)) > 1e-6 {
			t.Fatal(q, e, expected)
		}
	}
}
