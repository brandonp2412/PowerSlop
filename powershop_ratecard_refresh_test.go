package main

import (
	"fmt"
	"math"
	"strings"
	"testing"
	"time"
)

func TestParsePowershopCard(t *testing.T) {
	lines := []string{
		"Auckland North And West 1 April 2026",
		"Rates include government levies and GST. Powershop Classic Get Shifty",
		"Special rates are the rates you effectively pay if you buy your monthly Staying Power and all the monthly Specials",
		"standard 20% Staying Power discount",
	}
	for _, section := range cardSections {
		lines = append(lines, section, "Daily charge (cents per day) 300.00",
			"Rate (cents per kWh) Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec")
		for _, connection := range []string{"Uncontrolled", "Controlled"} {
			for _, band := range cardBands {
				value := "20.00"
				if band == "Peak" {
					value = "40.00"
				}
				lines = append(lines, fmt.Sprintf("%s connections - %s%s", connection, band, strings.Repeat(" "+value, 13)))
			}
		}
	}
	text := strings.Join(lines, "\n")
	card, err := parsePowershopCard(text)
	if err != nil {
		t.Fatal(err)
	}
	plan := card.Plans[cardSections[3]]
	if plan.Daily != 3 || len(plan.Rates["Peak"]) != 12 || plan.Rates["Peak"][11] != .4 ||
		plan.Rates["Off Peak"][11] != .2 || card.SpecialDiscountAssumption != 20 {
		t.Fatal("incorrect parsed monthly rates")
	}
	for _, bad := range []string{
		strings.Replace(text, "government levies and GST", "GST", 1),
		strings.Replace(text, "Jan Feb Mar", "Feb Jan Mar", 1),
		strings.Replace(text, "Controlled connections - Peak 40.00", "Controlled connections - Peak 45.00", 1),
	} {
		if _, err := parsePowershopCard(bad); err == nil {
			t.Fatal("invalid ratecard accepted")
		}
	}
	var rows []Interval
	for _, hour := range []int{6, 7, 11, 17, 21} {
		rows = append(rows, Interval{time.Date(2026, 7, 6, hour, 0, 0, 0, nz), 1})
	}
	rows = append(rows, Interval{time.Date(2026, 7, 11, 8, 0, 0, 0, nz), 1})
	usage, _ := cardUsage(plan, rows)
	if math.Abs(usage-1.6) > 1e-10 {
		t.Fatalf("peak boundaries calculated %f", usage)
	}
}

func TestPowershopCardDSTDays(t *testing.T) {
	for date, hours := range map[string]int{"2026-04-05": 25, "2026-09-27": 23} {
		start, err := day(date)
		if err != nil {
			t.Fatal(err)
		}
		var rows []Interval
		for i := 0; i < hours*2; i++ {
			rows = append(rows, Interval{start.Add(time.Duration(i) * 30 * time.Minute), 1})
		}
		days, err := cardDays(rows)
		if err != nil || len(days[start]) != hours*2 {
			t.Fatalf("expected %d half-hours on %s, got %d: %v", hours*2, date, len(days[start]), err)
		}
		days, err = cardDays(rows[1:])
		if err != nil || len(days) != 0 {
			t.Fatalf("incomplete DST day accepted on %s", date)
		}
	}
}
