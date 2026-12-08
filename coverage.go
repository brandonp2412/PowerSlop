package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

type RetailerCoverage struct {
	Region, Period, Source string
	Total                  int
	Traders                []struct {
		Name        string
		Connections int
	}
}

type DirectRate struct {
	Retailer, Name, Region, Source, Note string
	Daily, Flat                          float64
	GSTInclusive                         bool
	PublishedComplete                    bool
	Restriction                          string
}

type ConditionalRate struct {
	ID                        string
	Bands                     []Band
	FreeUsageWeeklyLimitKWh   float64
	Name, PeakSchedule, Note  string
	Daily, Peak, OffPeak      float64
	AnnualFee                 float64
	BroadbandFirstYear        *float64
	BroadbandOngoingMonthly   *float64
	BroadbandPromoMonthly     *float64
	BroadbandPromoMonths      int
	IntroBundleDaily          *float64
	IntroCreditOnce           *float64
	IntroCreditMonthly        *float64
	IntroCreditMonths         int
	WeeklyInvoiceFee          *float64
	ControlledRate            *float64
	PaymentCardFee            *float64
	PaymentMerchantFee        *float64
	ClosureFee                *float64
	ExactICP                  bool
	PublishedComplete         bool
	Restriction               string
	ControlledRegisterAbsent  bool
	StandardInstallFree       bool
	WeeklyInvoiceGSTInclusive bool
}

type DirectCatalogue struct {
	Retailer, Source, Status string
	Plans                    []struct{ Name, ID string }
	ConditionalRates         []ConditionalRate
	RegionalTariffs          []RegionalTariff
	Components               []DirectComponent
}

type DirectComponent struct {
	Label, Unit, Currency, TaxBasis, Source string
	EffectiveFrom                           string `json:",omitempty"`
	Amount                                  float64
}

type RegionalTariff struct {
	Area, Network, DayNightSchedule, NightBoostEligibility, SolarBuybackNote string
	GSTInclusive                                                             bool
	Plans                                                                    []RegionalPricePlan
}

type RegionalPricePlan struct {
	Name, Restriction                          string
	AnnualThresholdKWh                         float64
	Daily, Uncontrolled, Controlled, Composite float64
	Day, Night, NightBoost, SolarBuyback       float64
}

type DirectMarket struct {
	VerifiedOn, Region, ICPHash string
	Rates                       []DirectRate
	Catalogues                  []DirectCatalogue
}

func canonicalRetailer(s string) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "mercury nz":
		return "mercury"
	case "genesis":
		return "genesis energy"
	case "pulse energy":
		return "pulse energy alliance"
	case "2degrees", "2degrees power":
		return "switch"
	case "nau mai rā", "nau mai ra":
		return "for our good"
	case "adonis energy":
		return "gallagher & co consultants"
	case "community power":
		return "plus energy"
	case "c+nergy", "stack power":
		return "stack energy"
	case "globug":
		return "glo-bug"
	default:
		return strings.ToLower(strings.TrimSpace(s))
	}
}

func readOptionalJSON(root, name string, d any) (bool, error) {
	raw, e := os.ReadFile(filepath.Join(root, "data", name))
	if os.IsNotExist(e) {
		return false, nil
	}
	if e != nil {
		return false, e
	}
	return true, json.Unmarshal(raw, d)
}

func writeCoverage(w io.Writer, root string, m MarketComparison, b BillBaseline, asOf time.Time) error {
	var c RetailerCoverage
	ok, e := readOptionalJSON(root, "retailer-coverage.json", &c)
	if e != nil || !ok {
		return e
	}
	if c.Region != "Auckland" || !strings.HasPrefix(c.Source, "https://www.emi.ea.govt.nz/") || len(c.Traders) == 0 || c.Total <= 0 {
		return fmt.Errorf("invalid coverage source")
	}
	var direct DirectMarket
	_, e = readOptionalJSON(root, "direct-market.json", &direct)
	if e != nil {
		return e
	}
	d, e := day(direct.VerifiedOn)
	if e != nil || d.After(asOf) || asOf.Sub(d) > 31*24*time.Hour || direct.Region != c.Region || (m.ICP != "" && direct.ICPHash != fmt.Sprintf("%x", sha256.Sum256([]byte(m.ICP)))) {
		direct = DirectMarket{}
	}
	priced := map[string]string{}
	for _, p := range m.Plans {
		priced[canonicalRetailer(p.Retailer)] = "Billy"
	}
	for _, r := range direct.Rates {
		if !r.GSTInclusive || !validMarketAmount(r.Daily) || !validMarketAmount(r.Flat) || r.Retailer == "" || r.Name == "" || !strings.HasPrefix(r.Source, "https://") {
			return fmt.Errorf("invalid direct rate")
		}
		k := canonicalRetailer(r.Retailer)
		if priced[k] == "Billy" {
			priced[k] = "Billy + direct"
		} else if priced[k] == "" {
			priced[k] = "Direct regional rate"
		}
	}
	// Use the matched plan as independent evidence of the current customer’s tariff only.
	card, err := loadPowershopRatecard(root, m.ICP, asOf.AddDate(0, 0, 1).Add(-time.Nanosecond))
	if err != nil {
		return err
	}
	if card != nil {
		priced["powershop"] = "Independent current-plan tariff (invoice-reconciled)"
	}
	status := map[string]string{}
	for _, r := range direct.Catalogues {
		if strings.HasPrefix(r.Source, "https://") {
			status[canonicalRetailer(r.Retailer)] = r.Status + " ([source](" + r.Source + "))"
		} else {
			status[canonicalRetailer(r.Retailer)] = r.Status
		}
	}
	direct = normalizePublishedMarket(direct)
	complete := map[string]bool{}
	for _, r := range direct.Rates {
		if r.PublishedComplete && r.Restriction == "" {
			complete[canonicalRetailer(r.Retailer)] = true
		}
	}
	conditionalCount := 0
	conditionalRetailers := map[string]bool{}
	for _, c := range direct.Catalogues {
		for _, r := range c.ConditionalRates {
			if r.Name == "" || r.PeakSchedule == "" || r.Note == "" || !strings.HasPrefix(c.Source, "https://") || strings.ContainsAny(r.Name+r.PeakSchedule+r.Note+c.Retailer+c.Source, "|\r\n") || !validMarketAmount(r.Daily) || !validMarketAmount(r.Peak) || !validMarketAmount(r.OffPeak) || !validMarketAmount(r.AnnualFee) || (r.BroadbandFirstYear != nil && !validMarketAmount(*r.BroadbandFirstYear)) {
				return fmt.Errorf("invalid conditional tariff")
			}
			if conditionalCount == 0 {
				fmt.Fprintln(w, "\n## Published conditional tariff evidence\n\nThe table lists published conditional rates, partial charges and restrictions. The comparison applies supported official schedules to actual meter readings and models missing wholesale charges separately using named proxies and sensitivity estimates. Broadband charges are listed separately.\n\n| Retailer / plan | Daily | Peak | Off-peak | Published annual fee | First-year broadband | Conditions |\n|---|---:|---:|---:|---:|---:|---|")
			}
			conditionalCount++
			if r.PublishedComplete && r.Restriction == "" {
				complete[canonicalRetailer(c.Retailer)] = true
			}
			conditionalRetailers[canonicalRetailer(c.Retailer)] = true
			broadband := "—"
			if r.BroadbandFirstYear != nil {
				broadband = fmt.Sprintf("$%.2f", *r.BroadbandFirstYear)
			}
			fmt.Fprintf(w, "| [%s](%s) — %s | $%.4f | %.2f¢ | %.2f¢ | %s | %s | %s; %s |\n", c.Retailer, c.Source, r.Name, r.Daily, r.Peak*100, r.OffPeak*100, annualFeeLabel(r.AnnualFee), broadband, r.PeakSchedule, r.Note)
		}
	}
	if e := remainingCoverage(w, root, asOf, status, m.ICP); e != nil {
		return e
	}
	if e := wholesaleSixCoverage(w, root, asOf, status); e != nil {
		return e
	}
	if len(direct.Rates) > 0 {
		fmt.Fprintln(w, "\n## Direct retailer rates — regional evidence\n\n| Retailer / plan | Daily | Per kWh | Observed-bill replay |\n|---|---:|---:|---:|")
		for _, r := range direct.Rates {
			replay := "—"
			if b.Days > 0 {
				replay = fmt.Sprintf("$%.2f", flatInvoiceCost(b, r.Daily, r.Flat))
			}
			fmt.Fprintf(w, "| [%s](%s) — %s | $%.4f | %.2f¢ | %s |\n", r.Retailer, r.Source, r.Name+" — "+r.Note, r.Daily, r.Flat*100, replay)
		}
		fmt.Fprintln(w, "\nThe comparison uses applicable advertised regional prices without Billy’s usage assumptions. The table includes disclosed restrictions and charges.")
		writeLocalRateDiscrepancy(w, direct, m, b)
	}
	sort.Slice(c.Traders, func(i, j int) bool { return c.Traders[i].Connections > c.Traders[j].Connections })
	categories := map[string]string{}
	counts := map[string]int{}
	connections := 0
	seen := map[string]bool{}
	exact := map[string]bool{}
	// A rate is exact only if the direct evidence matches the property.
	if m.ICP != "" && direct.ICPHash == fmt.Sprintf("%x", sha256.Sum256([]byte(m.ICP))) {
		for _, c := range direct.Catalogues {
			for _, r := range c.ConditionalRates {
				if strings.Contains(strings.ToLower(r.Note), "exact icp") ||
					strings.Contains(strings.ToLower(r.Note), "exact residential icp") {
					exact[canonicalRetailer(c.Retailer)] = true
				}
			}
		}
	}
	stackRate, err := stackPublicRate(root)
	if err != nil {
		return err
	}
	if stackRate != nil {
		exact["stack energy"] = true
		status["stack energy"] = "Public configured-ICP rates $" + fmt.Sprintf("%.2f/day + $%.2f/kWh", stackRate.Daily, stackRate.Volume) + "; including GST and EA levy; effective date not stated ([rate API](https://qgnbvaayrqqwhkiwzmbx.supabase.co/rest/v1/rpc/get_public_intake_rates))"
	}
	var ws wholesaleMarket
	if ok, err := readOptionalJSON(root, "wholesale-six-market.json", &ws); err != nil {
		return err
	} else if ok {
		if d, err := day(ws.VerifiedOn); err == nil && !d.After(asOf) && asOf.Sub(d) <= 31*24*time.Hour && ws.Region == c.Region {
			for _, r := range ws.Catalogues {
				if len(r.Fees) > 0 {
					conditionalRetailers[canonicalRetailer(r.Retailer)] = true
				}
			}
		}
	}
	for _, t := range c.Traders {
		k := canonicalRetailer(t.Name)
		if k == "" || t.Connections <= 0 || seen[k] {
			return fmt.Errorf("invalid retailer registry")
		}
		seen[k] = true
		category := "Unresolved"
		switch {
		case strings.HasPrefix(status[k], "ICP ineligible — supply unavailable"):
			category = "Confirmed ineligible"
		case strings.HasPrefix(priced[k], "Independent"):
			category = "Verified current-customer tariff"
		case complete[k]:
			category = "Complete independently verified offer"
		case exact[k]:
			category = "Exact ICP rates — partial or restricted"
		case conditionalRetailers[k] || priced[k] == "Direct regional rate" || priced[k] == "Billy + direct":
			category = "Regional or partial pricing"
		}
		categories[k] = category
		counts[category]++
		if category == "Verified current-customer tariff" || category == "Complete independently verified offer" {
			connections += t.Connections
		}
	}
	fmt.Fprintf(w, "\n## Auckland market coverage\n\n**%d of %d active residential traders have a complete independent offer or verified current-customer tariff.** Source: [Electricity Authority market share](%s), %s. These traders serve %.2f%% of reported residential connections. Billy is excluded from independent coverage.\n\n", counts["Complete independently verified offer"]+counts["Verified current-customer tariff"], len(c.Traders), c.Source, c.Period, 100*float64(connections)/float64(c.Total))
	fmt.Fprintln(w, "| Independent evidence category | Traders |\n|---|---:|")
	for _, category := range []string{"Complete independently verified offer", "Verified current-customer tariff", "Exact ICP rates — partial or restricted", "Regional or partial pricing", "Confirmed ineligible", "Unresolved"} {
		fmt.Fprintf(w, "| %s | %d |\n", category, counts[category])
	}
	fmt.Fprintln(w, "\nApplicable published tariffs are comparable without account acceptance; incomplete prices and explicit restrictions are identified separately.")
	switches, switchSource, err := loadSwitchingAudit(root, c.Period, asOf)
	if err != nil {
		return err
	}
	if switches != nil {
		fmt.Fprintf(w, "[EA residential switching activity](%s): preceding 12 months ending %s, initiated switches excluding withdrawn and bulk transfers. Gains count customers acquired during that period. Eligibility is assessed separately. A dash means the source published no row.\n\n", switchSource, c.Period)
		fmt.Fprintln(w, "| Trader | Residential connections | Gains / losses | Coverage |\n|---|---:|---:|---|")
	} else {
		fmt.Fprintln(w, "| Trader | Residential connections | Coverage |\n|---|---:|---|")
	}
	for _, t := range c.Traders {
		k := canonicalRetailer(t.Name)
		s := categories[k]
		if status[k] != "" {
			s += " — " + status[k]
		}
		if categories[k] == "Unresolved" && status[k] == "" {
			s += " — Not yet priced"
		}
		if switches != nil {
			activity := "—"
			if row, ok := switches[k]; ok {
				activity = fmt.Sprintf("%d/%d", row.Gains, row.Losses)
			}
			fmt.Fprintf(w, "| %s | %d | %s | %s |\n", t.Name, t.Connections, activity, s)
		} else {
			fmt.Fprintf(w, "| %s | %d | %s |\n", t.Name, t.Connections, s)
		}
	}
	return nil
}

func annualFeeLabel(v float64) string {
	if v == 0 {
		return "—"
	}
	return fmt.Sprintf("$%.2f", v)
}
