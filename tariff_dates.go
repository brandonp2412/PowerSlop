package main

import (
	"strconv"
	"strings"
	"time"
)

type rateWindow struct{ From, To string }

// publicRateWindows dates each rate of a plan from its TARIFF_START_DATE and
// TARIFF_END_DATE attributes. A version with no end date stops the day before
// the next version of the same region and tariff type starts. A rate tagged
// with two start or end dates cannot be placed, so it stays open and shows as a
// conflict beside any other price.
func publicRateWindows(rt *RawRetailer, plan *RawPlan) []rateWindow {
	out := make([]rateWindow, len(plan.Rates))
	unclear := make([]bool, len(plan.Rates))
	starts := map[string][]string{}
	key := func(t RawTariff) string { return t.Region + "\x00" + t.Type }
	for i, tariff := range plan.Rates {
		var from, to []string
		for _, id := range strings.Fields(tariff.Attr) {
			switch a := rt.Attributes[id]; a.Code {
			case "TARIFF_START_DATE":
				from = append(from, a.Date)
			case "TARIFF_END_DATE":
				to = append(to, a.Date)
			}
		}
		if len(from) > 1 || len(to) > 1 {
			unclear[i] = true
			continue
		}
		if len(from) == 1 {
			out[i].From = from[0]
			starts[key(tariff)] = append(starts[key(tariff)], from[0])
		}
		if len(to) == 1 {
			out[i].To = to[0]
		}
	}
	for i, tariff := range plan.Rates {
		if unclear[i] || out[i].To != "" {
			continue
		}
		next := ""
		for _, s := range starts[key(tariff)] {
			if s > out[i].From && (next == "" || s < next) {
				next = s
			}
		}
		if day, e := time.Parse("2006-01-02", next); e == nil {
			out[i].To = day.AddDate(0, 0, -1).Format("2006-01-02")
		}
	}
	return out
}

// within narrows a plan's dates to those of one of its rates.
func (w rateWindow) within(start, end string) (string, string) {
	if w.To != "" && (end == "" || w.To < end) {
		end = w.To
	}
	return max(start, w.From), end
}

func publicDiscounted(rt *RawRetailer, tariff RawTariff) bool {
	for _, id := range strings.Fields(tariff.Attr) {
		if strings.HasPrefix(rt.Attributes[id].Code, "DISCOUNT_") {
			return true
		}
	}
	return false
}

// publicHasDiscountOption reports whether a plan prices usage both with and
// without a conditional discount.
func publicHasDiscountOption(rt *RawRetailer, plan *RawPlan) bool {
	var with, without bool
	for _, tariff := range plan.Rates {
		if typ := rt.Types[tariff.Type]; typ.Kind == "V" && typ.Flow != "I" {
			if publicDiscounted(rt, tariff) {
				with = true
			} else {
				without = true
			}
		}
	}
	return with && without
}

// publicBeyondHousehold reports a rate for a supply larger than a home's.
func publicBeyondHousehold(rt *RawRetailer, tariff RawTariff) bool {
	for _, id := range strings.Fields(tariff.Attr) {
		a := rt.Attributes[id]
		if size, e := strconv.ParseFloat(a.Number, 64); e == nil && a.Code == "KVA_MIN" && size > 15 {
			return true
		}
	}
	return false
}
