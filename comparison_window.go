package main

import "time"

// The requested comparison period is the most recent full year ending at
// the last reliably available local date (portal has a one-day lag).
// End is exclusive; calendar arithmetic respects NZ daylight saving.
func comparisonWindow(now time.Time) (time.Time, time.Time) {
	local := now.In(nz)
	end := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, nz).AddDate(0, 0, -1)
	return end.AddDate(-1, 0, 0), end
}
