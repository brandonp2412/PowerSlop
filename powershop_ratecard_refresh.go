package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

var cardSections = []string{"Low User, Special Rates", "Low User, Standard Power Rates", "Standard User, Special Rates", "Standard User, Standard Power Rates"}

var cardBands = []string{"Peak", "Off Peak", "Anytime"}

var (
	cardRegion     = regexp.MustCompile(`(?im)^\s*Auckland North And West\s+(\d+ [A-Za-z]+ \d{4})\s*$`)
	cardConditions = regexp.MustCompile(`(?i)Special rates are the rates you effectively pay if you buy your monthly Staying Power and all the monthly Specials`)
	cardDiscount   = regexp.MustCompile(`standard (\d+)% Staying Power discount`)
	cardSection    = regexp.MustCompile(`(?m)^\s*(Low User|Standard User)\*?, (Special Rates|Standard Power Rates)\**[ \t]*$`)
	cardDaily      = regexp.MustCompile(`(?m)^\s*Daily charge \(cents per day\)\s+(\d+\.\d{2})[ \t]*$`)
	cardMonths     = regexp.MustCompile(`Rate \(cents per kWh\)\s+Jan\s+Feb\s+Mar\s+Apr\s+May\s+Jun\s+Jul\s+Aug\s+Sep\s+Oct\s+Nov\s+Dec`)
)

func parsePowershopCard(text string) (powershopRatecard, error) {
	var card powershopRatecard
	region, discount := cardRegion.FindStringSubmatch(text), cardDiscount.FindStringSubmatch(text)
	if region == nil || discount == nil || !cardConditions.MatchString(strings.Join(strings.Fields(text), " ")) ||
		!strings.Contains(text, "Rates include government levies and GST.") || !strings.Contains(text, "Powershop Classic") ||
		!strings.Contains(text, "Get Shifty") {
		return card, fmt.Errorf("missing ratecard region, tax, plan, or discount evidence")
	}
	effective, err := time.Parse("2 January 2006", region[1])
	if err != nil {
		return card, err
	}
	card.SpecialDiscountAssumption, err = strconv.Atoi(discount[1])
	if err != nil || card.SpecialDiscountAssumption > 100 {
		return card, fmt.Errorf("invalid ratecard discount")
	}
	card.Effective, card.Region = effective.Format(time.DateOnly), "Auckland North and West"
	card.GSTInclusive, card.LeviesIncluded = true, true
	card.Plans = make(map[string]powershopCardPlan)
	sections := cardSection.FindAllStringSubmatchIndex(text, -1)
	if len(sections) != len(cardSections) {
		return card, fmt.Errorf("missing ratecard sections")
	}
	for i, section := range sections {
		name := text[section[2]:section[3]] + ", " + text[section[4]:section[5]]
		if name != cardSections[i] {
			return card, fmt.Errorf("reordered ratecard sections")
		}
		end := len(text)
		if i+1 < len(sections) {
			end = sections[i+1][0]
		}
		part := text[section[1]:end]
		daily := cardDaily.FindAllStringSubmatch(part, -1)
		if len(daily) != 1 || !cardMonths.MatchString(part) {
			return card, fmt.Errorf("missing ratecard daily charge or monthly columns")
		}
		charge, err := strconv.ParseFloat(daily[0][1], 64)
		if err != nil {
			return card, err
		}
		plan := powershopCardPlan{Daily: charge / 100, Rates: make(map[string][]float64)}
		for _, band := range cardBands {
			var prev []string
			for _, connection := range []string{"Uncontrolled", "Controlled"} {
				row := regexp.MustCompile(`(?m)^\s*` + connection + ` connections - ` + band + `[ \t]+((?:\d+\.\d{2}[ \t]+){12}\d+\.\d{2})[ \t]*$`)
				matches := row.FindAllStringSubmatch(part, -1)
				if len(matches) != 1 {
					return card, fmt.Errorf("missing or ambiguous ratecard row")
				}
				values := strings.Fields(matches[0][1])[:12]
				if prev != nil && !slices.Equal(prev, values) {
					return card, fmt.Errorf("register-specific pricing requires register-level data")
				}
				prev = values
			}
			for _, value := range prev {
				rate, err := strconv.ParseFloat(value, 64)
				if err != nil {
					return card, err
				}
				plan.Rates[band] = append(plan.Rates[band], rate/100)
			}
		}
		card.Plans[name] = plan
	}
	return card, nil
}

type cardTimeslot struct {
	Weekdays, Weekends, Saturdays, Sundays bool
	ActiveFrom, ActiveTo, Timeslot         string
	Season                                 struct{ Name string }
}

type cardHistory struct {
	accountHistory
	Agreements []struct {
		MarketIdentifier string
		NetworkHistory   struct {
			Edges []struct {
				Node struct{ Distributor struct{ Code string } }
			}
		}
		ActiveAgreement struct {
			DisplayName, ValidFrom, ValidTo string
			Rates                           []struct{ BandCategory, FormattedRateIncludingTax string }
			TimeOfUseSchemes                []struct{ Timeslots []cardTimeslot }
		}
	}
}

func cardMatches(history cardHistory, household Household, card powershopRatecard) bool {
	if !history.PropertyMatchedByICP || !strings.EqualFold(household.CurrentRetailer, "powershop") || len(history.Agreements) != 1 {
		return false
	}
	point := history.Agreements[0]
	if point.MarketIdentifier != household.ICP || len(point.NetworkHistory.Edges) != 1 || point.NetworkHistory.Edges[0].Node.Distributor.Code != "UNET" {
		return false
	}
	a := point.ActiveAgreement
	if a.DisplayName != "Get Shifty Standard" || a.ValidFrom != card.Effective || a.ValidTo != "" || len(a.TimeOfUseSchemes) != 1 {
		return false
	}
	var standing int
	for _, rate := range a.Rates {
		if rate.BandCategory == "STANDING_CHARGE" {
			standing++
			price, err := strconv.ParseFloat(strings.TrimLeft(rate.FormattedRateIncludingTax, "$"), 64)
			if err != nil || price != card.Plans[cardSections[3]].Daily {
				return false
			}
		}
	}
	expected := map[string]bool{
		"00:00:00/07:00:00/WDDOPK16": true, "07:00:00/11:00:00/WDDPK8": true,
		"11:00:00/17:00:00/WDDOPK16": true, "17:00:00/21:00:00/WDDPK8": true,
		"21:00:00/00:00:00/WDDOPK16": true, "00:00:00/00:00:00/WE24": false,
	}
	for _, slot := range a.TimeOfUseSchemes[0].Timeslots {
		key := slot.ActiveFrom + "/" + slot.ActiveTo + "/" + slot.Timeslot
		weekday, ok := expected[key]
		if !ok || slot.Season.Name != "All year" || slot.Saturdays || slot.Sundays || slot.Weekdays != weekday || slot.Weekends == weekday {
			return false
		}
		delete(expected, key)
	}
	return standing == 1 && len(expected) == 0
}

func cardDays(rows []Interval) (map[time.Time][]Interval, error) {
	days := make(map[time.Time][]Interval)
	seen := make(map[time.Time]bool)
	for _, row := range rows {
		at := row.At.UTC()
		if seen[at] || !at.Truncate(30*time.Minute).Equal(at) || !validMarketAmount(row.KWh) {
			return nil, fmt.Errorf("invalid or duplicate half-hour")
		}
		seen[at] = true
		y, m, d := at.In(nz).Date()
		start := time.Date(y, m, d, 0, 0, 0, 0, nz)
		days[start] = append(days[start], row)
	}
	for start, readings := range days {
		if len(readings) != int(start.AddDate(0, 0, 1).Sub(start)/(30*time.Minute)) {
			delete(days, start)
		}
	}
	return days, nil
}

func cardUsage(plan powershopCardPlan, rows []Interval) (amount, kwh float64) {
	for _, row := range rows {
		t := row.At.In(nz)
		band := "Off Peak"
		if t.Weekday() >= time.Monday && t.Weekday() <= time.Friday && ((t.Hour() >= 7 && t.Hour() < 11) || (t.Hour() >= 17 && t.Hour() < 21)) {
			band = "Peak"
		}
		amount += row.KWh * plan.Rates[band][t.Month()-1]
		kwh += row.KWh
	}
	return amount, kwh
}

func reconcilePowershopCard(card *powershopRatecard, history cardHistory, household Household, rows []Interval) error {
	if !cardMatches(history, household, *card) {
		return fmt.Errorf("ratecard does not match authenticated active plan, network and schedule")
	}
	days, err := cardDays(rows)
	if err != nil {
		return err
	}
	effective, err := day(card.Effective)
	if err != nil {
		return err
	}
	standard, special := card.Plans[cardSections[3]], card.Plans[cardSections[2]]
	audit, used := &card.Audit, make(map[time.Time]bool)
	for _, bill := range history.Bills {
		for _, edge := range bill.Transactions.Edges {
			node := edge.Node
			c := node.Consumption
			if c == nil || !strings.EqualFold(c.Unit, "kwh") {
				continue
			}
			start, firstErr := day(c.StartDate)
			end, lastErr := day(c.EndDate)
			if firstErr != nil || lastErr != nil {
				return fmt.Errorf("invalid invoice segment dates")
			}
			if start.Before(effective) {
				continue
			}
			var period []time.Time
			for d := start; !d.After(end) && days[d] != nil; d = d.AddDate(0, 0, 1) {
				period = append(period, d)
			}
			if len(period) == 0 || !period[len(period)-1].Equal(end) {
				audit.InvoiceWithheld++
				continue
			}
			var usage, quantity float64
			for _, date := range period {
				if used[date] {
					return fmt.Errorf("overlapping invoice segments")
				}
				used[date] = true
				cost, kwh := cardUsage(standard, days[date])
				usage += cost
				quantity += kwh
			}
			billedQuantity, err := strconv.ParseFloat(c.Quantity, 64)
			if err != nil || !finite(billedQuantity) || math.Abs(quantity-billedQuantity) > .02+1e-10 {
				return fmt.Errorf("invoice consumption does not reconcile")
			}
			if node.Amounts.GrossDetails.AmountAsISO20022.Currency != "NZD" {
				return fmt.Errorf("invalid invoice charge currency")
			}
			fixed := standard.Daily * float64(len(period))
			billedUsage, billedFixed := float64(c.UsageCost)/100, float64(c.SupplyCharge)/100
			delta := math.Abs(usage - billedUsage)
			if delta > .005+1e-10 || math.Abs(fixed-billedFixed) > .005+1e-10 {
				return fmt.Errorf("invoice charges do not reconcile")
			}
			audit.InvoiceMatched++
			audit.MaxUsageDeltaNZD = max(audit.MaxUsageDeltaNZD, min(delta, .005))
			audit.BilledGrossNZD += billedUsage + billedFixed
			audit.RepricedGrossNZD += usage + fixed
		}
	}
	if audit.InvoiceMatched == 0 {
		return fmt.Errorf("no matched invoice segments")
	}
	var first, last time.Time
	for date := range days {
		if first.IsZero() || date.Before(first) {
			first = date
		}
		if date.After(last) {
			last = date
		}
	}
	for d := first; !d.After(last); d = d.AddDate(0, 0, 1) {
		if days[d] == nil {
			return fmt.Errorf("missing internal meter days")
		}
		cost, kwh := cardUsage(standard, days[d])
		discounted, _ := cardUsage(special, days[d])
		audit.ObservedDays++
		audit.ObservedKWh += kwh
		audit.StandardNZD += cost + standard.Daily
		audit.ConditionalSpecialNZD += discounted + special.Daily
	}
	audit.ObservedStart, audit.ObservedEnd = first.Format(time.DateOnly), last.Format(time.DateOnly)
	return nil
}

func refreshPowershopCard(root, source string) error {
	pdf, err := io.ReadAll(io.LimitReader(os.Stdin, 5_000_001))
	if err != nil || len(pdf) > 5_000_000 {
		return fmt.Errorf("invalid ratecard PDF")
	}
	text, err := pdfText(pdf, "-layout")
	if err != nil {
		return err
	}
	text = strings.TrimSuffix(text, "\f")
	if strings.ContainsRune(text, '\f') {
		return fmt.Errorf("unexpected ratecard page count")
	}
	card, err := parsePowershopCard(text)
	if err != nil {
		return err
	}
	manifestPath := meterManifestPath()
	if manifestPath == "" {
		return fmt.Errorf("meter manifest path unavailable")
	}
	private := filepath.Dir(manifestPath)
	var history cardHistory
	if err := readJSONFile(filepath.Join(private, "powershop-account-history.json"), &history); err != nil {
		return err
	}
	var manifest struct {
		RefreshedAt string
		ICPMatched  bool
		Intervals   int
	}
	if err := readJSONFile(manifestPath, &manifest); err != nil {
		return err
	}
	now := time.Now()
	refreshed, err := time.Parse(time.RFC3339Nano, history.RefreshedAt)
	if err != nil || !manifest.ICPMatched || manifest.RefreshedAt != history.RefreshedAt || refreshed.After(now) || now.Sub(refreshed) > 7*24*time.Hour {
		return fmt.Errorf("meter and account evidence mismatch")
	}
	household, err := loadHousehold(root)
	if err != nil {
		return err
	}
	rows, err := readMeterCSV(filepath.Join(private, "powershop-half-hour.csv"))
	if err != nil {
		return err
	}
	if len(rows) != manifest.Intervals {
		return fmt.Errorf("meter CSV does not match manifest")
	}
	if err := reconcilePowershopCard(&card, history, household, rows); err != nil {
		return err
	}
	card.AccountVerifiedAt, card.Source, card.VerifiedOn = history.RefreshedAt, source, now.In(nz).Format(time.DateOnly)
	card.SHA256 = fmt.Sprintf("%x", sha256.Sum256(pdf))
	card.ICPHash = fmt.Sprintf("%x", sha256.Sum256([]byte(household.ICP)))
	out, err := json.MarshalIndent(card, "", "  ")
	if err != nil {
		return err
	}
	if err := writePrivateAtomic(filepath.Join(root, "data", "powershop-ratecard.json"), append(out, '\n')); err != nil {
		return err
	}
	fmt.Printf("Powershop ratecard: %d invoice segments matched\n", card.Audit.InvoiceMatched)
	return nil
}
