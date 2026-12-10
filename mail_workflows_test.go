package main

import (
	"context"
	"net/mail"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCredentialReferencesAndPrivateSettings(t *testing.T) {
	root := t.TempDir()
	t.Setenv("WATTSNIPE_TEST_SECRET", "synthetic")
	dir := filepath.Join(root, "data")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "credentials.json")
	if err := os.WriteFile(path, []byte(`{"secrets":{"demo":{"provider":"env","name":"WATTSNIPE_TEST_SECRET"}},"smtpProfiles":{"demo":{"host":"smtp.example.invalid","port":587,"security":"starttls","username":"demo","from":"sender@example.invalid","password":{"secretRef":"demo"}}}}`), 0600); err != nil {
		t.Fatal(err)
	}
	settings, err := loadCredentials(root)
	if err != nil {
		t.Fatal(err)
	}
	value, err := settings.resolve(context.Background(), map[string]any{"secretRef": "demo"})
	if err != nil || value != "synthetic" {
		t.Fatal("credential did not resolve")
	}
	if err := mailTransport(context.Background(), root, "demo", "", nil, true); err != nil {
		t.Fatal(err)
	}
	if err := mailTransport(context.Background(), root, "demo", "valid@example.invalid", []byte("From: other@example.invalid\r\nTo: valid@example.invalid\r\n\r\nExample"), false); err == nil {
		t.Fatal("mismatched sender accepted")
	}
	if _, err := resolveSecret(context.Background(), map[string]string{"provider": "aliasvault", "item": "--help", "field": "password"}); err == nil {
		t.Fatal("option-like vault item accepted")
	}
	if err := os.Chmod(path, 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := loadCredentials(root); err == nil {
		t.Fatal("public credential settings accepted")
	}
}

func TestIncomingRetailerAndFormat(t *testing.T) {
	subject := "Your requested electricity pricing information"
	if !approvedReply("mercury.co.nz", subject) || approvedReply("unrelated.co.nz", subject) ||
		approvedReply("mercury.co.nz.evil.test", subject) || approvedReply("mercury.co.nz", "Your monthly invoice") ||
		!approvedReply("contact.co.nz", "Re: EIEP14A request") {
		t.Fatal("incorrect retailer reply filtering")
	}
	if !expectedEIEP([]byte("HDR,PRCSCHD,1.0,TRUS,TRUS,ANY")) || expectedEIEP([]byte("not a tariff")) {
		t.Fatal("incorrect tariff attachment filtering")
	}
}

func TestCreditConsentAuthentication(t *testing.T) {
	cfg := creditConsentConfig{
		ConsentEnabled: true, ApplicationID: "test", ApplicationSubmittedAt: "2026-12-01T00:00:00Z",
		ConsentExpiresAt: "2026-12-10T00:00:00Z", Sender: creditSender, Account: "customer@example.com",
		Subject: "Credit Check Consent", TrustedAuthserv: "mx.example.com", DKIMDomain: "signed.example.com",
		MessageID: "<request@example.com>",
	}
	raw := "From: admin1@local.energy\r\nTo: customer@example.com\r\nSubject: Credit Check Consent\r\n" +
		"Date: Wed, 02 Dec 2026 01:00:00 +0000\r\nMessage-ID: <request@example.com>\r\n" +
		"Authentication-Results: mx.example.com; dkim=pass (2048-bit key; unprotected) header.d=signed.example.com\r\n" +
		"\r\nPlease confirm consent YES or NO for a Centrix credit check."
	now := time.Date(2026, 12, 2, 3, 0, 0, 0, time.UTC)
	matches := func(raw string, cfg creditConsentConfig, now time.Time) bool {
		t.Helper()
		message, err := mail.ReadMessage(strings.NewReader(raw))
		if err != nil {
			t.Fatal(err)
		}
		return matchesCredit(message, cfg, now)
	}
	if !matches(raw, cfg, now) {
		t.Fatal("verified consent request rejected")
	}
	if matches(strings.Replace(raw, "header.d=signed.example.com", "header.d=evil.example.com", 1), cfg, now) ||
		matches(strings.Replace(raw, "From:", "Reply-To: evil@example.com\r\nFrom:", 1), cfg, now) ||
		matches(raw, cfg, now.Add(20*24*time.Hour)) {
		t.Fatal("spoofed or expired consent request accepted")
	}
	cfg.MessageID = "<another@example.com>"
	if matches(raw, cfg, now) {
		t.Fatal("wrong message ID accepted")
	}
	cfg.ConsentEnabled = false
	cfg.MessageID = "<request@example.com>"
	if matches(raw, cfg, now) {
		t.Fatal("consent accepted while disabled")
	}
}

func TestOnboardingMailRequiresAuthenticationAndAddress(t *testing.T) {
	raw := "From: admin@local.energy\r\nTo: customer@example.invalid\r\n" +
		"Subject: Welcome to Local Energy – Your Electricity Supply Has Been Switched\r\n" +
		"Date: Wed, 2 Dec 2026 00:00:00 +0000\r\nAuthentication-Results: mx.example.invalid; dkim=pass header.d=local.energy\r\n\r\n" +
		"Your supply has successfully switched.\nAccount number: */DEMO123\nInstall address: */Example Street, Example City\n" +
		"Local Energy plan: */Standard\nSwitch date: */2026-12-02"
	cfg := onboardingMailConfig{Account: "customer@example.invalid", TrustedAuthserv: "mx.example.invalid",
		DKIMDomain: "local.energy", InstallAddress: "Example Street, Example City"}
	submitted := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	classify := func(cfg onboardingMailConfig, start time.Time) string {
		t.Helper()
		message, err := mail.ReadMessage(strings.NewReader(raw))
		if err != nil {
			t.Fatal(err)
		}
		return classifyOnboarding(message, cfg, start, submitted.Add(48*time.Hour), "")["state"]
	}
	if classify(cfg, submitted) != "supply-switched" || classify(cfg, submitted.Add(48*time.Hour)) != "" {
		t.Fatal("unexpected onboarding message classification")
	}
	wrongServer := cfg
	wrongServer.TrustedAuthserv = "other.example.invalid"
	cfg.InstallAddress = "Different Street"
	if classify(cfg, submitted) != "" || classify(wrongServer, submitted) != "" {
		t.Fatal("unexpected authenticated onboarding candidate")
	}
}
