package main

import (
	"fmt"
	"io"
	"strings"
	"time"
)

type remainingPauaComponents struct {
	Metering struct {
		StandardDaily, LowDaily, LowUserPerKWh float64
	}
	Administration struct {
		StandardDaily, StandardPerKWh, LowUserPerKWh float64
	}
	ElectricityAuthorityLevyPerKWh float64
}

type remainingPauaRegionalPricing struct {
	Plan, WholesaleBasis, Region, GSTBasis, EffectiveFrom, Source, Classification string
	VariableAdderMinNZDcPerKWh, VariableAdderMaxNZDcPerKWh                        float64
	MonthlyAdderMinNZD, MonthlyAdderMaxNZD                                        float64
	RegionRestricted                                                              bool
}

type remainingLodestoneExample struct {
	AnnualAllocationKWh, DailyAllocationKWh, FixedDailyChargeNZD float64
	Source, Classification                                       string
}

type remainingCatalogue struct {
	Retailer, Source, Status, Note, Eligibility, CostFormulaSource string
	PublishedComponents                                            *remainingPauaComponents
	PublicRegionalPricing                                          *remainingPauaRegionalPricing
	PublicPricingExample                                           *remainingLodestoneExample
}

type remainingMarket struct {
	VerifiedOn, Region, ICP string
	Catalogues              []remainingCatalogue
}

func remainingCoverage(w io.Writer, root string, asOf time.Time, status map[string]string, icp string) error {
	var m remainingMarket
	ok, e := readOptionalJSON(root, "remaining-nine-market.json", &m)
	if e != nil || !ok {
		return e
	}
	d, e := day(m.VerifiedOn)
	if e != nil || d.After(asOf) || asOf.Sub(d) > 31*24*time.Hour || m.Region != "Auckland" {
		return nil
	}
	if m.ICP != "" && m.ICP != icp {
		return nil
	}
	seen := map[string]bool{}
	for _, r := range m.Catalogues {
		k := canonicalRetailer(r.Retailer)
		if k == "" || seen[k] || r.Status == "" || r.Note == "" || !strings.HasPrefix(r.Source, "https://") || strings.ContainsAny(r.Status+r.Note+r.Retailer+r.Source, "\r\n|") {
			return fmt.Errorf("invalid additional retailer evidence")
		}
		seen[k] = true
		if r.Eligibility != "" && r.Eligibility != "excluded" {
			return fmt.Errorf("invalid eligibility classification")
		}
		if r.Eligibility == "excluded" && (m.ICP == "" || m.ICP != icp) {
			return fmt.Errorf("missing property binding for exclusion")
		}
		if p := r.PublicRegionalPricing; p != nil {
			if k != "paua to the people" || p.Plan != "Paua to the People - Cheap As Tariff" || p.WholesaleBasis != "New Zealand Half Hourly Wholesale Price" || p.Region != "Wellington" || !p.RegionRestricted || p.Source != "https://priicer.com/plans/99779892-cc2a-4e36-9e1f-3e0a8fbddd0d" || p.VariableAdderMinNZDcPerKWh < 0 || p.VariableAdderMaxNZDcPerKWh < p.VariableAdderMinNZDcPerKWh || p.MonthlyAdderMinNZD < 0 || p.MonthlyAdderMaxNZD < p.MonthlyAdderMinNZD || !strings.Contains(p.Classification, "Third-party regional formula") {
				return fmt.Errorf("invalid third-party Paua regional pricing evidence")
			}
		}
		if p := r.PublicPricingExample; p != nil {
			if k != "lodestone energy" || p.Source != "https://lodestone.co.nz/your-bill/" || p.AnnualAllocationKWh <= 0 || p.DailyAllocationKWh <= 0 || p.FixedDailyChargeNZD <= 0 || !strings.Contains(strings.ToLower(p.Classification), "illustrative example only") {
				return fmt.Errorf("invalid illustrative Lodestone pricing example")
			}
		}
		if r.Eligibility != "excluded" && strings.HasPrefix(r.Status, "ICP ineligible") {
			return fmt.Errorf("unverified ICP exclusion")
		}
		status[k] = r.Status
	}
	fmt.Fprintln(w, "\n## Additional retailer eligibility and pricing evidence\n\nChecked "+m.VerifiedOn+". Some catalogue entries lack a complete ICP-specific offer. Subtotals use published charges. The comparison separately models supported wholesale formulas and proxies, with sources identified.\n\n| Retailer | Status | Evidence |\n|---|---|---|")
	for _, r := range m.Catalogues {
		note := r.Note
		if p := r.PublicPricingExample; p != nil {
			note += fmt.Sprintf(" Official illustrative example: %.0f kWh/year allocation (%.0f kWh/day) with a fixed plan charge of $%.2f/day ($%.2f per 30 days); the example establishes neither a customer quote nor an applicable ICP tariff. Customer-specific carry-over rates remain unavailable. Source: %s.", p.AnnualAllocationKWh, p.DailyAllocationKWh, p.FixedDailyChargeNZD, p.FixedDailyChargeNZD*30, p.Source)
		}
		fmt.Fprintf(w, "| [%s](%s) | %s | %s |\n", r.Retailer, r.Source, r.Status, note)
	}
	return nil
}
