package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDefaultAutomationPolicy(t *testing.T) {
	root := t.TempDir()
	p, e := loadAutomationPolicy(root)
	if e != nil || p.NotificationChannel != "email" || p.AllowSwitch || p.AllowCreditCheck || p.AllowDirectDebit || p.AllowPurchases {
		t.Fatal("unsafe default", p, e)
	}
	if e = os.Mkdir(filepath.Join(root, "data"), 0700); e != nil {
		t.Fatal(e)
	}
	path := filepath.Join(root, "data", "automation.json")
	if e = os.WriteFile(path, []byte(`{"allowSwitch":true}`), 0600); e != nil {
		t.Fatal(e)
	}
	p, e = loadAutomationPolicy(root)
	if e != nil || !p.AllowSwitch || p.AllowDirectDebit || p.NotificationChannel != "email" {
		t.Fatal(p, e)
	}
	if e = os.WriteFile(path, []byte(`{"allowSwitch":"true"}`), 0600); e != nil {
		t.Fatal(e)
	}
	if _, e = loadAutomationPolicy(root); e == nil {
		t.Fatal("accepted malformed consent")
	}
}

func TestRecommendationMessageNoSensitiveData(t *testing.T) {
	cfg := recommendationEmailConfig{"sender@example.invalid", "customer@example.invalid", "demo"}
	s := notificationSnapshot{Best: notificationOffer{"New — Standard", 1000, 900}, Current: notificationOffer{"Old — Standard", 1200, 1200}}
	m, e := recommendationMessage(cfg, s, notificationSnapshot{}, "improvement")
	if e != nil || !strings.Contains(m, "$200.00") || !strings.Contains(m, "arrange the switch yourself") {
		t.Fatal(m, e)
	}
	cfg.To = "customer@example.invalid\r\nBcc: leak@example.invalid"
	if _, e = recommendationMessage(cfg, s, notificationSnapshot{}, "improvement"); e == nil {
		t.Fatal("header injection")
	}
}

func TestPublishedRecommendationFallback(t *testing.T) {
	report := "**Lowest comparable recurring published tariff: [Local Energy](https://switch.local.energy/en_NZ) — Standard ($110.25/month).** This is modeled."
	o, e := parsePublishedEmailOffer(report)
	if e != nil || o.Retailer != "Local Energy" || o.Monthly != 110.25 {
		t.Fatal(o, e)
	}
	if _, e = parsePublishedEmailOffer(report + "\n" + report); e == nil {
		t.Fatal("ambiguous recommendation")
	}
}
