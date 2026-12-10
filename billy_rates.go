package main

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type billyCharge struct {
	Label    string
	Quantity float64
	Unit     string
	Rate     float64
	Cost     float64
}

type billyPlanRates struct {
	Retailer, Name, Terms string
	Annual, IntroCredit   float64
	Excluded              bool
	Charges               []billyCharge
}

type billyRates struct {
	VerifiedOn, ICP, Source string
	ForecastKWh             float64
	Plans                   []billyPlanRates
}

// billyMonthlyCosts prices Billy's modelled plans over the observed usage. A
// plan is added only for a retailer nothing else in the ranking covers, so an
// exact retailer quote always wins over Billy's model. Billy's usage split
// across time bands is its own, so a plan with several usage rates is priced
// at its blended rate and kept out of the unconditional recommendation.
func billyMonthlyCosts(root, icp string, months []observedMonth, covered map[string]bool, asOf time.Time) ([]publishedCost, error) {
	raw, err := os.ReadFile(filepath.Join(root, "data", "billy-rates.json"))
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var b billyRates
	if err = json.Unmarshal(raw, &b); err != nil {
		return nil, err
	}
	verified, err := day(b.VerifiedOn)
	if err != nil || b.ICP != icp || !strings.HasPrefix(b.Source, "https://") || verified.After(asOf) || asOf.Sub(verified) > 14*24*time.Hour {
		return nil, nil
	}
	var costs []publishedCost
	for _, p := range b.Plans {
		if covered[canonicalRetailer(p.Retailer)] || p.Retailer == "" || p.Name == "" || !validMarketAmount(p.IntroCredit) {
			continue
		}
		var dailyCost, dailyDays, usageCost float64
		usageBands, dailyLines, wholeLines := 0, 0, 0
		for _, c := range p.Charges {
			if !validMarketAmount(c.Quantity) || !validMarketAmount(c.Cost) || c.Quantity <= 0 {
				dailyLines = -100
				break
			}
			switch c.Unit {
			case "days":
				dailyCost += c.Cost
				dailyDays = max(dailyDays, c.Quantity)
				dailyLines++
			case "kWh":
				usageCost += c.Cost
				usageBands++
				// A line covering all of Billy's forecast use is a flat rate or a
				// per-kWh add-on such as the levy; lines that split the use are bands.
				if math.Abs(c.Quantity-b.ForecastKWh) < 1 {
					wholeLines++
				}
			}
		}
		if dailyLines < 1 || usageBands < 1 || dailyDays <= 0 || b.ForecastKWh <= 0 {
			continue
		}
		daily, usage := dailyCost/dailyDays, usageCost/b.ForecastKWh
		flat := wholeLines == usageBands
		total, n := 0.0, 0
		for _, m := range months {
			if m.full() {
				total += float64(m.days())*daily + m.kwh()*usage
				n++
			}
		}
		if n == 0 {
			continue
		}
		note := fmt.Sprintf("Billy's modelled GST-inclusive rates for this ICP: $%.4f/day and %.2f¢/kWh", daily, usage*100)
		if !flat {
			note += " blended across Billy's own time-of-use split, so the figure is approximate"
		}
		if p.Terms != "" {
			note += ". " + publicOfferText(p.Terms)
		}
		costs = append(costs, publishedCost{
			Retailer: p.Retailer, Name: p.Name + " (Billy)", Source: b.Source,
			Monthly: total / float64(n), Basis: "Billy-modelled rates applied to actual half-hour consumption",
			Note: note, Unconditional: !p.Excluded && flat && dailyLines == 1,
			FirstYearCredit: p.IntroCredit,
		})
	}
	return costs, nil
}
