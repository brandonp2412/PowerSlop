package main

// Dry-run switching rules. They record what Wattsnipe would do from the report's
// own ranking and never submit anything.

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"
)

type switchRules struct {
	CurrentRetailer, CurrentPlan string
	SwitchDates                  []string
	MinAnnualSaving              float64
	MaxSwitchesPerYear           int
	MinDaysBetweenSwitches       int
	ConfirmDays                  int
}

type switchDecision struct {
	Date, Action, From, To, Plan string
	AnnualSaving                 float64
	Reasons                      []string
}

// A plan carrying any of these needs a person to agree to it first.
var switchNeedsPerson = regexp.MustCompile(`(?i)broadband|fixed[ -]term|minimum term|prepa(?:y|id)|solar|battery|\bev\b|evhome`)

// What providers/onboarding.mjs can do for each retailer.
var switchSignups = map[string]string{
	"Local Energy": "",
	"Stack Energy": "Stack only takes a quote request; accept the offer it emails",
}

func loadSwitchRules(root string) (switchRules, bool, error) {
	r := switchRules{MinAnnualSaving: 150, MaxSwitchesPerYear: 2, MinDaysBetweenSwitches: 90, ConfirmDays: 7}
	ok, e := readOptionalJSON(root, "switch-rules.json", &r)
	if e != nil || !ok {
		return r, ok, e
	}
	if r.CurrentRetailer == "" || !finite(r.MinAnnualSaving) || r.MinAnnualSaving < 0 || r.MaxSwitchesPerYear < 0 || r.MinDaysBetweenSwitches < 0 || r.ConfirmDays < 0 {
		return r, ok, errors.New("invalid switch rules")
	}
	for _, d := range r.SwitchDates {
		if _, e := day(d); e != nil {
			return r, ok, errors.New("invalid switch date")
		}
	}
	return r, ok, nil
}

func decideSwitch(r switchRules, costs []publishedCost, completeMonths int, history []switchDecision, today time.Time) switchDecision {
	d := switchDecision{Date: today.Format("2006-01-02"), Action: "cannot-decide", From: r.CurrentRetailer}
	sorted := slices.Clone(costs)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].Effective() < sorted[j].Effective() })
	var current, best *publishedCost
	for i := range sorted {
		c := &sorted[i]
		if !c.Unconditional {
			continue
		}
		if c.Retailer == r.CurrentRetailer {
			if current == nil && (r.CurrentPlan == "" || c.Name == r.CurrentPlan) {
				current = c
			}
		} else if best == nil && !switchNeedsPerson.MatchString(c.Name+" "+c.Note) {
			best = c
		}
	}
	if completeMonths < 11 {
		d.Reasons = append(d.Reasons, fmt.Sprintf("only %d complete months of meter data; 11 are needed to include winter", completeMonths))
	}
	if current == nil {
		d.Reasons = append(d.Reasons, "no current price for "+r.CurrentRetailer)
	}
	if best == nil {
		d.Reasons = append(d.Reasons, "no alternative without conditions")
	}
	if len(d.Reasons) > 0 {
		return d
	}
	d.Action, d.To, d.Plan = "stay", best.Retailer, best.Name
	// Sign-up credits are gone for a customer who already has the plan, but a
	// switch earns the new plan's first-year credits.
	d.AnnualSaving = (current.Ongoing() - best.Effective()) * 12
	if d.AnnualSaving < r.MinAnnualSaving {
		d.Reasons = append(d.Reasons, fmt.Sprintf("saving $%.0f a year is under the $%.0f minimum", d.AnnualSaving, r.MinAnnualSaving))
		return d
	}
	recent, last := 0, time.Time{}
	for _, s := range r.SwitchDates {
		when, _ := day(s)
		if when.After(today.AddDate(-1, 0, 0)) {
			recent++
		}
		if when.After(last) {
			last = when
		}
	}
	if recent >= r.MaxSwitchesPerYear {
		d.Reasons = append(d.Reasons, fmt.Sprintf("already switched %d times in the past year", recent))
	}
	if !last.IsZero() && today.Before(last.AddDate(0, 0, r.MinDaysBetweenSwitches)) {
		d.Reasons = append(d.Reasons, "too soon after the switch on "+last.Format("2006-01-02"))
	}
	if len(d.Reasons) > 0 {
		return d
	}
	// The same winner must hold for a while, so one bad price refresh cannot switch.
	since := today
	for i := len(history) - 1; i >= 0; i-- {
		h := history[i]
		if h.Date >= d.Date {
			continue
		}
		when, e := day(h.Date)
		if e != nil || h.To != d.To || h.Plan != d.Plan || h.From != d.From || h.AnnualSaving < r.MinAnnualSaving || since.Sub(when) > 72*time.Hour {
			break
		}
		since = when
	}
	if held := int(today.Sub(since).Hours() / 24); held < r.ConfirmDays {
		d.Action = "watching"
		d.Reasons = append(d.Reasons, fmt.Sprintf("cheapest for %d of the %d days required", held, r.ConfirmDays))
		return d
	}
	d.Action = "would-switch"
	if note, ok := switchSignups[d.To]; !ok {
		d.Reasons = append(d.Reasons, "no automatic sign-up for "+d.To+" yet")
	} else if note != "" {
		d.Reasons = append(d.Reasons, note)
	}
	return d
}

func readSwitchLog(path string) ([]switchDecision, error) {
	b, e := os.ReadFile(path)
	if os.IsNotExist(e) {
		return nil, nil
	}
	if e != nil {
		return nil, e
	}
	var out []switchDecision
	for _, line := range strings.Split(strings.TrimSpace(string(b)), "\n") {
		if line == "" {
			continue
		}
		var d switchDecision
		if e := json.Unmarshal([]byte(line), &d); e != nil {
			return nil, errors.New("invalid switch log")
		}
		out = append(out, d)
	}
	return out, nil
}

// writeSwitchCheck keeps one log entry a day and adds the result to the report.
// It does nothing until private data/switch-rules.json exists.
func writeSwitchCheck(w io.Writer, root string, costs []publishedCost, completeMonths int, today time.Time) error {
	r, ok, e := loadSwitchRules(root)
	if e != nil || !ok {
		return e
	}
	path := filepath.Join(root, "data", "switch-log.jsonl")
	history, e := readSwitchLog(path)
	if e != nil {
		return e
	}
	d := decideSwitch(r, costs, completeMonths, history, today)
	var log strings.Builder
	for _, h := range append(slices.DeleteFunc(history, func(h switchDecision) bool { return h.Date == d.Date }), d) {
		b, e := json.Marshal(h)
		if e != nil {
			return e
		}
		log.Write(b)
		log.WriteByte('\n')
	}
	if e = writePrivateAtomic(path, []byte(log.String())); e != nil {
		return e
	}
	fmt.Fprintf(w, "\n## Would Wattsnipe switch? (dry run)\n\n**%s**", strings.ReplaceAll(d.Action, "-", " "))
	if d.To != "" {
		fmt.Fprintf(w, ": %s to %s — %s, saving about $%.0f a year", d.From, d.To, d.Plan, d.AnnualSaving)
	}
	fmt.Fprintln(w, ".")
	for _, reason := range d.Reasons {
		fmt.Fprintf(w, "\n- %s", reason)
	}
	fmt.Fprintln(w, "\nNothing is submitted. Check the new retailer's exit fees and terms before acting.")
	return nil
}
