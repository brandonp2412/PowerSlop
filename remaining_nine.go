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
type remainingCatalogue struct {
	Retailer, Source, Status, Note, Eligibility, CostFormulaSource string
	PublishedComponents                                            *remainingPauaComponents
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
		if r.Eligibility != "excluded" && strings.HasPrefix(r.Status, "ICP ineligible") {
			return fmt.Errorf("unverified ICP exclusion")
		}
		status[k] = r.Status
	}
	fmt.Fprintln(w, "\n## Additional retailer eligibility and pricing evidence\n\nChecked "+m.VerifiedOn+". These are catalogue findings, not all complete ICP-specific offers. Published components are shown as known subtotals; supported wholesale formulas and explicitly sourced proxies are modeled separately in the comparison.\n\n| Retailer | Status | Evidence |\n|---|---|---|")
	for _, r := range m.Catalogues {
		fmt.Fprintf(w, "| [%s](%s) | %s | %s |\n", r.Retailer, r.Source, r.Status, r.Note)
	}
	return nil
}
