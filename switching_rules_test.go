package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func switchCosts() []publishedCost {
	return []publishedCost{
		{Retailer: "Cheap estimate", Name: "Spot", Monthly: 100},
		{Retailer: "Bundle", Name: "Power", Note: "mandatory broadband included", Monthly: 150, Unconditional: true},
		{Retailer: "Winner", Name: "Anytime", Monthly: 280, Unconditional: true},
		{Retailer: "Mine", Name: "Standard", Monthly: 320, Unconditional: true},
	}
}

func TestSwitchRules(t *testing.T) {
	today, _ := day("2026-12-20")
	rules := switchRules{CurrentRetailer: "Mine", MinAnnualSaving: 150, MaxSwitchesPerYear: 2, MinDaysBetweenSwitches: 90, ConfirmDays: 2}
	got := decideSwitch(rules, switchCosts(), 12, nil, today)
	if got.Action != "watching" || got.To != "Winner" || got.AnnualSaving != 480 {
		t.Fatalf("%+v", got)
	}
	history := []switchDecision{
		{Date: "2026-12-18", From: "Mine", To: "Winner", Plan: "Anytime", AnnualSaving: 480},
		{Date: "2026-12-19", From: "Mine", To: "Winner", Plan: "Anytime", AnnualSaving: 480},
	}
	if got = decideSwitch(rules, switchCosts(), 12, history, today); got.Action != "would-switch" || len(got.Reasons) != 1 {
		t.Fatalf("%+v", got)
	}
	for name, change := range map[string]func(*switchRules){
		"small saving": func(r *switchRules) { r.MinAnnualSaving = 500 },
		"too soon":     func(r *switchRules) { r.SwitchDates = []string{"2026-12-02"} },
		"yearly limit": func(r *switchRules) { r.SwitchDates, r.MaxSwitchesPerYear = []string{"2026-01-05"}, 1 },
	} {
		r := rules
		change(&r)
		if got = decideSwitch(r, switchCosts(), 12, history, today); got.Action != "stay" {
			t.Fatalf("%s: %+v", name, got)
		}
	}
	if got = decideSwitch(rules, switchCosts(), 5, history, today); got.Action != "cannot-decide" {
		t.Fatalf("%+v", got)
	}
	rules.CurrentRetailer = "Unknown"
	if got = decideSwitch(rules, switchCosts(), 12, history, today); got.Action != "cannot-decide" {
		t.Fatalf("%+v", got)
	}
}

func TestSwitchCheckNeedsRulesAndLogsOncePerDay(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "data"), 0700); err != nil {
		t.Fatal(err)
	}
	today, _ := day("2026-12-20")
	var out bytes.Buffer
	if err := writeSwitchCheck(&out, root, switchCosts(), 12, today); err != nil || out.Len() != 0 {
		t.Fatal(err, out.String())
	}
	if err := os.WriteFile(filepath.Join(root, "data", "switch-rules.json"), []byte(`{"CurrentRetailer":"Mine"}`), 0600); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := writeSwitchCheck(&out, root, switchCosts(), 12, today); err != nil {
			t.Fatal(err)
		}
	}
	log, err := readSwitchLog(filepath.Join(root, "data", "switch-log.jsonl"))
	if err != nil || len(log) != 1 || !strings.Contains(out.String(), "Nothing is submitted") {
		t.Fatal(err, log, out.String())
	}
}
