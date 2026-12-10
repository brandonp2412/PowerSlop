package main

import (
	"encoding/json"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

type publishedCost struct {
	Retailer, Name, Source string
	Monthly                float64
	Basis, Note            string
	Unconditional          bool
	// FirstYearCredit is the total of sign-up credits in the first 12 months.
	FirstYearCredit float64
	// MonthlyDiscount is a recurring saving every month, such as a pack.
	MonthlyDiscount float64
}

// Effective is what the first year costs per month once credits and
// recurring discounts count, which is the figure plans are ranked on.
func (c publishedCost) Effective() float64 {
	return c.Monthly - c.MonthlyDiscount - c.FirstYearCredit/12
}

// Ongoing is the monthly cost for a customer who already has the plan: sign-up
// credits are gone, recurring discounts stay.
func (c publishedCost) Ongoing() float64 { return c.Monthly - c.MonthlyDiscount }

// introCredit sums the sign-up credits that land in the first 12 months.
func introCredit(r ConditionalRate) float64 {
	total := 0.0
	if r.IntroCreditMonthly != nil && validMarketAmount(*r.IntroCreditMonthly) && r.IntroCreditMonths > 0 {
		total += *r.IntroCreditMonthly * float64(min(r.IntroCreditMonths, 12))
	}
	if r.IntroCreditOnce != nil && validMarketAmount(*r.IntroCreditOnce) {
		total += *r.IntroCreditOnce
	}
	return total
}

// stayingPowerMonthlyDiscount is what one monthly Staying Power pack has saved
// on this account, from the redeemed packs. Zero when there is no history.
func stayingPowerMonthlyDiscount() float64 {
	path := meterManifestPath()
	if path == "" {
		return 0
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return 0
	}
	var m meterManifest
	if json.Unmarshal(data, &m) != nil || m.StayingPower.Redeemed < 1 || m.StayingPower.RealizedDiscountNZD <= 0 {
		return 0
	}
	return m.StayingPower.RealizedDiscountNZD / float64(m.StayingPower.Redeemed)
}

type stackPublishedRate struct {
	Name, DailyUnit, VolumeUnit, TaxBasis string
	Daily, Volume                         float64
}

type pulseComparableReference struct {
	Plan                  string  `json:"plan"`
	Daily                 float64 `json:"daily_nzd_per_day"`
	WeekdayPeak           float64 `json:"weekday_peak_nzd_per_kwh"`
	WeekdayOffPeak        float64 `json:"weekday_off_peak_nzd_per_kwh"`
	WeekdayNight          float64 `json:"weekday_night_nzd_per_kwh"`
	Source                string  `json:"source"`
	TaxBasis              string  `json:"tax_basis"`
	Network               string  `json:"network"`
	DataBasis             string  `json:"data_basis"`
	TypicalAnnualUsageKWh float64 `json:"typical_annual_usage_kwh"`
}

type pulsePowerCompareReference struct {
	Plan           string  `json:"plan"`
	Source         string  `json:"source"`
	DataBasis      string  `json:"data_basis"`
	TaxBasis       string  `json:"tax_basis"`
	Network        string  `json:"network"`
	Daily          float64 `json:"daily_nzd_per_day"`
	Anytime        float64 `json:"anytime_nzd_per_kwh"`
	Credit         float64 `json:"welcome_credit_nzd"`
	CreditExpires  string  `json:"credit_expires"`
	ContractMonths int     `json:"minimum_term_months"`
	Usage          float64 `json:"default_usage_kwh_per_period"`
	PeriodDays     int     `json:"default_period_days"`
	Estimate       float64 `json:"displayed_estimate_30_days_nzd"`
	NewResidential bool    `json:"new_residential_customers_only"`
	FixedPrice     bool    `json:"fixed_price"`
	ConfiguredICP  bool    `json:"configured_icp_qualification"`
	EarlyExitRepay string  `json:"early_exit_credit_repayment"`
}

type pulsePricePromiseSchedule struct {
	Source       string `json:"source"`
	NumericRates bool   `json:"numeric_energy_rates_published"`
	Discount     struct {
		Months          int  `json:"duration_months"`
		Monthly         bool `json:"applies_monthly_to_account"`
		Nontransferable bool `json:"nontransferable"`
	} `json:"signup_discount"`
	Components           []string `json:"included_components"`
	DeliveryPassThrough  string   `json:"delivery_charges"`
	LatePaymentFee       float64  `json:"late_payment_fee_nzd"`
	LatePaymentCondition string   `json:"late_payment_fee_condition"`
}

func pulsePricePromise(root string) (*pulsePricePromiseSchedule, error) {
	var all map[string]struct {
		Status  string `json:"status"`
		Partial struct {
			Schedule *pulsePricePromiseSchedule `json:"price_promise_schedule"`
		} `json:"partial_components"`
	}
	raw, err := os.ReadFile(filepath.Join(root, "public-scraping-a.json"))
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if err = json.Unmarshal(raw, &all); err != nil {
		return nil, err
	}
	e := all["Pulse Energy Alliance"]
	if e.Status != "scraped" || e.Partial.Schedule == nil {
		return nil, nil
	}
	r := e.Partial.Schedule
	if r.Source == "" || r.NumericRates || r.Discount.Months != 12 || !r.Discount.Monthly || !r.Discount.Nontransferable || len(r.Components) < 5 || r.DeliveryPassThrough == "" || r.LatePaymentFee <= 0 || r.LatePaymentCondition == "" {
		return nil, nil
	}
	return r, nil
}

type telnetPublicPlan struct {
	Name          string  `json:"name"`
	UserClass     string  `json:"user_class"`
	Mode          string  `json:"mode"`
	Restriction   string  `json:"restriction"`
	Source        string  `json:"source"`
	DailyIncGST   float64 `json:"daily_nzd_per_day_inc_gst"`
	AnytimeIncGST float64 `json:"anytime_nzd_per_kwh_inc_gst"`
	DaytimeIncGST float64 `json:"daytime_nzd_per_kwh_inc_gst"`
	NightIncGST   float64 `json:"night_nzd_per_kwh_inc_gst"`
}

func telnetPublicPlans(root, network string) ([]telnetPublicPlan, error) {
	var entry struct {
		Status  string             `json:"status"`
		Network string             `json:"network"`
		Rates   []telnetPublicPlan `json:"rates"`
	}
	raw, err := os.ReadFile(filepath.Join(root, "public-scraping-a.json"))
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var all map[string]json.RawMessage
	if err = json.Unmarshal(raw, &all); err != nil {
		return nil, err
	}
	data, ok := all["Telnet Energy"]
	if !ok || json.Unmarshal(data, &entry) != nil || entry.Status != "scraped" || entry.Network != network || network != "Vector" || len(entry.Rates) != 4 {
		return nil, nil
	}
	for _, p := range entry.Rates {
		if p.Source != "https://energy.telnetnz.co.nz/" || (p.UserClass != "standard" && p.UserClass != "low_user") || !validMarketAmount(p.DailyIncGST) {
			return nil, nil
		}
		if p.Mode == "anytime" {
			if !validMarketAmount(p.AnytimeIncGST) {
				return nil, nil
			}
		} else if p.Mode == "time_of_use" {
			if !validMarketAmount(p.DaytimeIncGST) || !validMarketAmount(p.NightIncGST) {
				return nil, nil
			}
		} else {
			return nil, nil
		}
	}
	return entry.Rates, nil
}

// Telnet publishes GST-inclusive Auckland/Vector examples. Use measured
// annual consumption to select the user class, and label the results as
// regional scenarios because the rates are not ICP quotes.
func telnetMonthlyCosts(root, network string, months []observedMonth, observedKWh float64, observedDays int) ([]publishedCost, error) {
	plans, err := telnetPublicPlans(root, network)
	if err != nil || len(plans) == 0 || len(months) == 0 || observedDays <= 0 {
		return nil, err
	}
	annualized := observedKWh * 365 / float64(observedDays)
	userClass := ""
	if annualized > 8000 {
		userClass = "standard"
	} else if annualized < 8000 {
		userClass = "low_user"
	} else {
		return nil, nil // Public terms leave exactly 8,000 kWh outside both labels.
	}
	var costs []publishedCost
	for _, p := range plans {
		if p.UserClass != userClass {
			continue
		}
		total, count := 0.0, 0
		for _, m := range months {
			if !m.full() {
				continue
			}
			var rate func(time.Time) (float64, error)
			if p.Mode == "anytime" {
				rate = func(time.Time) (float64, error) { return p.AnytimeIncGST, nil }
			} else {
				rate = func(at time.Time) (float64, error) {
					t := at.In(nz)
					if t.Hour() >= 7 && t.Hour() < 21 {
						return p.DaytimeIncGST, nil
					}
					return p.NightIncGST, nil
				}
			}
			cost, err := replayElectricity(m.Readings, m.Start, m.End, p.DailyIncGST, rate)
			if err != nil {
				return nil, err
			}
			total += cost
			count++
		}
		if count == 0 {
			continue
		}
		name := p.Name + " (Auckland/Vector " + p.UserClass + " example)"
		basis := "Published GST-inclusive Auckland/Vector example rates applied to actual half-hour consumption; user class selected from measured usage converted to an annual figure"
		note := "Telnet's public page says exact prices depend on address and labels these as Auckland/Vector examples, not an exact ICP quote; no tariff effective date is displayed. Terms allow regulatory, network and meter-owner pass-throughs and the public page does not quantify any additional amount, so none is assumed zero or added."
		if p.Mode == "time_of_use" {
			basis += "; day rates from 07:00 to 21:00 and night rates from 21:00 to 07:00 apply every day"
			note += " The page claims cheaper weekend use but publishes no distinct weekend rate; the displayed day/night rates apply every day, so no extra weekend discount is inferred. This plan also requires a smart meter."
		}
		costs = append(costs, publishedCost{Retailer: "Telnet Energy", Name: name, Source: p.Source, Monthly: total / float64(count), Basis: basis, Note: note, Unconditional: false})
	}
	return costs, nil
}

func pulseComparableRate(root string) (*pulseComparableReference, error) {
	var all map[string]struct {
		Status  string `json:"status"`
		Partial struct {
			Selectra   *pulseComparableReference `json:"selectra_comparable_reference"`
			KiwiSwitch *pulseComparableReference `json:"kiwiswitch_comparable_reference"`
		} `json:"partial_components"`
	}
	raw, err := os.ReadFile(filepath.Join(root, "public-scraping-a.json"))
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if err = json.Unmarshal(raw, &all); err != nil {
		return nil, err
	}
	entry := all["Pulse Energy Alliance"]
	r := entry.Partial.KiwiSwitch
	if r == nil {
		r = entry.Partial.Selectra
	}
	validSource := r != nil && ((r.Source == "https://kiwiswitch.co.nz/power-companies/" && r.TaxBasis == "GST-inclusive per KiwiSwitch citation to Billy" && strings.Contains(r.DataBasis, "citing the Electricity Authority Billy result")) ||
		(r.Source == "https://selectra.nz/energy/providers/pulse-energy" && r.TaxBasis == "GST-inclusive per Selectra Auckland comparator" && strings.Contains(r.DataBasis, "third-party comparable rate reference")))
	if entry.Status != "scraped" || r == nil || r.Plan != "Power Shift Plan" || r.Network != "Vector Auckland" || !validSource {
		return nil, nil
	}
	if !validMarketAmount(r.Daily) || !validMarketAmount(r.WeekdayPeak) || !validMarketAmount(r.WeekdayOffPeak) || !validMarketAmount(r.WeekdayNight) || r.TypicalAnnualUsageKWh <= 0 {
		return nil, nil
	}
	return r, nil
}

func pulsePowerCompareRate(root string) (*pulsePowerCompareReference, error) {
	var all map[string]struct {
		Status  string `json:"status"`
		Partial struct {
			Reference    *pulsePowerCompareReference `json:"power_compare_reference"`
			PricePromise *pulsePricePromiseSchedule  `json:"price_promise_schedule"`
		} `json:"partial_components"`
	}
	raw, err := os.ReadFile(filepath.Join(root, "public-scraping-a.json"))
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if err = json.Unmarshal(raw, &all); err != nil {
		return nil, err
	}
	entry := all["Pulse Energy Alliance"]
	r := entry.Partial.Reference
	if entry.Status != "scraped" || r == nil || r.Plan != "Price Promise Standard (Standard User)" || r.Source != "https://www.powercompare.co.nz/plan/pulse-energy-freedom-standard?media=print" || !strings.Contains(r.DataBasis, "approximate") || !strings.Contains(r.TaxBasis, "No GST basis stated") {
		return nil, nil
	}
	if !validMarketAmount(r.Daily) || !validMarketAmount(r.Anytime) || !validMarketAmount(r.Credit) || r.PeriodDays <= 0 || r.Usage <= 0 || r.ContractMonths != 12 || !r.NewResidential || r.FixedPrice || r.ConfiguredICP || !strings.Contains(r.Network, "Auckland") || r.Estimate <= 0 {
		return nil, nil
	}
	if math.Abs(r.Daily*float64(r.PeriodDays)+r.Anytime*r.Usage-r.Estimate) > 0.02 {
		return nil, nil
	}
	return r, nil
}

// The public comparison card is a third-party Auckland/Vector reference,
// not an official Pulse quote. Replay its numeric rates against real half-hour
// use while applying Pulse's official weekday bands and weekend half-price rule.
func pulseComparableMonthlyCosts(root string, months []observedMonth) ([]publishedCost, error) {
	r, err := pulseComparableRate(root)
	if err != nil || r == nil || len(months) == 0 {
		return nil, err
	}
	total, count := 0.0, 0
	for _, m := range months {
		if !m.full() {
			continue
		}
		cost, err := replayElectricity(m.Readings, m.Start, m.End, r.Daily, func(at time.Time) (float64, error) {
			t := at.In(nz)
			weekdayRate := r.WeekdayNight
			h := t.Hour()
			if (h >= 7 && h < 11) || (h >= 17 && h < 21) {
				weekdayRate = r.WeekdayPeak
			} else if (h >= 11 && h < 17) || (h >= 21 && h < 23) {
				weekdayRate = r.WeekdayOffPeak
			}
			if t.Weekday() == time.Saturday || t.Weekday() == time.Sunday {
				return weekdayRate / 2, nil
			}
			return weekdayRate, nil
		})
		if err != nil {
			return nil, err
		}
		total += cost
		count++
	}
	if count == 0 {
		return nil, nil
	}
	sourceName := "Selectra"
	if strings.Contains(r.Source, "kiwiswitch.co.nz") {
		sourceName = "KiwiSwitch (Billy-cited)"
	}
	note := fmt.Sprintf("The public Power Shift comparison from %s gives third-party Auckland/Vector rates. It provides neither a Pulse quote nor a tariff effective date. It displays $%.3f/day, weekday peak $%.4f/kWh, off-peak $%.4f/kWh and night $%.4f/kWh. The estimate charges weekend usage at half the corresponding weekday rate and keeps the full daily charge, as specified in Pulse's product schedule. Pulse's Help Centre says Power Shift is for new residential customers at their primary residence. Customers need an eligible communicating smart meter and a standard single-phase connection outside a private network. They must also meet Pulse's credit-check criteria. Eligibility for this ICP is unverified. Official Pulse pages do not expose the numeric tariff. The public ICP lookup for an address quote returned no rates.", sourceName, r.Daily, r.WeekdayPeak, r.WeekdayOffPeak, r.WeekdayNight)
	costs := []publishedCost{{Retailer: "Pulse Energy Alliance", Name: "Power Shift (" + sourceName + " Vector/Auckland reference scenario)", Source: r.Source, Monthly: total / float64(count), Basis: "Third-party GST-inclusive standard-user rate card replayed over actual half-hour consumption; official Pulse time bands and weekend half-price schedule applied", Note: note, Unconditional: false}}
	pc, err := pulsePowerCompareRate(root)
	if err != nil {
		return nil, err
	}
	if pc != nil {
		powerCompareTotal, powerCompareCount := 0.0, 0
		for _, m := range months {
			if !m.full() {
				continue
			}
			cost, err := replayElectricity(m.Readings, m.Start, m.End, pc.Daily, func(time.Time) (float64, error) { return pc.Anytime, nil })
			if err != nil {
				return nil, err
			}
			powerCompareTotal += cost
			powerCompareCount++
		}
		if powerCompareCount > 0 {
			base := powerCompareTotal / float64(powerCompareCount)
			note := fmt.Sprintf("Power Compare explicitly labels this card approximate; its $%.2f/30-day example equals $%.4f/day × %d days + $%.4f/kWh × %.0f default kWh. The displayed rates have no stated GST basis or ICP qualification and are applied as displayed to actual half-hour consumption using the Anytime rate; other TOU values lack a public time schedule. Not a Pulse quote. The $%.2f credit is for new residential customers through %s with a 12-month minimum term and pro-rata repayment on early exit.", pc.Estimate, pc.Daily, pc.PeriodDays, pc.Anytime, pc.Usage, pc.Credit, pc.CreditExpires)
			if schedule, err := pulsePricePromise(root); err != nil {
				return nil, err
			} else if schedule != nil {
				note += fmt.Sprintf(" Official Pulse Price Promise schedule (%s) says any signup discount is applied monthly for 12 months and is nontransferable. It says energy rates include %s; %s. It also publishes an optional $%.2f late-payment fee if %s. The schedule publishes no numeric energy rates. No separate levy was added to this third-party reference.", schedule.Source, strings.Join(schedule.Components, ", "), schedule.DeliveryPassThrough, schedule.LatePaymentFee, schedule.LatePaymentCondition)
			}
			costs = append(costs, publishedCost{Retailer: "Pulse Energy Alliance", Name: "Price Promise Standard (Power Compare approximate anytime reference)", Source: pc.Source, Monthly: base, Basis: "Third-party consumer-facing daily and anytime values replayed over actual half-hour consumption; GST basis not stated", Note: note, Unconditional: false})
			if pc.CreditExpires != "" {
				if expiry, err := time.ParseInLocation("2006-01-02", pc.CreditExpires, nz); err == nil && !time.Now().In(nz).After(expiry.Add(24*time.Hour)) {
					costs = append(costs, publishedCost{Retailer: "Pulse Energy Alliance", Name: "Price Promise Standard (12-month credit-amortized reference)", Source: pc.Source, Monthly: base - pc.Credit/float64(pc.ContractMonths), Basis: "Power Compare approximate anytime reference, with $180 joining credit spread over the advertised 12-month minimum", Note: note + " The one-time credit is shown as a 12-month average, not as a recurring tariff discount.", Unconditional: false})
				}
			}
		}
	}
	return costs, nil
}

func stackPublicRate(root string) (*stackPublishedRate, error) {
	var all map[string]struct {
		Status string               `json:"status"`
		Rates  []stackPublishedRate `json:"rates"`
	}
	raw, err := os.ReadFile(filepath.Join(root, "public-scraping-a.json"))
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if err = json.Unmarshal(raw, &all); err != nil {
		return nil, err
	}
	entry, ok := all["Stack Energy"]
	if !ok || entry.Status != "scraped" || len(entry.Rates) != 1 || !strings.Contains(entry.Rates[0].TaxBasis, "GST-exclusive") {
		return nil, nil
	}
	rate := entry.Rates[0]
	if rate.DailyUnit != "NZD/day" || rate.VolumeUnit != "NZD/kWh" || !validMarketAmount(rate.Daily) || !validMarketAmount(rate.Volume) {
		return nil, nil
	}
	// C+nergy quotes these rates before GST and before its $0.0019/kWh levy.
	rate.Daily *= 1.15
	rate.Volume = (rate.Volume + 0.0019) * 1.15
	return &rate, nil
}

// Stack/C+nergy exposes the configured-ICP residential rates through its
// public RPC. With GST and levy added they are a complete displayed daily and
// usage tariff and belong in the same observed-month ranking as rate cards.
func stackMonthlyCosts(root string, months []observedMonth) ([]publishedCost, error) {
	rate, err := stackPublicRate(root)
	if err != nil {
		return nil, err
	}
	if rate == nil || len(months) == 0 {
		return nil, nil
	}
	const source = "https://qgnbvaayrqqwhkiwzmbx.supabase.co/rest/v1/rpc/get_public_intake_rates"
	total, count := 0.0, 0
	for _, m := range months {
		if !m.full() {
			continue
		}
		cost, err := replayElectricity(m.Readings, m.Start, m.End, rate.Daily, func(time.Time) (float64, error) { return rate.Volume, nil })
		if err != nil {
			return nil, err
		}
		total += cost
		count++
	}
	if count == 0 {
		return nil, nil
	}
	return []publishedCost{{Retailer: "Stack Energy", Name: "C+nergy Residential ICP tariff", Source: source, Monthly: total / float64(count), Basis: "Public configured-ICP daily and usage rates, plus GST and EA levy, applied to actual half-hour consumption", Note: "The public rate RPC returned $2.60/day and $0.21/kWh, which C+nergy quotes before GST and its $0.0019/kWh levy. The response gives no effective date.", Unconditional: true}}, nil
}

// This comparison uses public prices and does not submit applications. Only a
// documented restriction or incomplete cost schedule excludes an offer.
// Use the same rules for register-specific offers in the ranking and market
// coverage. Check evidence for this ICP before treating it as having no
// controlled register.
func normalizePublishedMarket(d DirectMarket) DirectMarket {
	noControlled := false
	for _, c := range d.Catalogues {
		for _, r := range c.ConditionalRates {
			if r.ExactICP && r.ControlledRegisterAbsent {
				noControlled = true
			}
		}
	}
	if !noControlled {
		return d
	}
	d.Catalogues = append([]DirectCatalogue(nil), d.Catalogues...)
	for i, c := range d.Catalogues {
		if canonicalRetailer(c.Retailer) != "hanergy" {
			continue
		}
		c.ConditionalRates = append([]ConditionalRate(nil), c.ConditionalRates...)
		for j, r := range c.ConditionalRates {
			if r.ControlledRate == nil || !r.ExactICP || r.PeakSchedule != "Anytime; separate controlled register" {
				continue
			}
			r.PeakSchedule = "Anytime"
			r.OffPeak = r.Peak
			r.PublishedComplete = true
			if strings.Contains(strings.ToLower(r.Name), "low user") {
				r.Restriction = "Low-user usage and residence requirements"
			}
			c.ConditionalRates[j] = r
		}
		d.Catalogues[i] = c
	}
	return d
}

func publishedCosts(d DirectMarket, months []observedMonth, kwh float64) []publishedCost {
	var costs []publishedCost
	d = normalizePublishedMarket(d)
	add := func(retailer, source string, r ConditionalRate) {
		adonisPublished := canonicalRetailer(retailer) == "gallagher & co consultants" && (r.Name == "Standard Everyday" || r.Name == "Time of Use" || r.Name == "Go Green (solar)")
		if (!r.PublishedComplete && !adonisPublished) || !strings.HasPrefix(source, "https://") || strings.ContainsAny(retailer+r.Name+source, "|\r\n") {
			return
		}
		if r.Restriction != "" {
			if r.Restriction != "Low-user usage and residence requirements" || kwh > 8000 {
				return
			}
			// Keep the low-user rate as a scenario until annual consumption and
			// residence are confirmed.
			return
		}
		// Validate the cap over the contiguous window before pricing individual
		// months, since a seven-day window can cross a calendar-month boundary.
		if r.FreeUsageWeeklyLimitKWh > 0 && len(months) > 0 {
			combined := observedMonth{Start: months[0].Start, End: months[len(months)-1].End}
			for _, m := range months {
				combined.Readings = append(combined.Readings, m.Readings...)
			}
			electricity := r
			electricity.AnnualFee = 0
			if _, err := conditionalObservedCost(electricity, combined); err != nil {
				return
			}
		}
		total, n := 0.0, 0
		for _, m := range months {
			if !m.full() {
				continue
			}
			v, err := monthlyHouseholdCost(r, m)
			if err != nil || !v.Complete {
				return
			}
			total += v.Electricity + v.MandatoryOther
			n++
		}
		if n == 0 {
			return
		}
		note := "Published recurring charges"
		basis := "Published tariff applied to actual half-hour consumption"
		if adonisPublished {
			basis = "Official GST-inclusive advertised regional rates, applied as displayed; daily amount varies by location"
			note = "Published advertised rates; location-specific daily variation disclosed, daily amount used as displayed. Fee schedule contains event-based charges; no recurring charge assumed."
		}
		if r.WeeklyInvoiceFee != nil {
			note += "; weekly fee prorated by day"
		}
		if r.BroadbandOngoingMonthly != nil {
			note += "; mandatory broadband included"
		}
		unconditional := r.Restriction == "" && !adonisPublished && !strings.Contains(strings.ToLower(r.Name), "evhome") && !strings.Contains(strings.ToLower(r.Name), "conditional")
		if adonisPublished && r.Name != "Go Green (solar)" {
			unconditional = true
		}
		cost := publishedCost{Retailer: retailer, Name: r.Name, Source: source, Monthly: total / float64(n), Basis: basis, Note: note, Unconditional: unconditional, FirstYearCredit: introCredit(r)}
		if canonicalRetailer(retailer) == "powershop" {
			// Powershop customers buy a Staying Power pack each month; the
			// saving is what the packs on this account actually realised.
			if saving := stayingPowerMonthlyDiscount(); saving > 0 {
				cost.MonthlyDiscount = saving
				cost.Note += fmt.Sprintf("; includes a $%.2f/month Staying Power pack saving, the average realised on this account, which needs a pack bought every month", saving)
			}
		}
		costs = append(costs, cost)
	}
	for _, r := range d.Rates {
		if r.GSTInclusive {
			add(r.Retailer, r.Source, ConditionalRate{Name: r.Name, Daily: r.Daily, Peak: r.Flat, OffPeak: r.Flat, PeakSchedule: "Anytime", PublishedComplete: r.PublishedComplete, Restriction: r.Restriction})
		}
	}
	for _, c := range d.Catalogues {
		for _, r := range c.ConditionalRates {

			source := c.Source
			if canonicalRetailer(c.Retailer) == "hanergy" && strings.HasPrefix(r.Name, "Freedom ") {
				source = "https://hanergy.nz/join/"
			}
			add(c.Retailer, source, r)
		}
	}
	sort.SliceStable(costs, func(i, j int) bool { return costs[i].Monthly < costs[j].Monthly })
	return costs
}

// Price the current Powershop tariff on exactly the same full months as
// the advertised plans. Pack discounts are conditional, never guaranteed.
func powershopMonthlyCosts(c *powershopRatecard, months []observedMonth) ([]publishedCost, error) {
	if c == nil {
		return nil, nil
	}
	var costs []publishedCost
	for _, key := range []string{"Standard User, Standard Power Rates", "Standard User, Special Rates"} {
		plan := c.Plans[key]
		total, count := 0.0, 0
		for _, m := range months {
			if !m.full() {
				continue
			}
			v, err := replayElectricity(m.Readings, m.Start, m.End, plan.Daily, func(at time.Time) (float64, error) {
				t := at.In(nz)
				band := "Off Peak"
				h := t.Hour()
				if t.Weekday() != time.Saturday && t.Weekday() != time.Sunday && ((h >= 7 && h < 11) || (h >= 17 && h < 21)) {
					band = "Peak"
				}
				return plan.Rates[band][int(t.Month())-1], nil
			})
			if err != nil {
				return nil, err
			}
			total += v
			count++
		}
		if count == 0 {
			continue
		}
		name, note := "Standard Power (current tariff, no packs)", "Current seasonal tariff; no future pack savings assumed"
		if key == "Standard User, Special Rates" {
			name = "Special rates (conditional)"
			note = "Scenario only: all required packs and advertised discounts"
		}
		costs = append(costs, publishedCost{Retailer: "Powershop", Name: name, Source: c.Source, Monthly: total / float64(count), Basis: "Current authenticated tariff applied to actual half-hour consumption", Note: note, Unconditional: key == "Standard User, Standard Power Rates"})
	}
	return costs, nil
}

func plusPriceMatchScenario(reference []publishedCost) []publishedCost {
	for _, cost := range reference {
		if cost.Retailer != "Powershop" || cost.Name != "Standard Power (current tariff, no packs)" {
			continue
		}
		return []publishedCost{{Retailer: "Plus Energy / Community Power", Name: "Conditional current-rate price-match scenario", Source: "https://communitypower.co.nz/about-us/faqs/", Monthly: cost.Monthly, Basis: "Conditional public promise to match current electricity rates or less, estimated using the household's current Powershop tariff", Note: "Not a published Plus tariff or guaranteed quote: Community Power says it may be unable to match some low rates and may decline a switch. Assumes its price-match is available for this existing tariff; donation is included within its kWh rate, not added separately.", Unconditional: false}}
	}
	return nil
}

// Reprice eligible imported EIEP plans on the same complete months as
// directly published tariffs. One-off credits and setup fees are not recurring.
func importedMonthlyCosts(root, icp, network string, today time.Time, months []observedMonth) ([]publishedCost, error) {
	var costs []publishedCost
	seen := map[string]bool{}
	for _, name := range []string{"plans.json", "generated-plans.json"} {
		raw, err := os.ReadFile(filepath.Join(root, "data", name))
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return nil, err
		}
		var plans []Plan
		if err = json.Unmarshal(raw, &plans); err != nil {
			return nil, err
		}
		for _, p := range plans {
			if validatePlan(p, today, icp, network) != nil || !strings.HasPrefix(p.Source, "https://") || strings.ContainsAny(p.Retailer+p.Name+p.Source, "|\r\n") {
				continue
			}
			key := canonicalRetailer(p.Retailer) + "\x00" + p.ID
			if seen[key] {
				continue
			}
			total, count := 0.0, 0
			valid := true
			for _, m := range months {
				if !m.full() {
					continue
				}
				v, e := replayElectricity(m.Readings, m.Start, m.End, p.Daily, func(t time.Time) (float64, error) { return price(p, t) })
				if e != nil {
					valid = false
					break
				}
				total += v - p.AnnualCredit/12
				count++
			}
			if valid && count > 0 && total >= 0 {
				seen[key] = true
				costs = append(costs, publishedCost{Retailer: p.Retailer, Name: p.Name, Source: p.Source, Monthly: total / float64(count), Basis: "Current EIEP tariff applied to actual half-hour consumption", Note: "Imported recurring tariff; excludes one-off credits and charges", Unconditional: true})
			}
		}
	}
	return costs, nil
}

func writePublishedRanking(w io.Writer, d DirectMarket, months []observedMonth, kwh float64, extra ...publishedCost) {
	costs := append(publishedCosts(d, months, kwh), extra...)
	if len(costs) == 0 {
		return
	}
	sort.SliceStable(costs, func(i, j int) bool { return costs[i].Effective() < costs[j].Effective() })
	completeMonths := 0
	for _, month := range months {
		if month.full() {
			completeMonths++
		}
	}
	fmt.Fprintf(w, "\n## Published electricity prices by recurring monthly cost\n\nAll rows use the same %d complete calendar months of observed usage, without extrapolating to a full year. Official advertised amounts are used as displayed. When wholesale charges are unavailable, the ranking uses sourced proxies and labels the resulting costs as estimates. One-off fees and hardware are listed separately. The ranking covers only the plans and scenarios shown.\n\n| Retailer / plan | Average full month | Basis and assumptions |\n|---|---:|---|\n", completeMonths)
	var best *publishedCost
	for _, c := range costs {
		if c.Unconditional && best == nil {
			v := c
			best = &v
		}
		basis := strings.TrimSpace(c.Basis + ". " + c.Note)
		if c.FirstYearCredit > 0 || c.MonthlyDiscount > 0 {
			basis += fmt.Sprintf(" First-year cost after credits and discounts; the plain tariff is $%.2f/month, with $%.2f of sign-up credit and $%.2f/month of recurring discount.", c.Monthly, c.FirstYearCredit, c.MonthlyDiscount)
		}
		fmt.Fprintf(w, "| [%s](%s) — %s | $%.2f | %s |\n", c.Retailer, c.Source, c.Name, c.Effective(), basis)
	}
	if best != nil {
		fmt.Fprintf(w, "\n**Cheapest comparable first-year plan: [%s](%s) — %s ($%.2f/month).** This is the lowest price among the plans ranked without conditions. The report ranks estimates and conditional hardware scenarios separately, with no guarantee of savings. The comparison does not cover the whole market.\n", best.Retailer, best.Source, best.Name, best.Effective())
	}
}
