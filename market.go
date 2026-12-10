package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

type MarketPlan struct {
	Retailer, Name, Terms, Signup string
	Annual, IntroCredit           float64
	Daily, Flat                   *float64
	Excluded                      bool
}

type MarketPublicRate struct {
	Retailer, Source, Note string
	Daily, Flat            float64
}

type MarketComparison struct {
	Source, VerifiedOn, ICP, BillStart, BillEnd, CurrentRetailer, CurrentPlan string
	BillKWh, BillPaid, ForecastKWh                                            float64
	Method                                                                    string
	Plans                                                                     []MarketPlan
	PublicRate                                                                *MarketPublicRate
}

func validMarketAmount(n float64) bool { return finite(n) && n >= 0 }

func validateMarket(m MarketComparison, c Household, bills []Bill, asOf time.Time) error {
	if m.ICP != c.ICP || m.CurrentRetailer != c.CurrentRetailer || m.CurrentPlan == "" || !strings.HasPrefix(m.Source, "https://") || !finite(m.ForecastKWh) || m.ForecastKWh <= 0 {
		return errors.New("comparison does not match household or source")
	}
	v, e := day(m.VerifiedOn)
	if e != nil || v.After(asOf) || asOf.Sub(v) > 31*24*time.Hour {
		return errors.New("comparison needs a fresh source")
	}
	if len(bills) == 0 {
		return errors.New("no matching invoice")
	}
	b := bills[len(bills)-1]
	if b.Start != m.BillStart || b.End != m.BillEnd || !validMarketAmount(m.BillKWh) || !validMarketAmount(m.BillPaid) || math.Abs(m.BillKWh-b.KWh) > .01 || math.Abs(m.BillPaid-b.Paid) > .01 {
		return errors.New("source invoice differs from latest imported bill")
	}
	current := 0
	seen := map[string]bool{}
	for _, p := range m.Plans {
		k := p.Retailer + "|" + p.Name
		if p.Retailer == "" || p.Name == "" || seen[k] || !validMarketAmount(p.Annual) || !validMarketAmount(p.IntroCredit) || p.IntroCredit > p.Annual {
			return errors.New("invalid market estimate")
		}
		seen[k] = true
		if (p.Daily == nil) != (p.Flat == nil) || p.Daily != nil && (!validMarketAmount(*p.Daily) || !validMarketAmount(*p.Flat)) {
			return errors.New("invalid flat tariff")
		}
		if p.Retailer == m.CurrentRetailer && p.Name == m.CurrentPlan {
			current++
			if p.IntroCredit != 0 || p.Excluded {
				return errors.New("current retailer cannot use an introductory credit")
			}
		}
	}
	if current != 1 {
		return errors.New("missing or ambiguous current plan")
	}
	if r := m.PublicRate; r != nil && (!strings.HasPrefix(r.Source, "https://") || r.Retailer == "" || !validMarketAmount(r.Daily) || !validMarketAmount(r.Flat)) {
		return errors.New("invalid general advertised rate")
	}
	return nil
}

func flatInvoiceCost(b BillBaseline, daily, flat float64) float64 {
	return float64(b.Days)*daily + b.KWh*flat
}

func writeMarketComparison(w io.Writer, root string, c Household, bills []Bill, start, end time.Time) error {
	asOf, _ := day(time.Now().In(nz).Format("2006-01-02"))
	b, e := billBaseline(bills, start, end)
	if e != nil {
		return e
	}
	raw, e := os.ReadFile(filepath.Join(root, "data", "market-comparison.json"))
	if os.IsNotExist(e) {
		return writeCoverage(w, root, MarketComparison{ICP: c.ICP}, b, asOf)
	}
	if e != nil {
		return e
	}
	var m MarketComparison
	if e = json.Unmarshal(raw, &m); e != nil {
		return e
	}
	if e = validateMarket(m, c, bills, asOf); e != nil {
		fmt.Fprintf(w, "\n## External market comparison\n\nNot current: %s.\n", e)
		return writeCoverage(w, root, MarketComparison{ICP: c.ICP}, b, asOf)
	}
	sort.SliceStable(m.Plans, func(i, j int) bool { return m.Plans[i].Annual < m.Plans[j].Annual })
	var current MarketPlan
	var best *MarketPlan
	for i := range m.Plans {
		p := &m.Plans[i]
		if p.Retailer == m.CurrentRetailer && p.Name == m.CurrentPlan {
			current = *p
		}
		if best == nil && !p.Excluded {
			best = p
		}
	}
	fmt.Fprintf(w, "\n## Billy's estimated annual costs\n\nWattsnipe uses Billy's modelled costs only to cross-check pricing, outside the recommendation ranking. Billy's estimates do not come from independent retailer quotes.\n\nSource: [%s](%s), checked %s using the invoice for %s to %s (%g kWh, $%.2f). Billy displayed %d plans. The forecast assumes %.0f kWh/year and estimates when that electricity is used. It does not use a year of measured half-hourly consumption. Amounts include GST; some source prices are rounded.\n", m.Source, m.Source, m.VerifiedOn, m.BillStart, m.BillEnd, m.BillKWh, m.BillPaid, len(m.Plans), m.ForecastKWh)
	if m.Method != "" {
		fmt.Fprintln(w, "\nRetrieved automatically from the existing Billy results page. The retailer's effective dates and whether Billy recalculates cached profiles are not independently verified.")
	}
	if best != nil {
		delta := current.Annual - best.Annual
		fmt.Fprintf(w, "\n**Lowest Billy model estimate (cross-validation only): %s — %s.** $%.2f/year ($%.2f/month); $%.2f/year ($%.2f/month) below Billy's estimate for the current plan. This is not a verified saving or a recommendation.\n", best.Retailer, best.Name, best.Annual, best.Annual/12, delta, delta/12)
		if best.Daily != nil && b.Days > 0 {
			cost := flatInvoiceCost(b, *best.Daily, *best.Flat)
			fmt.Fprintf(w, "\nQuoted tariff: $%.4f/day + %.2f cents/kWh. Repricing the same %d observed billed days at this tariff gives $%.2f versus $%.2f actually paid.\n", *best.Daily, *best.Flat*100, b.Days, cost, b.Paid)
			if cost > b.Paid {
				fmt.Fprintln(w, "\nEven Billy's lowest estimate gives a higher cost for the observed period. Use the same consumption to compare official published tariffs. Annual totals need a full year of data.")
			}
		}
	}
	fmt.Fprintln(w, "\n| Retailer / plan | Annual estimate | Monthly equivalent | First year* | Annual difference vs current | Terms |\n|---|---:|---:|---:|---:|---|")
	for _, p := range m.Plans {
		fmt.Fprintf(w, "| %s — %s | $%.2f | $%.2f | $%.2f | %+.2f | %s |\n", p.Retailer, p.Name, p.Annual, p.Annual/12, p.Annual-p.IntroCredit, p.Annual-current.Annual, p.Terms)
	}
	fmt.Fprintln(w, "\n*First-year estimate deducts separately verified introductory credits only, subject to eligibility; unverified offers, bundles and ineligible plans are not recommended. Annual estimates assume current tariffs remain unchanged.")
	if b.Days > 0 {
		fmt.Fprintln(w, "\n## Observed-period flat-rate replay\n\nThe replay applies today's rates to the same invoiced consumption and covers only the observed period.\n\n| Plan | Actual-period cost | Difference vs actual paid |\n|---|---:|---:|")
		fmt.Fprintf(w, "| Current actual invoices (%d days, %.1f kWh) | $%.2f | — |\n", b.Days, b.KWh, b.Paid)
		for _, p := range m.Plans {
			if p.Daily == nil || p.Excluded {
				continue
			}
			v := flatInvoiceCost(b, *p.Daily, *p.Flat)
			fmt.Fprintf(w, "| %s — %s | $%.2f | %+.2f |\n", p.Retailer, p.Name, v, v-b.Paid)
		}
		if r := m.PublicRate; r != nil {
			v := flatInvoiceCost(b, r.Daily, r.Flat)
			fmt.Fprintf(w, "\nAdvertised rate (no property-specific quote): [%s](%s), $%.4f/day and %.2f cents/kWh. Same billed period would cost $%.2f (difference %+.2f). %s\n", r.Retailer, r.Source, r.Daily, r.Flat*100, v, v-b.Paid, r.Note)
		}
	}
	return writeCoverage(w, root, m, b, asOf)
}
