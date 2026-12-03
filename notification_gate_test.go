package main

import "testing"

func TestVerifiedNotificationGate(t *testing.T) {
	report := "## Eligible verified current plans\nMeter coverage: 17520/17520 half-hours (2025-12-01 to 2026-11-30 inclusive).\n| Plan | Ongoing annual | First year |\n|---|---:|---:|\n| Other — Better | $3000 | $3100 |\n| Current — Existing | $3200 | $3200 |\n"
	s, e := parseNotificationSnapshot(report, "Current")
	if e != nil || !shouldNotify(s, notificationSnapshot{}) || shouldNotify(s, s) {
		t.Fatal(s, e)
	}
	s.Best.FirstYear = 3300
	if shouldNotify(s, notificationSnapshot{}) {
		t.Fatal("first year loses money")
	}
	if _, e = parseNotificationSnapshot(report, "unknown"); e == nil {
		t.Fatal("unknown current tariff")
	}
}

func TestCurrentTariffChange(t *testing.T) {
	old := notificationSnapshot{Current: notificationOffer{"Current — Existing", 3000, 3000}, Best: notificationOffer{"Current — Existing", 3000, 3000}, Window: "same"}
	now := old
	now.Current.Ongoing = 3020
	now.Best = now.Current
	if notificationReason(now, old) != "current tariff changed" {
		t.Fatal("material change suppressed")
	}
	now.Window = "different"
	if shouldNotify(now, old) {
		t.Fatal("different consumption compared")
	}
}
