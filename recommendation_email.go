package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/mail"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type automationPolicy struct {
	NotificationChannel string `json:"notificationChannel"`
	AllowSwitch         bool   `json:"allowSwitch"`
	AllowCreditCheck    bool   `json:"allowCreditCheck"`
	AllowDirectDebit    bool   `json:"allowDirectDebit"`
	AllowPurchases      bool   `json:"allowPurchases"`
}

func privateConfig(path string, dst any) error {
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
		return errors.New("private configuration must be a regular file with mode 0600")
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	// Reject null and unknown fields so malformed consent fails validation.
	if len(bytes.TrimSpace(b)) == 0 || bytes.TrimSpace(b)[0] != '{' {
		return errors.New("invalid configuration object")
	}
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	if err = d.Decode(dst); err != nil {
		return errors.New("invalid private configuration")
	}
	var extra any
	if d.Decode(&extra) != io.EOF {
		return errors.New("unexpected extra configuration")
	}
	return nil
}
func loadAutomationPolicy(root string) (automationPolicy, error) {
	p := automationPolicy{NotificationChannel: "email"}
	err := privateConfig(filepath.Join(root, "data", "automation.json"), &p)
	if os.IsNotExist(err) {
		return p, nil
	}
	if err != nil {
		return p, err
	}
	switch p.NotificationChannel {
	case "email", "matrix", "none":
	default:
		return p, errors.New("invalid notification channel")
	}
	return p, nil
}

type recommendationEmailConfig struct {
	From        string `json:"from"`
	To          string `json:"to"`
	SMTPAccount string `json:"smtpAccount"`
}

func validMailbox(s string) bool {
	if strings.ContainsAny(s, "\r\n") {
		return false
	}
	a, err := mail.ParseAddress(s)
	return err == nil && a.Address == s && a.Name == ""
}
func recommendationMessage(c recommendationEmailConfig, s, old notificationSnapshot, reason string) (string, error) {
	if !validMailbox(c.From) || !validMailbox(c.To) || c.SMTPAccount == "" || strings.ContainsAny(c.SMTPAccount, "\r\n") {
		return "", errors.New("configure valid sender, recipient and SMTP account")
	}
	subject := "Powerslop: cheaper electricity recommendation"
	body := fmt.Sprintf("Current plan: %s\nRecommended plan: %s\nEstimated annual savings: $%.2f\nFirst-year savings: $%.2f\n\nReview the retailer's current terms and arrange the switch yourself. Powerslop has not applied to a supplier, authorised payment or made a purchase.\n", s.Current.Plan, s.Best.Plan, s.Current.Ongoing-s.Best.Ongoing, s.Current.FirstYear-s.Best.FirstYear)
	if reason == "current tariff changed" {
		subject = "Powerslop: current electricity tariff changed"
		body = fmt.Sprintf("Current plan: %s\nAnnual cost on identical consumption: $%.2f -> $%.2f\n\nNo supplier or payment action has been taken.\n", s.Current.Plan, old.Current.Ongoing, s.Current.Ongoing)
	}
	return fmt.Sprintf("From: %s\r\nTo: %s\r\nSubject: %s\r\nDate: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n%s", c.From, c.To, subject, time.Now().Format(time.RFC1123Z), strings.ReplaceAll(body, "\n", "\r\n")), nil
}
func notify(root string) error {
	policy, err := loadAutomationPolicy(root)
	if err != nil {
		return err
	}
	switch policy.NotificationChannel {
	case "none":
		return nil
	case "matrix":
		return notifyMatrix(root)
	case "email":
		return notifyEmail(root)
	}
	return errors.New("unknown notification channel")
}
func notifyEmail(root string) error {
	var c recommendationEmailConfig
	err := privateConfig(filepath.Join(root, "data", "recommendation-email.json"), &c)
	if os.IsNotExist(err) {
		fmt.Println("Recommendation email not configured; no message sent.")
		return nil
	}
	if err != nil {
		return err
	}
	report, err := os.ReadFile(filepath.Join(root, "reports", "latest.md"))
	if err != nil {
		return err
	}
	household, err := loadHousehold(root)
	if err != nil {
		return err
	}
	snapshot, err := parseNotificationSnapshot(string(report), household.CurrentRetailer)
	if err != nil {
		return notifyPublishedEmail(root, c, string(report), household.CurrentRetailer)
	}
	state := filepath.Join(root, "data", "email-last-verified.json")
	var old notificationSnapshot
	if b, e := os.ReadFile(state); e == nil {
		if json.Unmarshal(b, &old) != nil {
			return errors.New("invalid email notification state")
		}
	} else if !os.IsNotExist(e) {
		return e
	}
	save := func() error {
		b, e := json.Marshal(snapshot)
		if e != nil {
			return e
		}
		if e = os.WriteFile(state+".tmp", b, 0600); e != nil {
			return e
		}
		return os.Rename(state+".tmp", state)
	}
	reason := notificationReason(snapshot, old)
	if reason == "" {
		if old.Current.Plan == "" || old.Window != snapshot.Window {
			return save()
		}
		return nil
	}
	message, err := recommendationMessage(c, snapshot, old, reason)
	if err != nil {
		return err
	}
	return deliverRecommendation(root, c, message, save)
}
func deliverRecommendation(root string, c recommendationEmailConfig, message string, save func() error) error {
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "python3", filepath.Join(root, "credentials.py"), "send", "--root", root, "--account", c.SMTPAccount, "--recipient", c.To)
	cmd.Stdin = strings.NewReader(message)
	if err := cmd.Run(); err != nil {
		return errors.New("recommendation email delivery failed")
	}
	return save()
}

// For a partial year, email only the ranking's explicit unconditional
// recommendation and omit annual savings.
var publishedRecommendation = regexp.MustCompile(`(?m)^\*\*Lowest comparable recurring published tariff: \[([^\]\r\n]+)\]\((https://[^)\r\n]+)\) — ([^\r\n]+) \(\$([0-9]+\.[0-9]{2})/month\)\.\*\*`)

type publishedEmailOffer struct {
	Retailer, Source, Plan string
	Monthly                float64
}

func parsePublishedEmailOffer(report string) (publishedEmailOffer, error) {
	matches := publishedRecommendation.FindAllStringSubmatch(report, -1)
	if len(matches) != 1 {
		return publishedEmailOffer{}, errors.New("no unique unconditional published recommendation")
	}
	m := matches[0]
	source, e := url.Parse(m[2])
	if e != nil || source.Scheme != "https" || source.Hostname() == "" || source.User != nil {
		return publishedEmailOffer{}, errors.New("invalid source")
	}
	monthly, e := strconv.ParseFloat(m[4], 64)
	if e != nil || !finite(monthly) || monthly < 0 {
		return publishedEmailOffer{}, errors.New("invalid monthly cost")
	}
	return publishedEmailOffer{m[1], m[2], m[3], monthly}, nil
}
func notifyPublishedEmail(root string, c recommendationEmailConfig, report, current string) error {
	offer, e := parsePublishedEmailOffer(report)
	if e != nil {
		fmt.Println("Recommendation email withheld:", e)
		return nil
	}
	if current == "" || canonicalRetailer(current) == canonicalRetailer(offer.Retailer) {
		return nil
	}
	if !validMailbox(c.From) || !validMailbox(c.To) || c.SMTPAccount == "" || strings.ContainsAny(c.SMTPAccount, "\r\n") {
		return errors.New("configure valid sender, recipient and SMTP account")
	}
	state := filepath.Join(root, "data", "email-last-published.json")
	var old publishedEmailOffer
	if raw, e := os.ReadFile(state); e == nil {
		if json.Unmarshal(raw, &old) != nil {
			return errors.New("invalid published email state")
		}
	} else if !os.IsNotExist(e) {
		return e
	}
	if offer.Retailer == old.Retailer && offer.Plan == old.Plan && math.Abs(offer.Monthly-old.Monthly) < materialAnnualChange/12 {
		return nil
	}
	body := fmt.Sprintf("Current retailer: %s\r\nLowest comparable published offer: %s — %s\r\nEstimated recurring cost on observed consumption: $%.2f/month\r\nSource: %s\r\n\r\nSome retailers may be missing from the comparison. Actual savings may differ. Check eligibility, terms and any switching fees before applying. Powerslop has not submitted an application or payment authority.\r\n", current, offer.Retailer, offer.Plan, offer.Monthly, offer.Source)
	message := fmt.Sprintf("From: %s\r\nTo: %s\r\nSubject: Powerslop: published electricity recommendation\r\nDate: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n%s", c.From, c.To, time.Now().Format(time.RFC1123Z), body)
	return deliverRecommendation(root, c, message, func() error {
		b, e := json.Marshal(offer)
		if e != nil {
			return e
		}
		if e = os.WriteFile(state+".tmp", b, 0600); e != nil {
			return e
		}
		return os.Rename(state+".tmp", state)
	})
}
