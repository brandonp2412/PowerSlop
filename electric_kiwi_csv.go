package main

import (
	"bytes"
	"encoding/csv"
	"errors"
	"maps"
	"strings"
	"time"
)

var utf8BOM = []byte{0xef, 0xbb, 0xbf}

func isElectricKiwiCSV(data []byte) bool {
	head := bytes.TrimSpace(bytes.TrimPrefix(data[:min(100, len(data))], utf8BOM))
	return bytes.HasPrefix(head, []byte(`"id_ek_pricing_plan"`)) || bytes.HasPrefix(head, []byte("id_ek_pricing_plan,"))
}

// electricKiwiBand is one price column of a time-of-use plan and when it applies.
type electricKiwiBand struct {
	column    string // empty for a free period
	schedules []string
}

// The price list names its price columns without saying when they apply. These
// hours are the ones Electric Kiwi publishes, checked 9 December 2026:
// https://www.electrickiwi.co.nz/power, /faqs/power and
// /legal/power/sunday-saver-terms.
var electricKiwiHours = map[string]RawSchedule{
	"peak-am":      {Start: "07:00", End: "09:00", Days: "WD"},
	"peak-pm":      {Start: "17:00", End: "21:00", Days: "WD"},
	"day":          {Start: "09:00", End: "17:00", Days: "WD"},
	"evening":      {Start: "21:00", End: "23:00", Days: "WD"},
	"weekend":      {Start: "07:00", End: "23:00", Days: "WE"},
	"early":        {Start: "00:00", End: "07:00"},
	"late":         {Start: "23:00", End: "24:00"},
	"early-wd":     {Start: "00:00", End: "07:00", Days: "WD"},
	"late-evening": {Start: "21:00", End: "24:00", Days: "WD"},
	"saturday":     {Start: "00:00", End: "24:00", Days: "SAT"},
	"sunday":       {Start: "00:00", End: "24:00", Days: "SUN"},
}

var electricKiwiPlans = map[string][]electricKiwiBand{
	// MoveMaster.
	"MM": {
		{"peak", []string{"peak-am", "peak-pm"}},
		{"off_peak_shoulder", []string{"day", "evening", "weekend"}},
		{"off_peak_night", []string{"early", "late"}},
	},
	// Sunday Saver: Sundays are free for a new customer's first twelve months.
	"SS": {
		{"peak", []string{"peak-am", "peak-pm"}},
		{"off_peak", []string{"early-wd", "day", "late-evening", "saturday"}},
		{"", []string{"sunday"}},
	},
}

// readElectricKiwiCSV reads the price list Electric Kiwi sends while it is
// exempt from EIEP14A. Rates exclude GST. Business ("General") plans are left
// out, as are time-of-use plans whose hours are unknown.
func readElectricKiwiCSV(data []byte) (catalogueRevision, error) {
	v := catalogueRevision{Sender: "ELKI", Owner: "ELKI", Status: "I", Utility: "E"}
	rows, e := csv.NewReader(bytes.NewReader(bytes.TrimPrefix(data, utf8BOM))).ReadAll()
	if e != nil || len(rows) < 2 {
		return v, errors.New("invalid Electric Kiwi file")
	}
	column := map[string]int{}
	for i, name := range rows[0] {
		column[name] = i
	}
	for _, name := range []string{"pricing_plan_name", "pricing_plan_desc", "low_user", "start_date", "close_date", "fixed_charges_value", "variable_charge_flat", "variable_charge_peak", "variable_charge_off_peak", "variable_charge_off_peak_shoulder", "variable_charge_off_peak_night"} {
		if _, ok := column[name]; !ok {
			return v, errors.New("unrecognised Electric Kiwi columns")
		}
	}
	rt := newRetailer("Electric Kiwi")
	rt.Types["daily"] = TariffType{Kind: "F", Unit: "Day"}
	rt.Types["usage"] = TariffType{Kind: "V", Unit: "kWh", Flow: "X"}
	maps.Copy(rt.Schedules, electricKiwiHours)
	for family, bands := range electricKiwiPlans {
		for _, band := range bands {
			rt.Types[family+" "+band.column] = TariffType{Kind: "V", Unit: "kWh", Flow: "X", Schedules: strings.Join(band.schedules, " ")}
		}
	}
	for _, row := range rows[1:] {
		get := func(name string) string { return strings.TrimSpace(row[column[name]]) }
		if started, e := time.Parse("2006-01-02", get("start_date")); e == nil && started.After(v.Run) {
			v.Run = started
		}
		name := strings.Split(get("pricing_plan_name"), " - ")
		if len(name) < 3 {
			continue
		}
		family, network, category := name[0], name[1], name[2]
		title := get("pricing_plan_desc")
		if (network != "VECT" && network != "UNET") || strings.Contains(title, " General") {
			continue
		}
		prices := map[string]bool{}
		for _, kind := range []string{"flat", "peak", "off_peak", "off_peak_shoulder", "off_peak_night"} {
			if price := get("variable_charge_" + kind); price != "" {
				prices[price] = true
			}
		}
		var usage []RawTariff
		region := network + " " + category
		if len(prices) == 1 {
			for price := range prices {
				usage = append(usage, RawTariff{Region: region, Type: "usage", Rate: price})
			}
		} else {
			for _, band := range electricKiwiPlans[family] {
				price := "0"
				if band.column != "" {
					price = get("variable_charge_" + band.column)
				}
				if price == "" {
					usage = nil
					break
				}
				usage = append(usage, RawTariff{Region: region, Type: family + " " + band.column, Rate: price})
			}
		}
		if len(usage) == 0 {
			continue
		}
		if family == "SS" {
			title += " (needs their broadband or mobile; free Sundays for 12 months)"
		}
		rt.Regions[region] = &TariffRegion{Networks: [][]string{{network, "", category, ""}}}
		plan := &RawPlan{Name: title, Start: get("start_date"), Close: get("close_date"), Low: get("low_user"), Customer: "Residential", Attr: "terms"}
		plan.Rates = append(plan.Rates, RawTariff{Region: region, Type: "daily", Rate: get("fixed_charges_value")})
		plan.Rates = append(plan.Rates, usage...)
		rt.Plans = append(rt.Plans, plan)
	}
	if v.Run.IsZero() {
		return v, errors.New("undated Electric Kiwi file")
	}
	v.Retailers = []*RawRetailer{rt}
	return v, nil
}

// readTariffRevision reads any tariff file format a retailer has supplied.
func readTariffRevision(data []byte) (catalogueRevision, error) {
	if isElectricKiwiCSV(data) {
		return readElectricKiwiCSV(data)
	}
	r, e := catalogueHeader(data)
	if e != nil {
		return r, e
	}
	r.Retailers, e = readPublicTariffs(data)
	return r, e
}
