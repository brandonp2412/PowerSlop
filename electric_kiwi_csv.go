package main

import (
	"bytes"
	"encoding/csv"
	"errors"
	"strings"
	"time"
)

var utf8BOM = []byte{0xef, 0xbb, 0xbf}

func isElectricKiwiCSV(data []byte) bool {
	head := bytes.TrimSpace(bytes.TrimPrefix(data[:min(100, len(data))], utf8BOM))
	return bytes.HasPrefix(head, []byte(`"id_ek_pricing_plan"`)) || bytes.HasPrefix(head, []byte("id_ek_pricing_plan,"))
}

// readElectricKiwiCSV reads the price list Electric Kiwi sends while it is
// exempt from EIEP14A. Rates exclude GST. The file names peak, off-peak,
// shoulder and night prices without saying when they apply, so only plans with
// a single usage price are read.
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
	for _, row := range rows[1:] {
		get := func(name string) string { return strings.TrimSpace(row[column[name]]) }
		if started, e := time.Parse("2006-01-02", get("start_date")); e == nil && started.After(v.Run) {
			v.Run = started
		}
		name := strings.Split(get("pricing_plan_name"), " - ")
		if len(name) < 3 {
			continue
		}
		network, category := name[1], name[2]
		prices := map[string]bool{}
		for _, kind := range []string{"flat", "peak", "off_peak", "off_peak_shoulder", "off_peak_night"} {
			if price := get("variable_charge_" + kind); price != "" {
				prices[price] = true
			}
		}
		if (network != "VECT" && network != "UNET") || len(prices) != 1 {
			continue
		}
		region := network + " " + category
		rt.Regions[region] = &TariffRegion{Networks: [][]string{{network, "", category, ""}}}
		plan := &RawPlan{Name: get("pricing_plan_desc"), Start: get("start_date"), Close: get("close_date"), Low: get("low_user"), Customer: "Residential", Attr: "terms"}
		plan.Rates = append(plan.Rates, RawTariff{Region: region, Type: "daily", Rate: get("fixed_charges_value")})
		for price := range prices {
			plan.Rates = append(plan.Rates, RawTariff{Region: region, Type: "usage", Rate: price})
		}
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
