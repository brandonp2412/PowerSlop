package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"time"
)

type Household struct{ ICP, Network, Property, CurrentRetailer string }

func loadHousehold(root string) (Household, error) {
	var c Household
	b, e := os.ReadFile(filepath.Join(root, "data", "household.json"))
	if e == nil {
		if e = json.Unmarshal(b, &c); e != nil {
			return c, errors.New("invalid household configuration")
		}
	} else if !os.IsNotExist(e) {
		return c, e
	}
	if v := os.Getenv("WATTSNIPE_ICP"); v != "" {
		c.ICP = v
	}
	if v := os.Getenv("WATTSNIPE_NETWORK"); v != "" {
		c.Network = v
	}
	if c.ICP == "" || c.Network == "" {
		return c, errors.New("configure ICP and Network in private data/household.json")
	}
	return c, nil
}

type BillBaseline struct {
	Days             int
	KWh, Paid, Gross float64
}

func billBaseline(bills []Bill, start, end time.Time) (BillBaseline, error) {
	var s BillBaseline
	var previous time.Time
	for _, b := range bills {
		a, e := day(b.Start)
		if e != nil {
			return s, e
		}
		z, e := day(b.End)
		if e != nil {
			return s, e
		}
		z = z.AddDate(0, 0, 1)
		if a.Before(start) || z.After(end) {
			continue
		}
		if !previous.IsZero() && a.Before(previous) {
			return s, errors.New("overlapping invoice periods")
		}
		if !a.Before(z) {
			return s, errors.New("invalid invoice period")
		}
		previous = z
		for d := a; d.Before(z); d = d.AddDate(0, 0, 1) {
			s.Days++
		}
		s.KWh += b.KWh
		s.Paid += b.Paid
		s.Gross += b.Gross
	}
	return s, nil
}

func writeBillBaseline(w io.Writer, bills []Bill, start, end time.Time) error {
	b, e := billBaseline(bills, start, end)
	if e != nil {
		return e
	}
	if b.Days == 0 {
		return nil
	}
	days := 0
	for d := start; d.Before(end); d = d.AddDate(0, 0, 1) {
		days++
	}
	fmt.Fprintf(w, "\n## Current cost — observed invoices\n\n- Comparison window: %s through %s inclusive.\n- Billed coverage: %d/%d days (whole invoices within the window).\n- Consumption: %.1f kWh.\n- Cost before separate credits: $%.2f.\n- Pack discounts: $%.2f.\n- Average cost per 30.44 billed days: $%.2f.\n", start.Format("2006-01-02"), end.AddDate(0, 0, -1).Format("2006-01-02"), b.Days, days, b.KWh, b.Paid, b.Gross-b.Paid, b.Paid/float64(b.Days)*365/12)
	if b.Days != days {
		fmt.Fprintln(w, "\nAnnual baseline withheld: missing invoice periods; seasonal usage is not extrapolated.")
	} else {
		fmt.Fprintf(w, "\nObserved annual cost: $%.2f.\n", b.Paid)
	}
	return nil
}

type meterManifest struct {
	StartOnInclusive      string  `json:"startOnInclusive"`
	EndOnInclusive        string  `json:"endOnInclusive"`
	ExpectedLocalDates    int     `json:"expectedLocalDates"`
	CoveredLocalDates     int     `json:"coveredLocalDates"`
	Intervals             int     `json:"intervals"`
	InternalGaps          int     `json:"internalGaps"`
	Complete              bool    `json:"complete"`
	ObservedKWh           float64 `json:"observedKWh"`
	InvoiceReconciliation struct {
		Segments            int     `json:"segments"`
		CoveredSegments     int     `json:"coveredSegments"`
		MatchedSegments     int     `json:"matchedSegments"`
		MismatchedSegments  int     `json:"mismatchedSegments"`
		CoveredDays         int     `json:"coveredDays"`
		CoveredBilledKWh    float64 `json:"coveredBilledKWh"`
		IntervalKWh         float64 `json:"intervalKWh"`
		DeltaKWh            float64 `json:"deltaKWh"`
		ConsumptionGrossNZD float64 `json:"consumptionGrossNZD"`
		Currency            string  `json:"currency"`
		CoverageComplete    bool    `json:"coverageComplete"`
	} `json:"invoiceReconciliation"`
	Packs struct {
		Purchases    int     `json:"purchases"`
		Redemptions  int     `json:"redemptions"`
		FaceValueNZD float64 `json:"faceValueNZD"`
		PaidNZD      float64 `json:"paidNZD"`
		DiscountsNZD float64 `json:"discountsNZD"`
	} `json:"packs"`
	StayingPower struct {
		Purchased           int     `json:"purchased"`
		Redeemed            int     `json:"redeemed"`
		Pending             int     `json:"pending"`
		Excluded            int     `json:"excluded"`
		PaidNZD             float64 `json:"paidNZD"`
		FaceValueNZD        float64 `json:"faceValueNZD"`
		RealizedDiscountNZD float64 `json:"realizedDiscountNZD"`
	} `json:"stayingPower"`
	AgreementRateAudit struct {
		MatchedSegments      int     `json:"matchedSegments"`
		UnmatchedSegments    int     `json:"unmatchedSegments"`
		DailyMatches         int     `json:"dailyMatches"`
		UsageMatches         int     `json:"usageMatches"`
		MinObservedUsageRate float64 `json:"minObservedUsageRate"`
		MaxObservedUsageRate float64 `json:"maxObservedUsageRate"`
	} `json:"agreementRateAudit"`
}

func meterManifestPath() string {
	if p := os.Getenv("WATTSNIPE_PRIVATE_DATA_DIR"); p != "" {
		return filepath.Join(p, "powershop-meter-manifest.json")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	current := filepath.Join(home, "slop", "wattsnipe", "meter-data", "powershop-meter-manifest.json")
	if _, err := os.Stat(current); err == nil {
		return current
	}
	// The data directory kept its old name when the project was renamed.
	legacy := filepath.Join(home, "slop", "powerslop", "meter-data", "powershop-meter-manifest.json")
	if _, err := os.Stat(legacy); err == nil {
		return legacy
	}
	return current
}

func writeMeterCoverage(w io.Writer) error {
	path := meterManifestPath()
	if path == "" {
		return nil
	}
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	var m meterManifest
	if err = json.Unmarshal(data, &m); err != nil {
		return fmt.Errorf("invalid private Powershop meter manifest: %w", err)
	}
	if m.ExpectedLocalDates < 1 || m.CoveredLocalDates < 0 || m.CoveredLocalDates > m.ExpectedLocalDates || m.Intervals < 0 || m.InternalGaps < 0 || m.ObservedKWh < 0 {
		return errors.New("invalid Powershop meter coverage values")
	}
	fmt.Fprintf(w, "\n## Authenticated Powershop meter evidence\n\n- Actual intervals: %s; %d half-hour rows across %d/%d Auckland local dates; %d internal gaps.\n- Consumption recorded during this period: %.3f kWh.\n", dateRange(m.StartOnInclusive, m.EndOnInclusive), m.Intervals, m.CoveredLocalDates, m.ExpectedLocalDates, m.InternalGaps, m.ObservedKWh)
	if m.Complete && m.InternalGaps == 0 {
		fmt.Fprintln(w, "- Date coverage is complete for this requested window.")
	} else {
		fmt.Fprintln(w, "- Annual baseline withheld: requested window has missing local dates or internal intervals.")
	}
	r := m.InvoiceReconciliation
	if r.Segments > 0 {
		fmt.Fprintf(w, "- Invoice reconciliation: %d/%d consumption segments fully covered; %d matched and %d differed by more than 0.02 kWh. Covered bill range: %d days; %.2f kWh billed vs %.2f kWh from actual intervals (delta %.2f kWh). Retrieved invoice consumption charges: %s $%.2f.\n", r.CoveredSegments, r.Segments, r.MatchedSegments, r.MismatchedSegments, r.CoveredDays, r.CoveredBilledKWh, r.IntervalKWh, r.DeltaKWh, r.Currency, r.ConsumptionGrossNZD)
	}
	if m.Packs.Purchases > 0 {
		fmt.Fprintf(w, "- Account pack history: %d purchases, %d redemptions, $%.2f face value, $%.2f paid, $%.2f observed discounts (NZD).\n", m.Packs.Purchases, m.Packs.Redemptions, m.Packs.FaceValueNZD, m.Packs.PaidNZD, m.Packs.DiscountsNZD)
	}
	if s := m.StayingPower; s.Purchased > 0 {
		fmt.Fprintf(w, "- Staying Power: %d fully redeemed of %d purchased packs, $%.2f face value for $%.2f paid, $%.2f realised discount; %d pending and %d refunded/partially redeemed excluded. The discount applies only to consumption covered by the packs. The comparison makes no assumptions about future pack availability or value.\n", s.Redeemed, s.Purchased, s.FaceValueNZD, s.PaidNZD, s.RealizedDiscountNZD, s.Pending, s.Excluded)
	}
	if a := m.AgreementRateAudit; a.MatchedSegments > 0 {
		fmt.Fprintf(w, "- Agreement-rate audit: daily charge matched %d/%d billed segments; displayed usage rate matched %d/%d. Observed billed usage cost per kWh ranged from %.3f¢ to %.3f¢. %d unmatched/unsupported segments excluded. The displayed agreement rate may cover only part of the seasonal tariff. The effective rates describe past charges only.\n", a.DailyMatches, a.MatchedSegments, a.UsageMatches, a.MatchedSegments, a.MinObservedUsageRate*100, a.MaxObservedUsageRate*100, a.UnmatchedSegments)
	}
	return nil
}

func dateRange(start, end string) string {
	if _, err := time.Parse("2006-01-02", start); err != nil {
		return "date range unavailable"
	}
	if _, err := time.Parse("2006-01-02", end); err != nil {
		return "date range unavailable"
	}
	return start + " to " + end
}
