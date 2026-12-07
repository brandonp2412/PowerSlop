package main

import "testing"

func TestOverdueRetailersAreListedAfterFiveWeekdays(t *testing.T) {
	contacts := []mailboxContact{{Retailer: "Silent"}, {Retailer: "Answered"}, {Retailer: "Old file"}, {Retailer: "Never asked"}}
	// Friday 4 December 2026, so the fifth weekday is Friday 11 December.
	state := map[string]string{"Silent": "2026-12-04", "Answered": "2026-12-04", "Old file": "2026-12-04"}
	received := map[string]string{"Answered": "2026-12-08", "Old file": "2026-09-01"}
	if got := publicOverdue(contacts, state, received, "2026-12-11"); len(got) != 0 {
		t.Fatal(got)
	}
	got := publicOverdue(contacts, state, received, "2026-12-12")
	if len(got) != 2 || got[0] != "| Silent | 2026-12-04 | 2026-12-11 |" || got[1] != "| Old file | 2026-12-04 | 2026-12-11 |" {
		t.Fatal(got)
	}
}
