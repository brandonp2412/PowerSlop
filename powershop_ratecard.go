package main

import (
	"crypto/sha256"
	"fmt"
	"io"
	"strings"
	"time"
)

type powershopCardPlan struct {
	Daily float64
	Rates map[string][]float64
}

type powershopRatecard struct {
	Source, VerifiedOn, Effective, ICPHash, Region, SHA256, AccountVerifiedAt string
	GSTInclusive, LeviesIncluded                                              bool
	SpecialDiscountAssumption                                                 int
	Plans                                                                     map[string]powershopCardPlan
	Audit                                                                     struct {
		InvoiceMatched, InvoiceWithheld, InvoiceDiscrepancies, ObservedDays                                 int
		ObservedStart, ObservedEnd                                                                          string
		ObservedKWh, StandardNZD, ConditionalSpecialNZD, MaxUsageDeltaNZD, BilledGrossNZD, RepricedGrossNZD float64
	}
}

func loadPowershopRatecard(root, icp string, now time.Time) (*powershopRatecard, error) {
	var c powershopRatecard
	ok, err := readOptionalJSON(root, "powershop-ratecard.json", &c)
	if err != nil || !ok {
		return nil, err
	}
	checked, e := day(c.VerifiedOn)
	effective, e2 := day(c.Effective)
	account, e3 := time.Parse(time.RFC3339Nano, c.AccountVerifiedAt)
	a := c.Audit
	start, e4 := day(a.ObservedStart)
	end, e5 := day(a.ObservedEnd)
	if e != nil || e2 != nil || e3 != nil || e4 != nil || e5 != nil || checked.After(now) || now.Sub(checked) > 72*time.Hour || effective.After(now) || account.After(now) || now.Sub(account) > 7*24*time.Hour || end.Before(start) || end.After(now) || a.ObservedDays < 1 || a.InvoiceMatched < 1 || a.InvoiceDiscrepancies != 0 || a.InvoiceWithheld < 0 || c.ICPHash != fmt.Sprintf("%x", sha256.Sum256([]byte(icp))) || c.Region != "Auckland North and West" || !c.GSTInclusive || !c.LeviesIncluded || !strings.HasPrefix(c.Source, "https://www.powershop.co.nz/public/Ratecards/") || strings.ContainsAny(c.Source, "|()\r\n") || len(c.SHA256) != 64 || c.SpecialDiscountAssumption < 0 || c.SpecialDiscountAssumption > 100 {
		return nil, nil
	}
	days := 0
	for d := start; !d.After(end); d = d.AddDate(0, 0, 1) {
		days++
	}
	if days != a.ObservedDays || a.MaxUsageDeltaNZD > .005 || a.ConditionalSpecialNZD > a.StandardNZD {
		return nil, fmt.Errorf("invalid Powershop ratecard audit")
	}
	for _, v := range []float64{a.ObservedKWh, a.StandardNZD, a.ConditionalSpecialNZD, a.MaxUsageDeltaNZD, a.BilledGrossNZD, a.RepricedGrossNZD} {
		if !validMarketAmount(v) {
			return nil, fmt.Errorf("invalid Powershop audit amount")
		}
	}
	standard, ok := c.Plans["Standard User, Standard Power Rates"]
	special, ok2 := c.Plans["Standard User, Special Rates"]
	if !ok || !ok2 {
		return nil, fmt.Errorf("missing Powershop standard-user pricing")
	}
	for _, p := range []powershopCardPlan{standard, special} {
		if !validMarketAmount(p.Daily) {
			return nil, fmt.Errorf("invalid Powershop daily charge")
		}
		for _, band := range []string{"Peak", "Off Peak", "Anytime"} {
			rs := p.Rates[band]
			if len(rs) != 12 {
				return nil, fmt.Errorf("missing monthly rate")
			}
			for _, v := range rs {
				if !validMarketAmount(v) {
					return nil, fmt.Errorf("invalid monthly rate")
				}
			}
		}
	}
	return &c, nil
}

func writePowershopRatecard(w io.Writer, root, icp string, now time.Time) error {
	c, err := loadPowershopRatecard(root, icp, now)
	if err != nil || c == nil {
		return err
	}
	a := c.Audit
	days := a.ObservedDays
	standard := c.Plans["Standard User, Standard Power Rates"]
	special := c.Plans["Standard User, Special Rates"]
	fmt.Fprintf(w, "\n## Powershop seasonal tariff — authenticated current plan\n\n[Official ratecard](%s), effective %s, retrieved %s. Rates include GST and government levies. The ratecard matches the active ICP agreement and %d invoice segments. A further %d segments were unavailable. The largest difference in the reconstructed usage charge was $%.5f. Weekday peak 07:00–11:00 and 17:00–21:00; all other hours off-peak.\n\n", c.Source, c.Effective, c.VerifiedOn, a.InvoiceMatched, a.InvoiceWithheld, a.MaxUsageDeltaNZD)
	fmt.Fprintf(w, "| Pricing scenario | Daily charge | %d observed days (%.2f kWh) |\n|---|---:|---:|\n| Standard Power (no packs) | $%.4f | $%.2f |\n| Special rates (conditional) | $%.4f | $%.2f |\n", days, a.ObservedKWh, standard.Daily, a.StandardNZD, special.Daily, a.ConditionalSpecialNZD)
	fmt.Fprintf(w, "\nThe replay applies current monthly tariffs to consumption from %s to %s. Use the invoices for historical totals. Special pricing uses the retailer's estimated monthly usage and assumes purchase of every monthly Special and Staying Power at a %d%% pack discount. Those prices are conditional. The report lists historical savings from redeemed packs separately and does not deduct them again. The replay covers only the observed period, with no annual extrapolation.\n\n", a.ObservedStart, a.ObservedEnd, c.SpecialDiscountAssumption)
	fmt.Fprintln(w, "| Month | Standard peak ¢/kWh | Standard off-peak ¢/kWh | Conditional special peak ¢/kWh | Conditional special off-peak ¢/kWh |\n|---|---:|---:|---:|---:|")
	for m := 0; m < 12; m++ {
		fmt.Fprintf(w, "| %s | %.2f | %.2f | %.2f | %.2f |\n", time.Month(m+1), standard.Rates["Peak"][m]*100, standard.Rates["Off Peak"][m]*100, special.Rates["Peak"][m]*100, special.Rates["Off Peak"][m]*100)
	}
	return nil
}
