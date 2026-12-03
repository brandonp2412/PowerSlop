package main

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Estimate the cost of past imports using current charges. Retail fees include
// GST. Network and market energy charges exclude GST. Every half-hour needs an
// exact price, so the replay uses no forecasts or synthetic intervals.
type WholesaleReplayRates struct {
	NetworkDaily, NetworkPeak, NetworkOffPeak, LossFactor                 float64
	RetailDaily, RetailPerKWh, TransmissionPerKWh, MeterDaily, LevyPerKWh float64
	Monthly, PaymentPerMonth, Upfront                                     float64
}

type WholesaleReplayTotal struct {
	Energy, Network, Transmission, Meter, Levy, Retail, Recurring, Upfront float64
}

func (t WholesaleReplayTotal) Ongoing() float64 {
	return t.Energy + t.Network + t.Transmission + t.Meter + t.Levy + t.Retail + t.Recurring
}

func (t WholesaleReplayTotal) FirstYear() float64 { return t.Ongoing() + t.Upfront }

type WholesalePrice struct {
	TradingPeriod          int
	DollarsPerMegawattHour float64
}

type WholesaleDay struct {
	Date   string
	Prices []WholesalePrice
}

type WholesaleHistory struct {
	POC, Start, End, Source string
	Days                    []WholesaleDay
}

func vectorPeak(t time.Time) bool {
	t = t.In(nz)
	m, h := t.Month(), t.Hour()
	return (m >= time.June && m <= time.August && h >= 7 && h < 11) || (m >= time.May && m <= time.September && h >= 17 && h < 22)
}

func wholesaleReplay(r *WholesaleReplayRates, readings []Interval, history WholesaleHistory, poc string, start, end time.Time) (WholesaleReplayTotal, error) {
	var t WholesaleReplayTotal
	if r == nil || poc == "" || history.POC != poc || !start.Before(end) || start.In(nz).Hour() != 0 || start.In(nz).Minute() != 0 || end.In(nz).Hour() != 0 || end.In(nz).Minute() != 0 {
		return t, errors.New("missing reviewed wholesale inputs or invalid period")
	}
	// Explicit zero is valid, but callers must only construct this type from reviewed complete components.
	for _, v := range []float64{r.NetworkDaily, r.NetworkPeak, r.NetworkOffPeak, r.LossFactor, r.RetailDaily, r.RetailPerKWh, r.TransmissionPerKWh, r.MeterDaily, r.LevyPerKWh, r.Monthly, r.PaymentPerMonth, r.Upfront} {
		if !finite(v) || v < 0 {
			return t, errors.New("invalid charge")
		}
	}
	if r.LossFactor < 1 {
		return t, errors.New("invalid loss factor")
	}
	if len(readings) != int(end.Sub(start)/(30*time.Minute)) {
		return t, errors.New("incomplete actual meter history")
	}
	prices := map[int64]float64{}
	dates := map[string]bool{}
	for _, d := range history.Days {
		a, e := day(d.Date)
		if e != nil || dates[d.Date] {
			return t, errors.New("duplicate or invalid price date")
		}
		dates[d.Date] = true
		n := int(a.AddDate(0, 0, 1).Sub(a) / (30 * time.Minute))
		if len(d.Prices) != n {
			return t, errors.New("incomplete settled price day")
		}
		for _, p := range d.Prices {
			if p.TradingPeriod < 1 || p.TradingPeriod > n || !finite(p.DollarsPerMegawattHour) {
				return t, errors.New("invalid settled price")
			}
			ts := a.Add(time.Duration(p.TradingPeriod-1) * 30 * time.Minute).Unix()
			if _, ok := prices[ts]; ok {
				return t, errors.New("duplicate settled price")
			}
			prices[ts] = p.DollarsPerMegawattHour
		}
	}
	for i, v := range readings {
		expected := start.Add(time.Duration(i) * 30 * time.Minute)
		if !v.At.Equal(expected) || !finite(v.KWh) || v.KWh < 0 {
			return WholesaleReplayTotal{}, errors.New("invalid or non-contiguous actual import readings")
		}
		p, ok := prices[expected.Unix()]
		if !ok {
			return WholesaleReplayTotal{}, fmt.Errorf("missing settled price for %s", expected.Format(time.RFC3339))
		}
		// Apply the loss factor only to wholesale energy. Vector measures distribution at the customer meter.
		t.Energy += v.KWh * p / 1000 * r.LossFactor * 1.15
		networkRate := r.NetworkOffPeak
		if vectorPeak(expected) {
			networkRate = r.NetworkPeak
		}
		t.Network += v.KWh * networkRate * 1.15
		t.Transmission += v.KWh * r.TransmissionPerKWh
		t.Retail += v.KWh * r.RetailPerKWh
		t.Levy += v.KWh * r.LevyPerKWh
	}
	days := 0
	for d := start; d.Before(end); d = d.AddDate(0, 0, 1) {
		days++
	}
	t.Network += float64(days) * r.NetworkDaily * 1.15
	t.Meter = float64(days) * r.MeterDaily
	t.Retail += float64(days) * r.RetailDaily
	// Spread monthly subscriptions by the observed share of each local calendar
	// month. Full months receive the full fee; partial observed months are not
	// treated as free months or extrapolated to a year.
	for d := start; d.Before(end); {
		monthEnd := time.Date(d.In(nz).Year(), d.In(nz).Month()+1, 1, 0, 0, 0, 0, nz)
		segmentEnd := minTime(monthEnd, end)
		calendarStart := time.Date(d.In(nz).Year(), d.In(nz).Month(), 1, 0, 0, 0, 0, nz)
		calendarDays, observedDays := 0, 0
		for date := calendarStart; date.Before(monthEnd); date = date.AddDate(0, 0, 1) {
			calendarDays++
		}
		for date := d; date.Before(segmentEnd); date = date.AddDate(0, 0, 1) {
			observedDays++
		}
		if calendarDays <= 0 || observedDays <= 0 {
			return WholesaleReplayTotal{}, errors.New("invalid observed monthly fee period")
		}
		t.Recurring += float64(observedDays) / float64(calendarDays) * (r.Monthly + r.PaymentPerMonth)
		d = segmentEnd
	}
	t.Upfront = r.Upfront
	return t, nil
}

func minTime(a, b time.Time) time.Time {
	if a.Before(b) {
		return a
	}
	return b
}

// Assemble only explicitly published Ecosmart fees for the current network and
// user class. This is an import-only counterfactual, never a verified offer.
func ecosystemReplayRates(m wholesaleMarket) (*WholesaleReplayRates, error) {
	if m.Connection == nil || m.Distribution == nil || m.Connection.PriceCategory != m.Distribution.Category || len(m.Connection.PriceCategory) != 5 {
		return nil, errors.New("missing matched distribution")
	}
	cat := m.Connection.PriceCategory
	if cat[3] != 'S' && cat[3] != 'L' {
		return nil, errors.New("unknown user category")
	}
	user := "Standard User"
	if cat[3] == 'L' {
		user = "Low User"
	}
	for _, c := range m.Catalogues {
		if c.Retailer != "Ecosmart" || c.Status != "Not ranked" {
			continue
		}
		fees := map[string]wholesaleFee{}
		for _, f := range c.Fees {
			if _, ok := fees[f.Label]; ok {
				return nil, errors.New("duplicate fee")
			}
			fees[f.Label] = f
		}
		r := &WholesaleReplayRates{NetworkDaily: m.Distribution.Daily, NetworkPeak: m.Distribution.Peak, NetworkOffPeak: m.Distribution.OffPeak, LossFactor: m.Distribution.LossFactor}
		for _, x := range []struct {
			label, unit string
			dest        *float64
		}{
			{user + " — service fee", "kWh", &r.RetailPerKWh},
			{user + " — daily charge", "day", &r.RetailDaily},
			{"Metering", "day", &r.MeterDaily},
			{"Regulatory levies", "kWh", &r.LevyPerKWh},
			{"Network transmission — " + m.Connection.Network, "kWh", &r.TransmissionPerKWh},
		} {
			f, ok := fees[x.label]
			if !ok || f.Unit != x.unit || !finite(f.Amount) || f.Amount < 0 {
				return nil, errors.New("missing published charge: " + x.label)
			}
			*x.dest = f.Amount
		}
		return r, nil
	}
	return nil, errors.New("current Ecosmart rates unavailable")
}

// Compare the historical wholesale replay with retail tariffs. The replay
// does not give a fixed forward price.
type wholesaleEstimate struct {
	Cost                                    publishedCost
	KnownMonthly, EstimatedMonthly, Upfront float64
	Months                                  int
	Sensitivity                             string
}

type publicScrapingAEntry struct {
	Status        string         `json:"status"`
	Sources       []string       `json:"sources"`
	Fees          []wholesaleFee `json:"fees"`
	BillingSource string         `json:"billing_source"`
}

func powerHubCatalogue(root string, market wholesaleMarket) (wholesaleCatalogue, bool, error) {
	for _, c := range market.Catalogues {
		if canonicalRetailer(c.Retailer) == "powerhub" && c.Status == "Not ranked" && len(c.Fees) > 0 && strings.HasPrefix(c.Source, "https://www.powerhubgroup.com/") && strings.HasPrefix(c.BillingSource, "https://www.powerhubgroup.com/") {
			return c, true, nil
		}
	}
	// The assigned public scraper is the newer authoritative fee source when
	// the wholesale catalogue refresh failed. Never revive stale fees from an
	// older refresh record.
	raw, err := os.ReadFile(filepath.Join(root, "public-scraping-a.json"))
	if os.IsNotExist(err) {
		return wholesaleCatalogue{}, false, nil
	}
	if err != nil {
		return wholesaleCatalogue{}, false, err
	}
	var all map[string]json.RawMessage
	if err = json.Unmarshal(raw, &all); err != nil {
		return wholesaleCatalogue{}, false, err
	}
	var entry publicScrapingAEntry
	message, ok := all["PowerHub"]
	if ok {
		err = json.Unmarshal(message, &entry)
	}
	if err != nil {
		return wholesaleCatalogue{}, false, err
	}
	if !ok || entry.Status != "scraped" || len(entry.Sources) == 0 || len(entry.Fees) == 0 || !strings.HasPrefix(entry.BillingSource, "https://www.powerhubgroup.com/") {
		return wholesaleCatalogue{}, false, nil
	}
	for _, source := range entry.Sources {
		if strings.HasPrefix(source, "https://www.powerhubgroup.com/") {
			return wholesaleCatalogue{Retailer: "PowerHub", Source: source, Status: "Not ranked", Fees: entry.Fees, BillingSource: entry.BillingSource}, true, nil
		}
	}
	return wholesaleCatalogue{}, false, nil
}

func powerEdgePublicEvidence(root string) (string, float64, bool, error) {
	raw, err := os.ReadFile(filepath.Join(root, "public-scraping-a.json"))
	if os.IsNotExist(err) {
		return "", 0, false, nil
	}
	if err != nil {
		return "", 0, false, err
	}
	var all map[string]struct {
		Status          string   `json:"status"`
		Sources         []string `json:"sources"`
		CapturedAt      string   `json:"captured_at"`
		EALevyReference struct {
			TypicalMonthly float64 `json:"typical_monthly_nzd"`
		} `json:"ea_levy_reference"`
	}
	if err = json.Unmarshal(raw, &all); err != nil {
		return "", 0, false, err
	}
	e := all["Power Edge"]
	checked, err := time.Parse(time.RFC3339, e.CapturedAt)
	if err != nil || checked.After(time.Now().Add(5*time.Minute)) || time.Since(checked) > 72*time.Hour || e.Status != "scraped" || !hasPublicSource(e.Sources, "https://poweredge.nz/tc/") || !hasPublicSource(e.Sources, "https://poweredge.nz/fees/") || !hasPublicSource(e.Sources, "https://poweredge.nz/faq/") {
		return "", 0, false, nil
	}
	levy := e.EALevyReference.TypicalMonthly
	if levy != 0 && (!finite(levy) || levy < 0) {
		return "", 0, false, errors.New("invalid Power Edge public EA levy estimate")
	}
	return "https://poweredge.nz/tc/", levy, true, nil
}

func hasPublicSource(sources []string, wanted string) bool {
	for _, source := range sources {
		if source == wanted {
			return true
		}
	}
	return false
}

func wholesaleInputs(root, icp string) (*wholesaleMarket, *WholesaleHistory, *WholesaleReplayRates, map[string]wholesaleFee, string, error) {
	var m wholesaleMarket
	ok, err := readOptionalJSON(root, "wholesale-six-market.json", &m)
	if err != nil || !ok {
		return nil, nil, nil, nil, "", err
	}
	now := time.Now().In(nz)
	checked, err := day(m.VerifiedOn)
	if err != nil || checked.After(now) || now.Sub(checked) > 72*time.Hour || m.InputError != "" || m.Connection == nil || m.Distribution == nil || m.ICPHash != fmt.Sprintf("%x", sha256.Sum256([]byte(icp))) || m.Connection.POC == "" || m.Distribution.Category != m.Connection.PriceCategory || m.Distribution.LossFactor < 1 {
		return nil, nil, nil, nil, "", nil
	}
	if !strings.HasPrefix(m.Distribution.Source, "https://") || !strings.Contains(m.Distribution.Source, "vector.co.nz") {
		return nil, nil, nil, nil, "", nil
	}
	var history WholesaleHistory
	ok, err = readOptionalJSON(root, "wholesale-final/history-"+m.Connection.POC+".json", &history)
	if err != nil || !ok {
		return nil, nil, nil, nil, "", err
	}
	if history.POC != m.Connection.POC || !strings.HasPrefix(history.Source, "https://www.emi.govt.nz/") && !strings.HasPrefix(history.Source, "https://www.emi.ea.govt.nz/") {
		return nil, nil, nil, nil, "", nil
	}
	base := &WholesaleReplayRates{NetworkDaily: m.Distribution.Daily, NetworkPeak: m.Distribution.Peak, NetworkOffPeak: m.Distribution.OffPeak, LossFactor: m.Distribution.LossFactor}
	fees := map[string]wholesaleFee{}
	ecosmartSource := ""
	for _, c := range m.Catalogues {
		if canonicalRetailer(c.Retailer) != "ecosmart" {
			continue
		}
		if !strings.HasPrefix(c.Source, "https://") {
			return nil, nil, nil, nil, "", nil
		}
		ecosmartSource = c.Source
		for _, f := range c.Fees {
			if _, exists := fees[f.Label]; exists {
				return nil, nil, nil, nil, "", errors.New("duplicate proxy fee")
			}
			fees[f.Label] = f
		}
	}
	if ecosmartSource == "" {
		return nil, nil, nil, nil, "", nil
	}
	return &m, &history, base, fees, ecosmartSource, nil
}

func exactFee(fees map[string]wholesaleFee, label, unit string) (float64, error) {
	f, ok := fees[label]
	if !ok || f.Unit != unit || !validMarketAmount(f.Amount) {
		return 0, errors.New("missing published fee: " + label)
	}
	return f.Amount, nil
}

func tensorSpotFeeProxy(root, icp string) (float64, string, bool, error) {
	var direct DirectMarket
	ok, err := readOptionalJSON(root, "direct-market.json", &direct)
	if err != nil || !ok {
		return 0, "", false, err
	}
	verified, err := day(direct.VerifiedOn)
	now := time.Now().In(nz)
	if err != nil || direct.Region != "Auckland" || direct.ICPHash != fmt.Sprintf("%x", sha256.Sum256([]byte(icp))) || verified.After(now) || now.Sub(verified) > 31*24*time.Hour {
		return 0, "", false, nil
	}
	for _, c := range direct.Catalogues {
		if canonicalRetailer(c.Retailer) != "simply energy" {
			continue
		}
		for _, component := range c.Components {
			if component.Label == "Spot fee" && component.Unit == "kWh" && validMarketAmount(component.Amount) && strings.HasPrefix(component.Source, "https://simplyenergy.co.nz/") {
				return component.Amount, component.Source, true, nil
			}
		}
	}
	return 0, "", false, nil
}

func replayMonthlyAverage(rates *WholesaleReplayRates, history *WholesaleHistory, poc string, months []observedMonth) (float64, int, error) {
	total, count := 0.0, 0
	for _, month := range months {
		if !month.full() {
			continue
		}
		q, err := wholesaleReplay(rates, month.Readings, *history, poc, month.Start, month.End)
		if err != nil {
			return 0, 0, err
		}
		total += q.Ongoing()
		count++
	}
	if count == 0 {
		return 0, 0, errors.New("no common complete calendar months")
	}
	return total / float64(count), count, nil
}

func cloneReplayRates(r *WholesaleReplayRates) *WholesaleReplayRates {
	x := *r
	return &x
}

func simplyPublishedFees(c DirectCatalogue) (spot, transmission *DirectComponent, ok bool) {
	if canonicalRetailer(c.Retailer) != "simply energy" {
		return nil, nil, false
	}
	for i := range c.Components {
		component := &c.Components[i]
		if component.Unit != "kWh" || component.Amount <= 0 {
			continue
		}
		switch component.Label {
		case "Spot fee":
			if strings.HasPrefix(component.Source, "https://") {
				spot = component
			}
		case "Vector transmission pass-through":
			if strings.HasPrefix(component.Source, "https://simplyenergy.co.nz/") && component.EffectiveFrom == "2026-04-01" {
				transmission = component
			}
		}
	}
	return spot, transmission, spot != nil && transmission != nil
}

func makeWholesaleEstimate(retailer, name, source, basis, note string, known, estimate *WholesaleReplayRates, upfront, recurringAdd float64, sensitivity string, rankable bool, m *wholesaleMarket, history *WholesaleHistory, months []observedMonth) (wholesaleEstimate, error) {
	var result wholesaleEstimate
	if !strings.HasPrefix(source, "https://") || !validMarketAmount(upfront) || !validMarketAmount(recurringAdd) {
		return result, errors.New("invalid source or charge for the pricing model")
	}
	knownAvg, count, err := replayMonthlyAverage(known, history, m.Connection.POC, months)
	if err != nil {
		return result, err
	}
	estimateAvg, estimateCount, err := replayMonthlyAverage(estimate, history, m.Connection.POC, months)
	if err != nil || estimateCount != count {
		return result, errors.New("estimated replay does not cover the same months")
	}
	result.KnownMonthly = knownAvg
	result.EstimatedMonthly = estimateAvg + recurringAdd
	result.Upfront = upfront
	result.Months = count
	result.Sensitivity = sensitivity
	result.Cost = publishedCost{Retailer: retailer, Name: name, Source: source, Monthly: result.EstimatedMonthly, Basis: basis, Note: note, Unconditional: rankable}
	return result, nil
}

func pauaStandardRates(c remainingCatalogue, base *WholesaleReplayRates) (*WholesaleReplayRates, error) {
	r := cloneReplayRates(base)
	if c.PublishedComponents != nil {
		p := c.PublishedComponents
		if !validMarketAmount(p.Metering.StandardDaily) || !validMarketAmount(p.Administration.StandardDaily) || !validMarketAmount(p.Administration.StandardPerKWh) || !validMarketAmount(p.ElectricityAuthorityLevyPerKWh) {
			return nil, errors.New("invalid Paua published components")
		}
		r.MeterDaily = p.Metering.StandardDaily
		r.RetailDaily = p.Administration.StandardDaily
		r.RetailPerKWh = p.Administration.StandardPerKWh
		r.LevyPerKWh = p.ElectricityAuthorityLevyPerKWh
		return r, nil
	}
	// Retain compatibility with a source-dated adapter result written before
	// the component fields were added; parse only the displayed combined rates.
	var daily, perKWh float64
	if _, err := fmt.Sscanf(c.Note, "Standard published meter/admin/levy: $%f/day + $%f/kWh", &daily, &perKWh); err != nil || !validMarketAmount(daily) || !validMarketAmount(perKWh) {
		return nil, errors.New("Paua published standard fees unavailable")
	}
	r.RetailDaily = daily
	r.RetailPerKWh = perKWh
	return r, nil
}

func wholesaleEstimateScenarios(root, icp string, months []observedMonth) ([]wholesaleEstimate, error) {
	m, history, base, proxyFees, proxySource, err := wholesaleInputs(root, icp)
	if err != nil || m == nil {
		return nil, err
	}
	proxyMeter, err := exactFee(proxyFees, "Metering", "day")
	if err != nil {
		return nil, nil
	}
	proxyTransmission, err := exactFee(proxyFees, "Network transmission — "+m.Connection.Network, "kWh")
	if err != nil {
		return nil, nil
	}
	proxyRetailDaily, err := exactFee(proxyFees, "Standard User — daily charge", "day")
	if err != nil {
		return nil, nil
	}
	proxyRetailPerKWh, err := exactFee(proxyFees, "Standard User — service fee", "kWh")
	if err != nil {
		return nil, nil
	}
	proxyLevy, err := exactFee(proxyFees, "Regulatory levies", "kWh")
	if err != nil {
		return nil, nil
	}
	var estimates []wholesaleEstimate
	var scenarioErr error
	appendScenario := func(s wholesaleEstimate, e error) {
		if e == nil {
			estimates = append(estimates, s)
		} else if scenarioErr == nil {
			scenarioErr = e
		}
	}

	// Apply Ecosmart's published fees for the same network to actual imports
	// and the Authority's final GXP settlement prices.
	for _, c := range m.Catalogues {
		if canonicalRetailer(c.Retailer) != "ecosmart" || c.Status != "Not ranked" {
			continue
		}
		rates, e := ecosystemReplayRates(*m)
		if e != nil {
			continue
		}
		appendScenario(makeWholesaleEstimate("Ecosmart", "Published wholesale import replay", c.Source,
			"Derived from settled GXP prices, actual half-hour imports, Vector network/loss schedule and Ecosmart's published same-network fees",
			"Historical spot replay; published charges used as displayed; export credits and refundable bond excluded; not a forward price or guaranteed price.", rates, rates, 0, 0, "", false, m, history, months))
	}

	// Power Edge publishes that import prices are based on wholesale supply,
	// network and metering, but leaves its fixed offer price to the customer
	// contract. Use actual Vector/settled inputs and Ecosmart's same-network
	// recurring fees only as explicit comparable proxies.
	if source, typicalEALevy, ok, e := powerEdgePublicEvidence(root); e != nil {
		return nil, e
	} else if ok {
		known := cloneReplayRates(base)
		estimate := cloneReplayRates(base)
		estimate.MeterDaily = proxyMeter
		estimate.TransmissionPerKWh = proxyTransmission
		estimate.RetailDaily = proxyRetailDaily
		estimate.RetailPerKWh = proxyRetailPerKWh
		estimate.LevyPerKWh = proxyLevy
		plusCent, e := sensitivityCostOnRate(estimate, history, m, months, .01)
		if e != nil {
			return nil, e
		}
		sensitivity := fmt.Sprintf("Proxy uses [Ecosmart same-network published charges](%s) for metering, transmission, retailer service and levy; Power Edge's actual fixed tariff and hedge/margin are unpublished. The estimate is a spot-cost reference, not a Power Edge bill. Each additional 1¢/kWh changes the observed-month average to $%.2f/month.", proxySource, plusCent)
		appendScenario(makeWholesaleEstimate("Power Edge", "Solar-owner import cost reference — same-network fee proxy", source,
			"Estimate based on Power Edge's published wholesale, network and metering cost components, using settled GXP prices, actual Vector charges and Ecosmart's recurring fees for the same network as proxies",
			"Conditional on Power Edge solar-owner eligibility; no actual Power Edge import rates or hedge cost are published. The estimate uses proxy charges and carries no offer or price guarantee.", known, estimate, 0, 0, sensitivity, false, m, history, months))
		if typicalEALevy > 0 {
			levyEstimate := cloneReplayRates(estimate)
			levyEstimate.LevyPerKWh = 0
			levyEstimate.Monthly += typicalEALevy
			levyPlusCent, e := sensitivityCostOnRate(levyEstimate, history, m, months, .01)
			if e != nil {
				return nil, e
			}
			levySensitivity := fmt.Sprintf("Power Edge's [FAQ](%s) says its EA levy is typically around $%.2f/month for an average household, on grid imports and not exports. This scenario replaces the Ecosmart per-kWh levy proxy with that disclosed approximate monthly amount; other Ecosmart same-network fees remain proxies. GST basis and exact ICP amount are unstated, so this is not a Power Edge quote. Each $0.25/month change in the levy shifts the estimate by $0.25; each additional 1¢/kWh retail margin would produce $%.2f/month.", "https://poweredge.nz/faq/", typicalEALevy, levyPlusCent)
			appendScenario(makeWholesaleEstimate("Power Edge", "Solar-owner import reference — typical EA levy + fee proxies", "https://poweredge.nz/faq/",
				"Estimate based on settled GXP prices, Vector charges, Power Edge's approximate monthly EA levy and Ecosmart's metering, transmission and retailer fees for the same network as proxies",
				"Conditional on solar-owner eligibility. Power Edge publishes no numeric import tariff or hedge/margin; its FAQ describes the EA levy only as typically around $1/month for an average household. This estimate uses proxy charges and carries no offer or price guarantee.", known, levyEstimate, 0, 0, levySensitivity, false, m, history, months))
		}
	}

	if c, found, readErr := powerHubCatalogue(root, *m); readErr != nil {
		return estimates, readErr
	} else if found {
		fees := map[string]wholesaleFee{}
		for _, f := range c.Fees {
			fees[f.Label] = f
		}
		read := func(label, unit string) float64 {
			if f, ok := fees[label]; ok && f.Unit == unit {
				return f.Amount
			}
			return -1
		}
		service, levy := read("Consumption service", "kWh"), read("Levy", "kWh")
		billing, payment := read("Billing", "month"), read("Direct debit", "payment")
		membership, joining := read("3-year Cat 1 membership", "upfront"), read("Switch-in", "upfront")+read("Residential credit check", "upfront")
		if !validMarketAmount(service) || !validMarketAmount(levy) || !validMarketAmount(billing) || !validMarketAmount(payment) || !validMarketAmount(membership) || !validMarketAmount(joining) {
			return estimates, errors.New("PowerHub published fee schedule is incomplete")
		}
		known := cloneReplayRates(base)
		known.RetailPerKWh, known.LevyPerKWh, known.Monthly, known.PaymentPerMonth = service, levy, billing, payment
		known.Upfront = membership + joining
		est := cloneReplayRates(known)
		est.MeterDaily, est.TransmissionPerKWh = proxyMeter, proxyTransmission
		meterSensitivity, e := proxyMeterSensitivity(months)
		if e != nil {
			return estimates, e
		}
		transmissionSensitivity, e := perCentSensitivity(months)
		if e != nil {
			return estimates, e
		}
		sensitivity := fmt.Sprintf("Known fees: [PowerHub plan schedule](%s), [bill explainer](%s). Known-charge subtotal excludes actual PowerHub meter rent and separate Vector transmission. Sourced [Ecosmart same-network schedule](%s) proxies add $%.4f/day metering and $%.4f/kWh transmission (not PowerHub rates); each +$0.10/day meter changes the mean by $%.2f/month, each +1¢/kWh transmission by $%.2f/month. Cat 1 classification is a scenario assumption; membership is $%.2f upfront, spread over its 36-month term for recurring comparison; $%.2f switch/credit fees are upfront.", c.Source, c.BillingSource, proxySource, proxyMeter, proxyTransmission, meterSensitivity, transmissionSensitivity, membership, joining)
		appendScenario(makeWholesaleEstimate("PowerHub", "Wholesale pass-through + sourced meter/transmission proxies", c.Source,
			"Estimated: actual settled GXP + Vector network/loss, published PowerHub fees, and Ecosmart same-network proxies",
			"One bank direct debit per month; GST-inclusive published PowerHub fees. The proxy values are explicit estimates, not PowerHub charges. Refundable prudential, exports, card fees and optional battery/solar excluded. The monthly estimate spreads the membership fee over its published 36-month term.", known, est, membership+joining, membership/36, sensitivity, false, m, history, months))
	}

	var remaining remainingMarket
	var pauaProxy *WholesaleReplayRates
	var pauaSource string
	if ok, e := readOptionalJSON(root, "remaining-nine-market.json", &remaining); e != nil {
		return estimates, e
	} else if ok && remaining.Region == "Auckland" {
		tensorSpotFee, tensorSpotSource, tensorSpotAvailable, tensorSpotErr := tensorSpotFeeProxy(root, icp)
		if tensorSpotErr != nil {
			return estimates, tensorSpotErr
		}
		for _, c := range remaining.Catalogues {
			if canonicalRetailer(c.Retailer) != "paua to the people" || !strings.HasPrefix(c.Source, "https://") {
				continue
			}
			known, e := pauaStandardRates(c, base)
			if e != nil {
				continue
			}
			pauaProxy, pauaSource = known, c.Source
			est := cloneReplayRates(known)
			est.TransmissionPerKWh = proxyTransmission
			// Paua's standard published fee string combines meter and administration;
			// use the separated adapter fields where available to avoid double counting.
			upper := cloneReplayRates(est)
			upper.MeterDaily *= 1.15
			upper.RetailDaily *= 1.15
			upper.RetailPerKWh *= 1.15
			upper.LevyPerKWh *= 1.15
			gstSensitivity, e := sensitivityCost(upper, history, m, months)
			if e != nil {
				return estimates, e
			}
			sensitivity := fmt.Sprintf("Known subtotal excludes transmission; Ecosmart's [published %s row](%s) ($%.4f/kWh, GST-inclusive) is the same-network transmission proxy, not Paua's charge. Paua displays metering/admin/levy of $%.4f/day plus $%.5f/kWh; prices are used as shown. If those displayed Paua amounts were GST-exclusive, the same-proxy monthly estimate would rise to $%.2f. Low-user rates are not used because observed consumption exceeds 8,000 kWh.", m.Connection.Network, proxySource, proxyTransmission, known.MeterDaily+known.RetailDaily, known.RetailPerKWh+known.LevyPerKWh, gstSensitivity)
			appendScenario(makeWholesaleEstimate("Paua to the People", "Wholesale pass-through + published fees, proxy transmission", c.Source,
				"Estimated historical replay: actual settled GXP + Vector network/loss, Paua standard-user fees as displayed, Ecosmart transmission proxy",
				"Weekly billing; import-only. Retailer fees' GST basis is not stated; the estimate uses the amounts shown. No fixed offer or future price implied.", known, est, 0, 0, sensitivity, false, m, history, months))
		}
		if tensorSpotAvailable {
			for _, c := range remaining.Catalogues {
				if canonicalRetailer(c.Retailer) != "tensor nz" || c.Status != "Smart meter; quote required" || c.CostFormulaSource != "https://www.tensor.co.nz/blog/how-electricity-prices-work-in-nz/" || !strings.Contains(c.Note, "residual retailer margin") || !strings.HasPrefix(c.Source, "https://www.tensor.co.nz/") {
					continue
				}
				known := cloneReplayRates(base)
				low := cloneReplayRates(base)
				low.MeterDaily, low.TransmissionPerKWh, low.RetailDaily, low.LevyPerKWh, low.RetailPerKWh = proxyMeter, proxyTransmission, proxyRetailDaily, proxyLevy, tensorSpotFee
				high := cloneReplayRates(low)
				high.RetailPerKWh = proxyRetailPerKWh
				middle := cloneReplayRates(low)
				middle.RetailPerKWh = (tensorSpotFee + proxyRetailPerKWh) / 2
				lowMonthly, e := sensitivityCost(low, history, m, months)
				if e != nil {
					return estimates, e
				}
				highMonthly, e := sensitivityCost(high, history, m, months)
				if e != nil {
					return estimates, e
				}
				sensitivity := fmt.Sprintf("Tensor's [official explainer](%s) describes actual wholesale, network, metering, levy/GST and residual margin components but publishes no current amounts. Estimate uses actual settled GXP, Vector's exact ICP network/loss rates and Ecosmart's same-network published meter, transmission, daily service and levy proxies (%s); the missing per-kWh retail spread is bounded by the published 0.7¢/kWh Simply spot fee (%s) and Ecosmart 2.3¢/kWh standard service fee (%s). Resulting historical proxy range: $%.2f–$%.2f/month. These are comparator assumptions, not Tensor rates or a Tensor spot-plan promise. Smart-meter daily telemetry and Tensor's property quote remain unverified.", c.CostFormulaSource, proxySource, tensorSpotSource, proxySource, lowMonthly, highMonthly)
				appendScenario(makeWholesaleEstimate("Tensor NZ", "Cost-stack model + same-network fee proxies", c.CostFormulaSource,
					"Estimated historical replay: actual settled GXP + exact Vector network/loss, with Ecosmart same-network meter/transmission/levy/daily-service proxies and a sourced 0.7–2.3¢/kWh retail service range",
					"Estimate based on Tensor's published cost formula; no numeric Tensor residential rate is published. Historical actual-import comparison only; smart-meter eligibility and property quote remain unverified.", known, middle, 0, 0, sensitivity, false, m, history, months))
			}
		}
	}

	// Simply's public spot formula is usable as a half-hour energy charge even
	// though the public source does not publish its household delivery schedule.
	var direct DirectMarket
	if ok, e := readOptionalJSON(root, "direct-market.json", &direct); e != nil {
		return estimates, e
	} else if ok && direct.Region == "Auckland" && direct.ICPHash == fmt.Sprintf("%x", sha256.Sum256([]byte(icp))) {
		for _, c := range direct.Catalogues {
			if canonicalRetailer(c.Retailer) != "simply energy" {
				continue
			}
			spotFee, transmissionFee, ok := simplyPublishedFees(c)
			if !ok {
				continue
			}
			known := cloneReplayRates(base)
			known.RetailPerKWh = spotFee.Amount
			known.TransmissionPerKWh = transmissionFee.Amount
			est := cloneReplayRates(known)
			est.MeterDaily = proxyMeter
			est.RetailDaily, est.RetailPerKWh, est.LevyPerKWh = proxyRetailDaily, est.RetailPerKWh+proxyRetailPerKWh, proxyLevy
			highProxy, e := sensitivityCost(est, history, m, months)
			if e != nil {
				return estimates, e
			}
			gstSensitivity, e := sensitivityCostOnRate(est, history, m, months, spotFee.Amount*.15)
			if e != nil {
				return estimates, e
			}
			sens := fmt.Sprintf("Known subtotal includes Simply's published spot charge ([fee source](%s)) and actual GXP settlement but excludes unavailable administration, metering, transmission and levy values. Main proxy uses [Ecosmart's same-network schedule](%s) daily/service/meter/levy/transmission components. Proxy estimate is $%.2f/month and is not Simply's tariff.", spotFee.Source, proxySource, highProxy)
			if pauaProxy != nil && strings.HasPrefix(pauaSource, "https://") {
				low := cloneReplayRates(pauaProxy)
				low.TransmissionPerKWh = proxyTransmission
				low.RetailPerKWh += spotFee.Amount
				lowProxy, err := sensitivityCost(low, history, m, months)
				if err != nil {
					return estimates, err
				}
				lowGST := cloneReplayRates(low)
				lowGST.MeterDaily *= 1.15
				lowGST.RetailDaily *= 1.15
				lowGST.RetailPerKWh = (pauaProxy.RetailPerKWh * 1.15) + spotFee.Amount
				lowGST.LevyPerKWh *= 1.15
				lowGSTSensitivity, err := sensitivityCost(lowGST, history, m, months)
				if err != nil {
					return estimates, err
				}
				sens = fmt.Sprintf("Known subtotal includes Simply's published spot charge ([fee source](%s)) and actual GXP settlement but excludes unavailable administration, metering, transmission and levy values. Main proxy uses [Ecosmart's same-network schedule](%s) daily/service/meter/levy/transmission components; lower alternative uses Paua's [published standard fees](%s) plus the same transmission proxy. Proxy estimates span $%.2f–$%.2f/month; neither is Simply's tariff. If Paua's displayed proxy fees exclude GST, the lower estimate rises to $%.2f/month; if Simply's spot fee excludes GST, the upper estimate rises to $%.2f/month.", spotFee.Source, proxySource, pauaSource, lowProxy, highProxy, lowGSTSensitivity, gstSensitivity)
			}
			appendScenario(makeWholesaleEstimate("Simply Energy", "Spot-price formula + sourced retail/network proxies", c.Source,
				"Estimated: Simply's published GXP/10 + 0.7¢/kWh formula, actual imports, Vector network/loss, and comparable published charges",
				"Commercial/custom spot page; residential eligibility and actual delivery fees are not published. Proxy sensitivity shown; not a residential offer or guaranteed price.", known, est, 0, 0, sens, false, m, history, months))
		}
	}

	for _, c := range m.Catalogues {
		if canonicalRetailer(c.Retailer) != "aotea energy" || c.Status != "Not ranked" {
			continue
		}
		fees := map[string]wholesaleFee{}
		for _, f := range c.Fees {
			fees[f.Label] = f
		}
		read := func(label, unit string) float64 {
			if f, ok := fees[label]; ok && f.Unit == unit {
				return f.Amount
			}
			return -1
		}
		meter, levy := read("Metering (policy; GST unverified)", "day"), read("Levy (policy; GST unverified)", "kWh")
		monthly, battery, install := read("Power plan", "month"), read("Minimum battery", "upfront"), read("Advertised installation (conditions apply)", "upfront")
		if !validMarketAmount(meter) || !validMarketAmount(levy) || !validMarketAmount(monthly) || !validMarketAmount(battery) || !validMarketAmount(install) {
			continue
		}
		known := cloneReplayRates(base)
		known.MeterDaily, known.LevyPerKWh, known.Monthly = meter, levy, monthly
		est := cloneReplayRates(known)
		est.TransmissionPerKWh = proxyTransmission
		upfront := battery + install
		upper := cloneReplayRates(est)
		upper.MeterDaily *= 1.15
		upper.LevyPerKWh *= 1.15
		upper.Monthly *= 1.15
		gstSensitivity, e := sensitivityCost(upper, history, m, months)
		if e != nil {
			return estimates, e
		}
		sensitivity := fmt.Sprintf("The estimate uses actual imports before battery installation. It does not simulate how running an AE-1 battery would change imports. Published minimum battery $%.2f plus advertised installation $%.2f are separate first-year hardware/setup outlay ($%.2f at displayed amounts). Power plan $%.2f/month, metering $%.2f/day and levy $%.4f/kWh are used as displayed; Aotea does not state the GST basis. The transmission estimate uses Ecosmart's [same-network $%.4f/kWh rate](%s) as a proxy for Aotea's price. If displayed Aotea recurring amounts exclude GST, recurring replay rises to $%.2f/month; hardware sensitivity at +15%% is $%.2f upfront.", battery, install, upfront, monthly, meter, levy, proxyTransmission, proxySource, gstSensitivity, upfront*1.15)
		appendScenario(makeWholesaleEstimate("Aotea Energy", "AE-1 required battery — pre-battery import-profile reference", c.Source,
			"Estimated scenario: actual settled GXP + published Aotea/Vector network schedule and Aotea fees, Ecosmart transmission proxy",
			"Mandatory hardware and altered battery dispatch are not included in recurring amount; first-year hardware/setup outlay shown separately. This reference is not a post-battery consumption forecast.", known, est, upfront, 0, sensitivity, false, m, history, months))
	}
	if scenarioErr != nil {
		return estimates, scenarioErr
	}
	return estimates, nil
}

func proxyMeterSensitivity(months []observedMonth) (float64, error) {
	days := 0
	count := 0
	for _, m := range months {
		if m.full() {
			days += m.days()
			count++
		}
	}
	if count == 0 {
		return 0, errors.New("no complete months for metering sensitivity")
	}
	return float64(days) / float64(count) * .10, nil
}

func perCentSensitivity(months []observedMonth) (float64, error) {
	kwh, count := 0.0, 0
	for _, m := range months {
		if m.full() {
			kwh += m.kwh()
			count++
		}
	}
	if count == 0 {
		return 0, errors.New("no complete months for usage-fee sensitivity")
	}
	return kwh / float64(count) * .01, nil
}

func sensitivityCostOnRate(r *WholesaleReplayRates, h *WholesaleHistory, m *wholesaleMarket, months []observedMonth, extraRate float64) (float64, error) {
	x := cloneReplayRates(r)
	x.RetailPerKWh += extraRate
	v, _, e := replayMonthlyAverage(x, h, m.Connection.POC, months)
	return v, e
}

func sensitivityCost(r *WholesaleReplayRates, h *WholesaleHistory, m *wholesaleMarket, months []observedMonth) (float64, error) {
	v, _, e := replayMonthlyAverage(r, h, m.Connection.POC, months)
	return v, e
}

func wholesaleMonthlyScenarios(root, icp string, months []observedMonth) ([]publishedCost, error) {
	models, err := wholesaleEstimateScenarios(root, icp, months)
	if err != nil {
		return nil, err
	}
	var costs []publishedCost
	for _, model := range models {
		costs = append(costs, model.Cost)
	}
	return costs, nil
}

func writeWholesaleReplay(w io.Writer, root, icp string, readings []Interval, start, end time.Time) error {
	var m wholesaleMarket
	ok, e := readOptionalJSON(root, "wholesale-six-market.json", &m)
	if e != nil || !ok {
		return e
	}
	fmt.Fprintln(w, "\n## Wholesale import-only counterfactual")
	if len(readings) != int(end.Sub(start)/(30*time.Minute)) {
		fmt.Fprintln(w, "\nNot calculated: complete actual half-hour meter history is required.")
		return nil
	}
	now := time.Now().In(nz)
	checked, e := day(m.VerifiedOn)
	if e != nil || checked.After(now) || now.Sub(checked) > 72*time.Hour || m.InputError != "" || m.Connection == nil || m.ICPHash != fmt.Sprintf("%x", sha256.Sum256([]byte(icp))) {
		fmt.Fprintln(w, "\nNot calculated: current wholesale inputs are incomplete or stale.")
		return nil
	}
	rates, e := ecosystemReplayRates(m)
	if e != nil {
		fmt.Fprintln(w, "\nNot calculated: incomplete verified published fees.")
		return nil
	}
	var history WholesaleHistory
	ok, e = readOptionalJSON(root, "wholesale-final/history-"+m.Connection.POC+".json", &history)
	if e != nil || !ok {
		return e
	}
	total, e := wholesaleReplay(rates, readings, history, m.Connection.POC, start, end)
	if e != nil {
		fmt.Fprintln(w, "\nNot calculated: "+e.Error())
		return nil
	}
	source := ""
	for _, c := range m.Catalogues {
		if c.Retailer == "Ecosmart" {
			source = c.Source
		}
	}
	if !strings.HasPrefix(source, "https://") {
		return errors.New("missing Ecosmart source")
	}
	fmt.Fprintf(w, "\n[Ecosmart published charges](%s) applied to historical import usage and settled prices: **$%.2f** including GST. The ranked comparison also includes this historical replay. The replay covers imports only and excludes export credits, the bond, and future tariff and spot prices.\n", source, total.Ongoing())
	fmt.Fprintf(w, "\nEnergy $%.2f; distribution $%.2f; transmission $%.2f; metering $%.2f; levies $%.2f; retailer fees $%.2f.\n", total.Energy, total.Network, total.Transmission, total.Meter, total.Levy, total.Retail)
	fmt.Fprintln(w, "\n| Calendar month | Days | Actual kWh | Cost (GST incl.) |\n|---|---:|---:|---:|")
	var full, fullEnergyNetwork, fullKWh float64
	count := 0
	for _, month := range observedMonths(readings, start, end) {
		q, err := wholesaleReplay(rates, month.Readings, history, m.Connection.POC, month.Start, month.End)
		if err != nil {
			return err
		}
		fmt.Fprintf(w, "| %s | %d | %.2f | $%.2f |\n", month.Start.Format("2006-01"), month.days(), month.kwh(), q.Ongoing())
		if month.full() {
			full += q.Ongoing()
			fullEnergyNetwork += q.Energy + q.Network
			fullKWh += month.kwh()
			count++
		}
	}
	if count > 0 {
		fmt.Fprintf(w, "\nAverage of %d complete calendar months: **$%.2f/month**.\n", count, full/float64(count))
	}
	if start.AddDate(1, 0, 0).Equal(end) {
		fmt.Fprintf(w, "\nFull-year replay: $%.2f/year.\n", total.Ongoing())
	} else {
		fmt.Fprintln(w, "\nA full-year calculation requires a complete year of meter readings.")
	}
	months := observedMonths(readings, start, end)
	models, err := wholesaleEstimateScenarios(root, icp, months)
	if err != nil {
		return err
	}
	if len(models) > 0 {
		fmt.Fprintln(w, "\n### Wholesale formula scenarios on the same complete observed months")
		fmt.Fprintln(w, "\nThe known subtotal includes settled energy, applicable Vector distribution and losses, and published retailer charges. The estimated total also includes the listed proxy charges. Actual invoices may differ. Monthly rankings exclude first-year upfront charges.")
		fmt.Fprintln(w, "\n| Retailer / scenario | Known subtotal avg/month | Proxy estimate avg/month | Upfront one-off | Basis and sensitivity |\n|---|---:|---:|---:|---|")
		for _, model := range models {
			fmt.Fprintf(w, "| [%s](%s) — %s | $%.2f | $%.2f | $%.2f | %s |\n", model.Cost.Retailer, model.Cost.Source, model.Cost.Name, model.KnownMonthly, model.EstimatedMonthly, model.Upfront, model.Sensitivity)
		}
	}
	return nil
}

// Use a separate type so callers cannot treat this subtotal as a full
// wholesale replay. The subtotal excludes metering and transmission.
type hubKnownSubtotal struct{ Subtotal, Membership, Joining float64 }

func powerHubKnownCharges(c wholesaleCatalogue, energyAndDistribution, kwh float64, months int) (hubKnownSubtotal, error) {
	var result hubKnownSubtotal
	if c.BillingSource != "https://www.powerhubgroup.com/billexplainer" || !strings.HasPrefix(c.Source, "https://") || months <= 0 || !finite(energyAndDistribution) || !validMarketAmount(kwh) {
		return result, errors.New("unverified billing or usage inputs")
	}
	fees := map[string]wholesaleFee{}
	for _, f := range c.Fees {
		if _, found := fees[f.Label]; found {
			return result, errors.New("duplicate fee")
		}
		fees[f.Label] = f
	}
	read := func(label, unit string) (float64, error) {
		f, ok := fees[label]
		if !ok || f.Unit != unit || !validMarketAmount(f.Amount) {
			return 0, errors.New("missing fee: " + label)
		}
		return f.Amount, nil
	}
	service, e := read("Consumption service", "kWh")
	if e != nil {
		return result, e
	}
	levy, e := read("Levy", "kWh")
	if e != nil {
		return result, e
	}
	billing, e := read("Billing", "month")
	if e != nil {
		return result, e
	}
	payment, e := read("Direct debit", "payment")
	if e != nil {
		return result, e
	}
	membership, e := read("3-year Cat 1 membership", "upfront")
	if e != nil {
		return result, e
	}
	switchIn, e := read("Switch-in", "upfront")
	if e != nil {
		return result, e
	}
	credit, e := read("Residential credit check", "upfront")
	if e != nil {
		return result, e
	}
	return hubKnownSubtotal{energyAndDistribution + kwh*(service+levy) + float64(months)*(billing+payment), membership, switchIn + credit}, nil
}
