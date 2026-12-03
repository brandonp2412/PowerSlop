package main

import (
	"errors"
	"math"
	"strconv"
	"strings"
)

type notificationOffer struct {
	Plan               string
	Ongoing, FirstYear float64
}

type notificationSnapshot struct {
	Best, Current notificationOffer
	Window        string
}

const materialAnnualChange = 12.0 // NZD/year; suppress sub-dollar monthly fluctuations

func parseNotificationSnapshot(report, currentRetailer string) (notificationSnapshot, error) {
	var s notificationSnapshot
	const heading = "| Plan | Ongoing annual | First year |"
	const section = "## Eligible verified current plans"
	if currentRetailer == "" {
		return s, errors.New("current retailer unknown")
	}
	i := strings.Index(report, section)
	if i < 0 {
		return s, errors.New("verified section absent")
	}
	report = report[i:]
	h := strings.Index(report, heading)
	if h < 0 {
		return s, errors.New("verified ranking absent")
	}
	for _, line := range strings.Split(report[:h], "\n") {
		if strings.HasPrefix(line, "Meter coverage: ") {
			fields := strings.Fields(line)
			if len(fields) < 4 {
				continue
			}
			counts := strings.Split(fields[2], "/")
			if len(counts) == 2 && counts[0] == counts[1] && counts[0] != "0" {
				s.Window = line
			}
		}
	}
	if s.Window == "" {
		return s, errors.New("incomplete meter window")
	}
	var current []notificationOffer
	for _, line := range strings.Split(report[h:], "\n")[2:] {
		if !strings.HasPrefix(line, "|") {
			break
		}
		fields := strings.Split(strings.Trim(line, "|"), "|")
		if len(fields) != 3 {
			return s, errors.New("invalid verified ranking row")
		}
		money := func(v string) (float64, error) {
			return strconv.ParseFloat(strings.TrimPrefix(strings.TrimSpace(v), "$"), 64)
		}
		a, e := money(fields[1])
		b, f := money(fields[2])
		if e != nil || f != nil || !finite(a) || !finite(b) || a < 0 || b < 0 {
			return s, errors.New("invalid ranking costs")
		}
		offer := notificationOffer{strings.TrimSpace(fields[0]), a, b}
		retailer, _, ok := strings.Cut(offer.Plan, " — ")
		if !ok {
			return s, errors.New("invalid plan name")
		}
		if canonicalRetailer(retailer) == canonicalRetailer(currentRetailer) {
			current = append(current, offer)
		}
		if s.Best.Plan == "" || a < s.Best.Ongoing {
			s.Best = offer
		}
	}
	// Retailer name alone cannot identify the current tariff when several plans exist.
	if len(current) != 1 || s.Best.Plan == "" {
		return s, errors.New("unambiguous current tariff missing")
	}
	s.Current = current[0]
	return s, nil
}

func notificationReason(s, old notificationSnapshot) string {
	savings := s.Best.Plan != s.Current.Plan && s.Current.Ongoing-s.Best.Ongoing >= materialAnnualChange && s.Current.FirstYear-s.Best.FirstYear >= materialAnnualChange
	if old.Current.Plan == "" {
		if savings {
			return "improvement"
		}
		return ""
	}
	// Compare costs only for identical consumption. A new window resets the baseline
	// and cannot establish a tariff change.
	if old.Window != s.Window {
		return ""
	}
	if s.Current.Plan == old.Current.Plan && (math.Abs(s.Current.Ongoing-old.Current.Ongoing) >= materialAnnualChange || math.Abs(s.Current.FirstYear-old.Current.FirstYear) >= materialAnnualChange) {
		return "current tariff changed"
	}
	if !savings {
		return ""
	}
	if s.Best.Plan != old.Best.Plan || math.Abs(s.Best.Ongoing-old.Best.Ongoing) >= materialAnnualChange || math.Abs(s.Best.FirstYear-old.Best.FirstYear) >= materialAnnualChange {
		return "improvement"
	}
	return ""
}

func shouldNotify(s, old notificationSnapshot) bool { return notificationReason(s, old) != "" }
