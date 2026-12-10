package main

import (
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"
)

// Use complete local calendar days, never extrapolate missing readings.
// Reject windows with internal gaps, even if a subset of the readings is complete.
func observedWindow(rows []Interval, start, end time.Time) ([]Interval, time.Time, time.Time, error) {
	if len(rows) == 0 {
		return nil, start, end, errors.New("no actual readings")
	}
	first := rows[0].At.In(nz)
	last := rows[len(rows)-1].At.Add(30 * time.Minute).In(nz)
	a := time.Date(first.Year(), first.Month(), first.Day(), 0, 0, 0, 0, nz)
	if first.After(a) {
		a = a.AddDate(0, 0, 1)
	}
	z := time.Date(last.Year(), last.Month(), last.Day(), 0, 0, 0, 0, nz)
	if a.Before(start) {
		a = start
	}
	if z.After(end) {
		z = end
	}
	if !a.Before(z) {
		return nil, a, z, errors.New("no complete local days")
	}
	var out []Interval
	for _, r := range rows {
		if !r.At.Before(a) && r.At.Before(z) {
			out = append(out, r)
		}
	}
	if len(out) != int(z.Sub(a)/(30*time.Minute)) {
		return nil, a, z, errors.New("internal actual meter gap")
	}
	for i, r := range out {
		if !r.At.Equal(a.Add(time.Duration(i)*30*time.Minute)) || !finite(r.KWh) || r.KWh < 0 {
			return nil, a, z, errors.New("invalid or non-contiguous actual meter readings")
		}
	}
	return out, a, z, nil
}

type observedMonth struct {
	Start, End time.Time
	Readings   []Interval
}

func observedMonths(rows []Interval, a, z time.Time) []observedMonth {
	var out []observedMonth
	for d := a; d.Before(z); {
		next := time.Date(d.Year(), d.Month()+1, 1, 0, 0, 0, 0, nz)
		if next.After(z) {
			next = z
		}
		i := int(d.Sub(a) / (30 * time.Minute))
		j := int(next.Sub(a) / (30 * time.Minute))
		out = append(out, observedMonth{d, next, rows[i:j]})
		d = next
	}
	return out
}

func (m observedMonth) full() bool {
	return m.Start.Day() == 1 && m.Start.AddDate(0, 1, 0).Equal(m.End)
}

func (m observedMonth) days() int {
	n := 0
	for d := m.Start; d.Before(m.End); d = d.AddDate(0, 0, 1) {
		n++
	}
	return n
}

func (m observedMonth) kwh() float64 {
	n := 0.0
	for _, r := range m.Readings {
		n += r.KWh
	}
	return n
}

// Only the documented schedules are supported. Separate controlled register
// tariffs cannot be replayed on combined household data.
func conditionalObservedCost(r ConditionalRate, m observedMonth) (float64, error) {
	if !validMarketAmount(r.Daily) || !validMarketAmount(r.Peak) || !validMarketAmount(r.OffPeak) || r.AnnualFee != 0 {
		return 0, errors.New("unsupported fee")
	}
	if len(r.Bands) > 0 {
		plan := Plan{Bands: r.Bands}
		var free []Interval
		var freeKWh float64
		first := 0
		return replayElectricity(m.Readings, m.Start, m.End, r.Daily, func(at time.Time) (float64, error) {
			rate, err := price(plan, at)
			if err != nil || !validMarketAmount(rate) {
				return 0, errors.New("invalid published usage band")
			}
			if rate == 0 && r.FreeUsageWeeklyLimitKWh > 0 {
				cutoff := at.In(nz).AddDate(0, 0, -7)
				for first < len(free) && !free[first].At.After(cutoff) {
					freeKWh -= free[first].KWh
					first++
				}
				kwh := m.Readings[int(at.Sub(m.Start)/(30*time.Minute))].KWh
				free = append(free, Interval{At: at, KWh: kwh})
				freeKWh += kwh
				if freeKWh > r.FreeUsageWeeklyLimitKWh {
					return 0, errors.New("published weekly free-usage limit exceeded")
				}
			}
			return rate, nil
		})
	}
	const evSchedule = "Genesis EVHome daily 07:00–21:00; night 21:00–07:00"
	if r.PeakSchedule != "Anytime" && r.PeakSchedule != evSchedule && r.PeakSchedule != "Weekdays 07:00–11:00 and 17:00–21:00 (including public holidays); weekends off-peak" {
		return 0, errors.New("unsupported schedule")
	}
	if r.PeakSchedule == "Anytime" && r.Peak != r.OffPeak {
		return 0, errors.New("ambiguous flat rate")
	}
	return replayElectricity(m.Readings, m.Start, m.End, r.Daily, func(at time.Time) (float64, error) {
		rate := r.OffPeak
		t := at.In(nz)
		h := t.Hour()
		if (r.PeakSchedule == evSchedule && h >= 7 && h < 21) || (r.PeakSchedule != "Anytime" && r.PeakSchedule != evSchedule && t.Weekday() != time.Saturday && t.Weekday() != time.Sunday && ((h >= 7 && h < 11) || (h >= 17 && h < 21))) {
			rate = r.Peak
		}
		return rate, nil
	})
}

func writeObservedComparison(w io.Writer, db *sql.DB, root, icp string, bills []Bill, today, start, end time.Time) error {
	rs, e := db.Query("SELECT ts,kwh FROM intervals WHERE icp=? AND ts>=? AND ts<? ORDER BY ts", icp, start.Unix(), end.Unix())
	if e != nil {
		return e
	}
	var rows []Interval
	for rs.Next() {
		var ts int64
		var k float64
		if e = rs.Scan(&ts, &k); e != nil {
			rs.Close()
			return e
		}
		rows = append(rows, Interval{time.Unix(ts, 0), k})
	}
	e = rs.Err()
	rs.Close()
	if e != nil {
		return e
	}
	fmt.Fprintln(w, "\n## Actual-consumption tariff comparison")
	rows, a, z, e := observedWindow(rows, start, end)
	if e != nil {
		fmt.Fprintln(w, "\nNot calculated: "+e.Error())
		return nil
	}
	months := observedMonths(rows, a, z)
	totalKWh := 0.0
	days := 0
	for _, m := range months {
		totalKWh += m.kwh()
		days += m.days()
	}
	for _, b := range bills {
		x, e1 := day(b.Start)
		y, e2 := day(b.End)
		if e1 != nil || e2 != nil {
			continue
		}
		y = y.AddDate(0, 0, 1)
		if x.Before(a) || y.After(z) || !x.Before(y) {
			continue
		}
		i, j := int(x.Sub(a)/(30*time.Minute)), int(y.Sub(a)/(30*time.Minute))
		k := 0.0
		for _, r := range rows[i:j] {
			k += r.KWh
		}
		if !finite(b.KWh) || b.KWh < 0 || absDiff(k, b.KWh) > max(1, b.KWh*.01) {
			fmt.Fprintln(w, "\nNot calculated: meter/bill reconciliation failed.")
			return nil
		}
	}
	annual := a.AddDate(1, 0, 0).Equal(z)
	fmt.Fprintf(w, "\n%d complete days, %.2f kWh (%s through %s inclusive). These estimates apply current published prices to actual historical consumption. The comparison excludes estimated readings and Billy forecasts. The totals are estimates for the observed period.\n", days, totalKWh, a.Format("2006-01-02"), z.AddDate(0, 0, -1).Format("2006-01-02"))
	if !annual {
		fmt.Fprintln(w, "\nAnnual costs require a full year of readings. Monthly averages use complete calendar months; the observed total also includes complete days from partial months.")
	}
	var d DirectMarket
	ok, e := readOptionalJSON(root, "direct-market.json", &d)
	if e != nil {
		return e
	}
	if ok {
		checked, err := day(d.VerifiedOn)
		if err == nil && !checked.After(today) && today.Sub(checked) <= 72*time.Hour && d.Region == "Auckland" && d.ICPHash == fmt.Sprintf("%x", sha256.Sum256([]byte(icp))) {
			fmt.Fprintln(w, "\n| Retailer / plan | Observed electricity | Average full month | Annual electricity | Published first-year broadband | Conditions / excluded costs |\n|---|---:|---:|---:|---:|---|")
			emit := func(retailer, source string, r ConditionalRate) {
				if !strings.HasPrefix(source, "https://") || strings.ContainsAny(retailer+r.Name+source+r.Note, "|\r\n") {
					return
				}
				// Even the incomplete observed year exceeds the low-user threshold.
				name := strings.ToLower(r.Name)
				if totalKWh > 8000 && (strings.Contains(name, "low user") || strings.Contains(name, "low fixed")) {
					return
				}
				total, full := 0.0, 0.0
				n := 0
				for _, m := range months {
					v, err := conditionalObservedCost(r, m)
					if err != nil {
						return
					}
					total += v
					if m.full() {
						full += v
						n++
					}
				}
				avg, yr, bb := "—", "—", "—"
				if n > 0 {
					avg = fmt.Sprintf("$%.2f", full/float64(n))
				}
				if annual {
					yr = fmt.Sprintf("$%.2f", total)
				}
				if r.BroadbandFirstYear != nil && validMarketAmount(*r.BroadbandFirstYear) {
					bb = fmt.Sprintf("$%.2f", *r.BroadbandFirstYear)
				}
				fmt.Fprintf(w, "| [%s](%s) — %s | $%.2f | %s | %s | %s | %s |\n", retailer, source, r.Name, total, avg, yr, bb, r.Note)
			}
			for _, r := range d.Rates {
				if r.GSTInclusive {
					emit(r.Retailer, r.Source, ConditionalRate{Name: r.Name, Daily: r.Daily, Peak: r.Flat, OffPeak: r.Flat, PeakSchedule: "Anytime", Note: r.Note})
				}
			}
			for _, c := range d.Catalogues {
				for _, r := range c.ConditionalRates {
					emit(c.Retailer, c.Source, r)
				}
			}
			fmt.Fprintln(w, "\nThe comparison uses official published prices without account approval. The table lists disclosed gaps and restrictions, with broadband in its own column. The comparison omits low-user rates when measured imports already exceed 8,000 kWh.")

			writeProviderCosts(w, d, months, totalKWh)
		}
	}
	// Include the current tariff in the same ranking as the alternatives.
	card, err := loadPowershopRatecard(root, icp, today)
	if err != nil {
		return err
	}
	extra, err := powershopMonthlyCosts(card, months)
	if err != nil {
		return err
	}
	extra = append(extra, plusPriceMatchScenario(extra)...)
	// Never reuse another ICP's prices or an expired direct-market snapshot.
	checked, err := day(d.VerifiedOn)
	if err != nil || checked.After(today) || today.Sub(checked) > 72*time.Hour || d.Region != "Auckland" || d.ICPHash != fmt.Sprintf("%x", sha256.Sum256([]byte(icp))) {
		d = DirectMarket{}
	}
	household, err := loadHousehold(root)
	if err == nil && household.ICP == icp {
		imported, err := importedMonthlyCosts(root, icp, household.Network, today, months)
		if err != nil {
			return err
		}
		extra = append(extra, imported...)
	}
	wholesale, err := wholesaleMonthlyScenarios(root, icp, months)
	if err != nil {
		return err
	}
	extra = append(extra, wholesale...)
	stack, err := stackMonthlyCosts(root, months)
	if err != nil {
		return err
	}
	extra = append(extra, stack...)
	pulse, err := pulseComparableMonthlyCosts(root, months)
	if err != nil {
		return err
	}
	extra = append(extra, pulse...)
	covered := map[string]bool{}
	for _, c := range append(publishedCosts(d, months, totalKWh), extra...) {
		covered[canonicalRetailer(c.Retailer)] = true
	}
	billy, err := billyMonthlyCosts(root, icp, months, covered, today)
	if err != nil {
		return err
	}
	extra = append(extra, billy...)
	if err == nil && household.ICP == icp {
		telnet, err := telnetMonthlyCosts(root, household.Network, months, totalKWh, days)
		if err != nil {
			return err
		}
		extra = append(extra, telnet...)
	}
	writePublishedRanking(w, d, months, totalKWh, extra...)
	complete := 0
	for _, month := range months {
		if month.full() {
			complete++
		}
	}
	if err := writeSwitchCheck(w, root, append(publishedCosts(d, months, totalKWh), extra...), complete, today); err != nil {
		return err
	}
	return writeWholesaleReplay(w, root, icp, rows, a, z)
}

func absDiff(a, b float64) float64 {
	if a > b {
		return a - b
	}
	return b - a
}
