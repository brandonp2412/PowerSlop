package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"mime"
	"net/mail"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"golang.org/x/sys/unix"
	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
)

const creditSender = "admin1@local.energy"

const creditSubject = "Credit Check Consent – Local Energy Application"

type creditConsentConfig struct {
	Account                string `json:"account"`
	Maildir                string `json:"maildir"`
	SMTPAccount            string `json:"smtpAccount"`
	ConsentEnabled         bool   `json:"consentEnabled"`
	AutoReplyEnabled       bool   `json:"autoReplyEnabled"`
	ApplicationID          string `json:"applicationId"`
	ApplicationSubmittedAt string `json:"applicationSubmittedAt"`
	ConsentExpiresAt       string `json:"consentExpiresAt"`
	Sender                 string `json:"sender"`
	Subject                string `json:"subject"`
	TrustedAuthserv        string `json:"trustedAuthserv"`
	DKIMDomain             string `json:"dkimDomain"`
	MessageID              string `json:"messageId"`
}

func messageTo(message *mail.Message, account string) bool {
	for _, header := range message.Header["To"] {
		addresses, _ := mail.ParseAddressList(header)
		for _, address := range addresses {
			if strings.EqualFold(account, address.Address) {
				return true
			}
		}
	}
	return false
}

var authComment = regexp.MustCompile(`\([^()]*\)`)

func trustedMail(message *mail.Message, server, domain string) bool {
	headers := message.Header["Authentication-Results"]
	if len(headers) == 0 || server == "" || domain == "" {
		return false
	}
	header := strings.NewReplacer(`\t`, " ", "\t", " ").Replace(headers[0])
	authserv, results, _ := strings.Cut(header, ";")
	if !strings.EqualFold(strings.TrimSpace(authserv), server) {
		return false
	}
	results = authComment.ReplaceAllString(results, "")
	return regexp.MustCompile(`(?i)(?:^|[;\s])dkim=pass\b[^;]*\bheader\.d=` + regexp.QuoteMeta(domain) + `(?:\s|;|$)`).MatchString(results)
}

func plainMail(message *mail.Message) string {
	var body string
	err := walkMail(message.Header, message.Body, func(part mailPart) {
		if body == "" && part.kind == "text/plain" && !part.attachment {
			body = string(part.body)
		}
	}, 0)
	if err != nil {
		return ""
	}
	return body
}

func creditLanguage(body string) bool {
	body = strings.ToLower(body)
	for _, phrase := range []string{"credit check", "centrix", "yes", "no", "consent"} {
		if !strings.Contains(body, phrase) {
			return false
		}
	}
	return true
}

var consentMessageID = regexp.MustCompile(`^<[^<>\s]+@[^<>\s]+>$`)

func matchesCredit(message *mail.Message, cfg creditConsentConfig, now time.Time) bool {
	start, e1 := time.Parse(time.RFC3339Nano, cfg.ApplicationSubmittedAt)
	end, e2 := time.Parse(time.RFC3339Nano, cfg.ConsentExpiresAt)
	received, e3 := message.Header.Date()
	sender, reply := mailAddress(message.Header.Get("From")), message.Header.Get("Reply-To")
	id := message.Header.Get("Message-ID")
	return cfg.ConsentEnabled && cfg.ApplicationID != "" && e1 == nil && e2 == nil && e3 == nil &&
		!now.Before(start) && !now.After(end) && end.Sub(start) <= 30*24*time.Hour &&
		!received.Before(start) && !received.After(now) &&
		sender == strings.ToLower(cfg.Sender) && (reply == "" || mailAddress(reply) == sender) &&
		messageTo(message, cfg.Account) && decodedHeader(message.Header.Get("Subject")) == cfg.Subject &&
		consentMessageID.MatchString(id) && (cfg.MessageID == "" || cfg.MessageID == id) &&
		trustedMail(message, cfg.TrustedAuthserv, cfg.DKIMDomain) && creditLanguage(plainMail(message))
}

func scanPrivateMail(config, maildir, query string, visit func(*mail.Message)) error {
	dir, err := filepath.EvalSymlinks(maildir)
	if err != nil {
		return err
	}
	files, err := notmuchFiles(config, query)
	if err != nil {
		return err
	}
	for _, path := range files {
		if path == "" {
			continue
		}
		resolved, err := filepath.EvalSymlinks(path)
		if err != nil {
			continue
		}
		if rel, err := filepath.Rel(dir, resolved); err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) {
			continue
		}
		data, err := readMail(resolved, 2_000_000)
		if err != nil {
			return err
		}
		message, err := mail.ReadMessage(bytes.NewReader(data))
		if err == nil {
			visit(message)
		}
	}
	return nil
}

func runCreditConsent(root string, automatic, dryRun bool) error {
	policy, err := loadAutomationPolicy(root)
	if err != nil {
		return err
	}
	if !policy.AllowCreditCheck {
		fmt.Println("Credit-check automation disabled by policy")
		return nil
	}
	dir := filepath.Join(root, "data")
	var cfg creditConsentConfig
	if err := privateConfig(filepath.Join(dir, "credit-consent.json"), &cfg); err != nil {
		return err
	}
	if !cfg.ConsentEnabled || automatic && !cfg.AutoReplyEnabled {
		fmt.Println("Consent disabled for the requested mode")
		return nil
	}
	if !automatic && cfg.MessageID == "" {
		return fmt.Errorf("manual mode requires the exact message ID")
	}
	if !validMailbox(cfg.Account) || !validMailbox(cfg.Sender) || cfg.Subject == "" || strings.ContainsAny(cfg.Subject, "\r\n\x00") {
		return fmt.Errorf("invalid consent mail settings")
	}
	seen := make(map[string]bool)
	var ids []string
	err = scanPrivateMail(defaultNotmuchConfig(), cfg.Maildir, `from:`+cfg.Sender+` and subject:"Credit Check Consent"`, func(message *mail.Message) {
		id := message.Header.Get("Message-ID")
		if !seen[id] && matchesCredit(message, cfg, time.Now()) {
			ids = append(ids, id)
		}
		seen[id] = true
	})
	if err != nil {
		return err
	}
	if len(ids) != 1 {
		return fmt.Errorf("expected exactly one verified request; found %d", len(ids))
	}
	lock, err := os.OpenFile(filepath.Join(dir, "credit-consent.lock"), os.O_CREATE|os.O_WRONLY|unix.O_NOFOLLOW, 0600)
	if err != nil {
		return err
	}
	defer lock.Close()
	if err := unix.Flock(int(lock.Fd()), unix.LOCK_EX); err != nil {
		return err
	}
	journal := filepath.Join(dir, "credit-consent-journal.json")
	records := map[string]json.RawMessage{}
	if err := readJSONFile(journal, &records); err != nil && !os.IsNotExist(err) {
		return err
	}
	if records == nil {
		return fmt.Errorf("invalid consent journal")
	}
	if _, ok := records[cfg.ApplicationID]; ok {
		fmt.Println("Application already attempted; do not resend")
		return nil
	}
	fmt.Printf("To: %s\nSubject: Re: %s\nBody: YES\n", cfg.Sender, cfg.Subject)
	if dryRun {
		fmt.Println("DRY RUN: no email sent")
		return nil
	}
	ctx := context.Background()
	if err := mailTransport(ctx, root, cfg.SMTPAccount, "", nil, true); err != nil {
		return err
	}
	_, domain, _ := strings.Cut(cfg.Account, "@")
	replyID := fmt.Sprintf("<%s@%s>", rand.Text(), domain)
	subject := mime.QEncoding.Encode("UTF-8", "Re: "+cfg.Subject)
	reply := fmt.Sprintf("From: %s\r\nTo: %s\r\nSubject: %s\r\nIn-Reply-To: %s\r\nReferences: %s\r\nMessage-ID: %s\r\nDate: %s\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nYES\r\n",
		cfg.Account, cfg.Sender, subject, ids[0], ids[0], replyID, time.Now().Format(time.RFC1123Z))
	save := func(state string) error {
		records[cfg.ApplicationID], _ = json.Marshal(map[string]string{"state": state, "requestId": ids[0], "replyId": replyID})
		payload, err := json.MarshalIndent(records, "", "  ")
		if err != nil {
			return err
		}
		return writePrivateAtomic(journal, payload)
	}
	if err := save("attempting"); err != nil {
		return err
	}
	if err := mailTransport(ctx, root, cfg.SMTPAccount, cfg.Sender, []byte(reply), false); err != nil {
		return err
	}
	if err := save("smtp-accepted"); err != nil {
		return err
	}
	fmt.Println("SMTP accepted the single reply")
	return nil
}

type onboardingMailConfig struct {
	ApplicationID    string `json:"applicationId"`
	Account          string `json:"account"`
	InstallAddress   string `json:"installAddress"`
	Maildir          string `json:"maildir"`
	NotmuchConfig    string `json:"notmuchConfig"`
	TrustedAuthserv  string `json:"trustedAuthserv"`
	DKIMDomain       string `json:"dkimDomain"`
	CreditDKIMDomain string `json:"creditDkimDomain"`
	AutoReply        bool   `json:"autoReplyCreditConsent"`
	SMTPAccount      string `json:"smtpAccount"`
}

var (
	appIDPattern  = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,100}$`)
	mailWords     = regexp.MustCompile(`[\pL\pN_]+`)
	switchAccount = regexp.MustCompile(`(?i)Account number:\s*\*?/?\s*([A-Z0-9-]+)`)
	switchDate    = regexp.MustCompile(`(?i)Switch date:\s*\*?/?\s*(\d{4}-\d{2}-\d{2})`)
	switchAddress = regexp.MustCompile(`(?i)Install address:\s*\*?/?\s*([^\r\n]+)`)
	switchPlan    = regexp.MustCompile(`(?i)Local Energy plan:\s*\*?/?\s*([^\r\n]+)`)
)

func normalMailText(text string) string {
	return strings.Join(mailWords.FindAllString(cases.Fold().String(norm.NFKC.String(text)), -1), " ")
}

func classifyOnboarding(message *mail.Message, cfg onboardingMailConfig, submitted, now time.Time, name string) map[string]string {
	sender, domain := mailAddress(message.Header.Get("From")), cfg.DKIMDomain
	if sender == creditSender {
		domain = cfg.CreditDKIMDomain
	}
	received, err := message.Header.Date()
	reply := message.Header.Get("Reply-To")
	if err != nil || received.Before(submitted) || received.After(now) || !trustedMail(message, cfg.TrustedAuthserv, domain) ||
		!messageTo(message, cfg.Account) || (reply != "" && mailAddress(reply) != sender) {
		return nil
	}
	body := plainMail(message)
	if body == "" || (name != "" && !strings.Contains(normalMailText(body), normalMailText(name))) {
		return nil
	}
	subject, lower := decodedHeader(message.Header.Get("Subject")), strings.ToLower(body)
	switch {
	case sender == creditSender && subject == creditSubject && creditLanguage(body):
		return map[string]string{"state": "credit-consent-requested"}
	case sender == "hello@local.energy" && subject == "Welcome to Local Energy" && strings.Contains(lower, "received your application"):
		return map[string]string{"state": "application-received"}
	case sender == "admin@local.energy" && subject == "Welcome to Local Energy – Your Electricity Supply Has Been Switched" && strings.Contains(lower, "successfully switched"):
		account, date, address, plan := switchAccount.FindStringSubmatch(body), switchDate.FindStringSubmatch(body), switchAddress.FindStringSubmatch(body), switchPlan.FindStringSubmatch(body)
		if account == nil || date == nil || address == nil || plan == nil || normalMailText(cfg.InstallAddress) != normalMailText(strings.TrimRight(address[1], " */")) {
			return nil
		}
		if _, err := time.Parse(time.DateOnly, date[1]); err != nil {
			return nil
		}
		return map[string]string{"state": "supply-switched", "accountNumber": account[1], "effectiveDate": date[1],
			"plan": strings.TrimRight(plan[1], " */"), "paymentSetup": "separate-unverified", "portal": "not-available-at-discovery"}
	}
	return nil
}

func pollOnboardingMail(root string) error {
	dir := filepath.Join(root, "data")
	var cfg onboardingMailConfig
	if err := privateConfig(filepath.Join(dir, "onboarding-mail.json"), &cfg); err != nil {
		return err
	}
	if !appIDPattern.MatchString(cfg.ApplicationID) {
		return fmt.Errorf("invalid application ID")
	}
	journal := filepath.Join(dir, "onboarding-journal", cfg.ApplicationID)
	var submitted struct{ ProviderID, AttemptedAt string }
	if err := readJSONFile(journal+".json", &submitted); err != nil {
		return err
	}
	start, err := time.Parse(time.RFC3339Nano, submitted.AttemptedAt)
	if err != nil || submitted.ProviderID != "local-energy" {
		return fmt.Errorf("invalid Local Energy submission")
	}
	var application map[string]any
	if err := privateConfig(filepath.Join(dir, "onboarding.json"), &application); err != nil {
		return err
	}
	settings, err := loadCredentials(root)
	if err != nil {
		return err
	}
	customer, err := settings.resolve(context.Background(), application["customer"])
	if err != nil {
		return err
	}
	fields, _ := customer.(map[string]any)
	auth, _ := application["authorization"].(map[string]any)
	account, _ := fields["email"].(string)
	name, _ := fields["fullName"].(string)
	if auth["applicationId"] != cfg.ApplicationID || application["providerId"] != "local-energy" || !validMailbox(account) || !strings.EqualFold(account, cfg.Account) {
		return fmt.Errorf("application and mailbox configuration mismatch")
	}
	var best map[string]string
	if err := readJSONFile(journal+".mail.json", &best); err != nil && !os.IsNotExist(err) {
		return err
	}
	rank := map[string]int{"application-received": 1, "credit-consent-requested": 2, "supply-switched": 3}
	err = scanPrivateMail(cfg.NotmuchConfig, cfg.Maildir, `from:local.energy and (subject:"Welcome to Local Energy" or subject:"Credit Check Consent")`, func(message *mail.Message) {
		result := classifyOnboarding(message, cfg, start, time.Now(), name)
		if rank[result["state"]] > rank[best["state"]] {
			best = result
		}
	})
	if err != nil {
		return err
	}
	if best == nil {
		fmt.Println("No matching authenticated onboarding message")
		return nil
	}
	out, err := json.Marshal(best)
	if err != nil {
		return err
	}
	if err := writePrivateAtomic(journal+".mail.json", out); err != nil {
		return err
	}
	fmt.Println(best["state"])
	policy, err := loadAutomationPolicy(root)
	if err != nil {
		return err
	}
	if best["state"] == "supply-switched" && policy.AllowDirectDebit {
		if _, err := os.Stat(filepath.Join(dir, "direct-debit-delegation.json")); err == nil {
			cmd := exec.Command("node", filepath.Join(root, "direct-debit.mjs"))
			cmd.Dir, cmd.Stdout, cmd.Stderr = root, os.Stdout, os.Stderr
			return cmd.Run()
		}
	}
	if best["state"] != "credit-consent-requested" || !cfg.AutoReply || !policy.AllowCreditCheck {
		return nil
	}
	if auth["creditCheckApproved"] != true {
		return fmt.Errorf("credit-check consent has not been authorised in advance")
	}
	consent := creditConsentConfig{
		Account: cfg.Account, Maildir: cfg.Maildir, SMTPAccount: cfg.SMTPAccount,
		ConsentEnabled: true, AutoReplyEnabled: true, ApplicationID: cfg.ApplicationID,
		ApplicationSubmittedAt: submitted.AttemptedAt,
		ConsentExpiresAt:       start.UTC().Add(30 * 24 * time.Hour).Format("2006-01-02T15:04:05.999999999-07:00"),
		Sender:                 creditSender, Subject: creditSubject, TrustedAuthserv: cfg.TrustedAuthserv, DKIMDomain: cfg.CreditDKIMDomain,
	}
	path := filepath.Join(dir, "credit-consent.json")
	var existing creditConsentConfig
	if err := privateConfig(path, &existing); os.IsNotExist(err) {
		file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return err
		}
		err = json.NewEncoder(file).Encode(consent)
		closeErr := file.Close()
		if err != nil {
			return err
		}
		if closeErr != nil {
			return closeErr
		}
	} else if err != nil || !sameConsentSettings(existing, consent) {
		return fmt.Errorf("existing consent configuration differs; reconcile privately")
	}
	return runCreditConsent(root, true, false)
}

func sameConsentSettings(existing, expected creditConsentConfig) bool {
	oldExpiry, oldErr := time.Parse(time.RFC3339Nano, existing.ConsentExpiresAt)
	newExpiry, newErr := time.Parse(time.RFC3339Nano, expected.ConsentExpiresAt)
	if oldErr != nil || newErr != nil || !oldExpiry.Equal(newExpiry) {
		return false
	}
	existing.ConsentExpiresAt = expected.ConsentExpiresAt
	return existing == expected
}
