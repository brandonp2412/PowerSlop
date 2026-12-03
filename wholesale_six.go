package main

import (
	"fmt"
	"io"
	"math"
	"strings"
	"time"
)

type wholesaleFee struct {
	Label, Unit string
	Amount      float64
}

type wholesaleCatalogue struct {
	Retailer, Source, Status, Note, BillingSource string
	Fees                                          []wholesaleFee
	Schedules                                     []string
}

type wholesaleMarket struct {
	VerifiedOn, Region, ICPHash string
	Catalogues                  []wholesaleCatalogue
	Connection                  *struct{ Network, PriceCategory, POC, MEP string }
	FinalPrice                  *struct {
		Date, Source string
		Periods      int
	}
	Distribution *struct {
		Category, LossCategory, Effective, Source string
		Daily, OffPeak, Peak, LossFactor          float64
	}
	History *struct {
		Start, End, Source string
		Periods            int
	}
	InputError string
}

func formatWholesaleFee(f wholesaleFee) string {
	switch f.Unit {
	case "pass-through at invoiced rate":
		return "amount not published (passed through at invoiced rate)"
	case "pass-through at metering provider rate":
		return "amount not published (passed through at metering provider rate)"
	case "half-hour market price times loss factor":
		return "formula published; half-hour price and loss factor vary"
	}
	if f.Unit == "upfront" {
		return fmt.Sprintf("$%.2f upfront", f.Amount)
	}
	if f.Unit == "percent" {
		return fmt.Sprintf("%g%%", f.Amount)
	}
	return fmt.Sprintf("$%.6g/%s", f.Amount, f.Unit)
}

func wholesaleSixCoverage(w io.Writer, root string, asOf time.Time, status map[string]string) error {
	var m wholesaleMarket
	ok, e := readOptionalJSON(root, "wholesale-six-market.json", &m)
	if e != nil || !ok {
		return e
	}
	d, e := day(m.VerifiedOn)
	if e != nil || d.After(asOf) || asOf.Sub(d) > 31*24*time.Hour || m.Region != "Auckland" {
		return nil
	}
	allowed := map[string]bool{"stack energy": true, "powerhub": true, "power edge": true, "aotea energy": true, "ecosmart": true, "telnet energy": true}
	safe := func(s string) bool { return s != "" && !strings.ContainsAny(s, "|\r\n<>") }
	seen := map[string]bool{}
	for _, c := range m.Catalogues {
		k := canonicalRetailer(c.Retailer)
		if !allowed[k] || seen[k] || !safe(c.Status) || !safe(c.Note) || !strings.HasPrefix(c.Source, "https://") || !safe(c.Source) {
			return fmt.Errorf("invalid wholesale retailer evidence")
		}
		seen[k] = true
		for _, f := range c.Fees {
			if !safe(f.Label) || math.IsNaN(f.Amount) || math.IsInf(f.Amount, 0) || f.Amount < 0 {
				return fmt.Errorf("invalid fee")
			}
			switch f.Unit {
			case "upfront", "month", "payment", "percent", "kWh", "day", "event", "pass-through at invoiced rate", "pass-through at metering provider rate", "half-hour market price times loss factor":
			default:
				return fmt.Errorf("unknown fee unit")
			}
		}
	}
	fmt.Fprintln(w, "\n## Six retailer public pricing components\n\nChecked "+m.VerifiedOn+". The public charges listed here cover only part of a retailer offer. Where the evidence supports it, the comparison separately models historical wholesale formulas and cites the sources for any proxies. Estimates from proxies do not establish a retailer quote.")
	if m.Connection != nil {
		fmt.Fprintf(w, "\nConnection lookup: %s / %s, grid exit point %s, meter provider %s. The connection lookup does not establish retailer acceptance.\n", m.Connection.Network, m.Connection.PriceCategory, m.Connection.POC, m.Connection.MEP)
	}
	if m.FinalPrice != nil {
		fmt.Fprintf(w, "\n[Settled wholesale prices](%s): %s, %d half-hours retrieved. See actual-consumption replay for charges with sufficient evidence.\n", m.FinalPrice.Source, m.FinalPrice.Date, m.FinalPrice.Periods)
	}
	if h := m.History; h != nil {
		fmt.Fprintf(w, "\n[Final price history](%s): %s to %s, %d settled half-hours.\n", h.Source, h.Start, h.End, h.Periods)
	}
	if d := m.Distribution; d != nil {
		fmt.Fprintf(w, "\n[Distributor tariff](%s): %s, $%.4f/day, $%.4f/kWh peak, $%.4f/kWh off-peak (ex GST); loss factor %.4f (%s). Retailer transmission allocation remains separate.\n", d.Source, d.Category, d.Daily, d.Peak, d.OffPeak, d.LossFactor, d.LossCategory)
	}
	if m.InputError != "" {
		fmt.Fprintln(w, "\nWholesale input refresh incomplete.")
	}
	fmt.Fprintln(w, "\n| Retailer | Published components | Remaining evidence |\n|---|---|---|")
	for _, c := range m.Catalogues {
		status[canonicalRetailer(c.Retailer)] = c.Status + " ([source](" + c.Source + "))"
		var parts []string
		for _, f := range c.Fees {
			parts = append(parts, f.Label+": "+formatWholesaleFee(f))
		}
		fees := strings.Join(parts, "; ")
		if fees == "" {
			fees = "—"
		}
		fmt.Fprintf(w, "| [%s](%s) | %s | %s |\n", c.Retailer, c.Source, fees, c.Note)
	}
	return nil
}
