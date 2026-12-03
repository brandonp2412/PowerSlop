package main

import (
	"errors"
	"time"
)

// All monetary values supplied to the engine are GST-inclusive NZD.
// A nil charge is unknown, not zero. A caller must explicitly verify any
// mandatory charge or omit it only when the charge is demonstrably absent.
type CostCharge struct {
	Name      string
	Amount    *float64
	Unit      string // day, month, event, upfront, normalized-week, normalized-year
	Household bool   // mandatory non-electricity component
	Count     int    // verified event count
}

type CostBreakdown struct {
	Electricity    float64
	MandatoryOther float64
	Complete       bool
	Missing        []string
}

// replayElectricity validates actual timestamps including both DST transitions.
// The pricing function must return an all-inclusive marginal import rate.
func replayElectricity(rows []Interval, a, z time.Time, daily float64, rate func(time.Time) (float64, error)) (float64, error) {
	a, z = a.In(nz), z.In(nz)
	if a.Hour() != 0 || a.Minute() != 0 || a.Second() != 0 || a.Nanosecond() != 0 || z.Hour() != 0 || z.Minute() != 0 || z.Second() != 0 || z.Nanosecond() != 0 ||
		!a.Before(z) || len(rows) == 0 || len(rows) != int(z.Sub(a)/(30*time.Minute)) {
		return 0, errors.New("incomplete half-hour history or local-day boundary")
	}
	if !validMarketAmount(daily) {
		return 0, errors.New("invalid daily charge")
	}
	total := 0.0
	for i, r := range rows {
		if !r.At.Equal(a.Add(time.Duration(i)*30*time.Minute)) || !validMarketAmount(r.KWh) {
			return 0, errors.New("missing, duplicate or invalid interval")
		}
		v, e := rate(r.At)
		if e != nil {
			return 0, e
		}
		if !finite(v) {
			return 0, errors.New("invalid marginal rate")
		}
		total += r.KWh * v
	}
	for d := a; d.Before(z); d = d.AddDate(0, 0, 1) {
		total += daily
	}
	return total, nil
}

// Recurring monthly fees are counted only for complete billing months. When
// the supplied period includes a partial month, the exact bill-cycle rule
// must be established before reporting a complete household total.
func addCostCharges(base float64, a, z time.Time, charges []CostCharge) (CostBreakdown, error) {
	b := CostBreakdown{Electricity: base, Complete: true}
	if !finite(base) || !a.Before(z) {
		return b, errors.New("invalid cost period")
	}
	days, months := 0, 0
	for d := a; d.Before(z); d = d.AddDate(0, 0, 1) {
		days++
	}
	for d := time.Date(a.Year(), a.Month(), 1, 0, 0, 0, 0, nz); d.Before(z); d = d.AddDate(0, 1, 0) {
		if !d.Before(a) && !d.AddDate(0, 1, 0).After(z) {
			months++
		}
	}
	seen := map[string]bool{}
	for _, c := range charges {
		if c.Name == "" || seen[c.Name] {
			return b, errors.New("duplicate or unnamed cost charge")
		}
		seen[c.Name] = true
		if c.Amount == nil {
			b.Missing = append(b.Missing, c.Name)
			continue
		}
		if !validMarketAmount(*c.Amount) || c.Count < 0 {
			return b, errors.New("invalid cost charge")
		}
		n := 0.0
		switch c.Unit {
		case "day":
			n = float64(days)
		case "month":
			if a.Day() != 1 || z.Day() != 1 {
				b.Missing = append(b.Missing, c.Name+" (partial billing month)")
			}
			n = float64(months)
		case "normalized-week":
			n = float64(days) / 7
		case "normalized-year":
			if a.Day() != 1 || z.Day() != 1 {
				b.Missing = append(b.Missing, c.Name+" (partial billing month)")
			}
			n = float64(months) / 12
		case "event":
			n = float64(c.Count)
		case "upfront":
			n = 1
		default:
			return b, errors.New("unsupported cost charge unit")
		}
		v := n * (*c.Amount)
		if c.Household {
			b.MandatoryOther += v
		} else {
			b.Electricity += v
		}
	}
	b.Complete = len(b.Missing) == 0
	return b, nil
}

// monthlyHouseholdCost compares recurring obligations on an actual full month.
// Normalized weekly/annual fees are not actual invoice counts.
func monthlyHouseholdCost(r ConditionalRate, m observedMonth) (CostBreakdown, error) {
	if !m.full() {
		return CostBreakdown{}, errors.New("full month required")
	}
	rr := r
	rr.AnnualFee = 0
	base, err := conditionalObservedCost(rr, m)
	if err != nil {
		return CostBreakdown{}, err
	}
	charges := []CostCharge{{Name: "Annual fee", Amount: &r.AnnualFee, Unit: "normalized-year"}}
	if r.WeeklyInvoiceFee != nil {
		charges = append(charges, CostCharge{Name: "Invoice fee", Amount: r.WeeklyInvoiceFee, Unit: "normalized-week"})
	}
	if r.BroadbandOngoingMonthly != nil || r.BroadbandFirstYear != nil {
		charges = append(charges, CostCharge{Name: "Mandatory broadband", Amount: r.BroadbandOngoingMonthly, Unit: "month", Household: true})
	}
	return addCostCharges(base, m.Start, m.End, charges)
}
