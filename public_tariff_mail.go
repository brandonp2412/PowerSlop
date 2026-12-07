package main

import (
	"archive/zip"
	"bytes"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"net"
	"net/mail"
	"net/smtp"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/emersion/go-imap"
	"github.com/emersion/go-imap/client"
)

const tariffMailboxState = "PowerSlopRequests"

const tariffMailboxSubject = "EIEP14A request for generally available residential tariffs - Vector Auckland"

const tariffMailboxBody = "Please provide current generally available residential electricity tariff plans and product codes for the Vector Auckland network under clause 11.32G, in EIEP14A CSV or JSON format. Please include rates, fees, schedules, eligibility and GST basis. This is a general market data request, not a request for any individual account, ICP, consumption data or switching. We intend to publish a catalogue of generally available tariff facts for public comparison. Please flag any restrictions on reuse. Thank you."

type mailboxContact struct {
	Retailer           string `json:"retailer"`
	Email              string `json:"email"`
	InitialRequestDate string `json:"initialRequestDate"`
}

type mailboxReservation struct {
	Retailer string `json:"retailer"`
	Date     string `json:"date"`
	Kind     string `json:"kind,omitempty"`
}

const tariffFollowUpBody = "Thank you for your reply. This is a request under clause 11.32G(1) of the Electricity Industry Participation Code, which applies when any person asks a retailer for information about its current generally available retail tariff plans. That clause does not require an address or ICP, and this is not a request about any individual connection, account or consumption.\r\n\r\nPlease send all of your current generally available residential retail tariff plans, with their product identification codes, that apply on the Vector network in Auckland, in EIEP14A CSV or JSON format, within 5 business days. If a plan varies by location, please include each variation. The data is for a public comparison catalogue; please flag any restrictions on reuse. Thank you."

var (
	locationRequest = regexp.MustCompile(`(?i)(?:\b(?:provide|supply|send|confirm|give|share|tell|need|require)\b[^.\n]{0,80}\b(?:address|icp)\b|\byour\s+(?:full\s+|supply\s+|property\s+|installation\s+)*(?:address|icp)\b)`)
	quotedMarker    = regexp.MustCompile(`(?im)^(?:-{2,}\s*original message\s*-{2,}|on .{0,120}wrote:|from:\s.*|>.*)$`)
	messageIDValue  = regexp.MustCompile(`^<[^<>\s]{1,200}>$`)
)

var publicTariffSubject = regexp.MustCompile(`(?i)\beiep14a\b`)

var unrelatedTariffSubject = regexp.MustCompile(`(?i)\beiep(?:13[a-z]|14[b-c])\b`)

func addressDomain(address string) string {
	_, d, _ := strings.Cut(address, "@")
	return strings.ToLower(d)
}

func publicTrustedReply(message *mail.Message, mailbox, expected string) bool {
	if len(message.Header["From"]) != 1 || len(message.Header["To"]) != 1 {
		return false
	}
	from := mailAddress(message.Header.Get("From"))
	if from == "" || addressDomain(from) != expected || !messageTo(message, mailbox) {
		return false
	}
	subject := decodedHeader(message.Header.Get("Subject"))
	if !publicTariffSubject.MatchString(subject) || unrelatedTariffSubject.MatchString(subject) {
		return false
	}
	auth := message.Header["Authentication-Results"]
	if len(auth) == 0 {
		return false
	}
	authserv, results, found := strings.Cut(auth[0], ";")
	if !found || !strings.EqualFold(strings.TrimSpace(authserv), addressDomain(mailbox)) {
		return false
	}
	results = authComment.ReplaceAllString(results, "")
	for _, test := range []string{`dmarc=pass\b[^;]*\bheader\.from=`, `dkim=pass\b[^;]*\bheader\.d=`} {
		if regexp.MustCompile(`(?i)(?:^|[;\s])` + test + regexp.QuoteMeta(expected) + `(?:\s|;|$)`).MatchString(results) {
			return true
		}
	}
	return false
}

func publicAttachmentPayloads(message *mail.Message, visit func([]byte)) error {
	total := 0
	accept := func(data []byte) {
		if len(data) > 2*tariffFileLimit-total {
			return
		}
		total += len(data)
		head := bytes.TrimSpace(data)
		if bytes.HasPrefix(head, []byte("HDR,PRCSCHD,")) || bytes.HasPrefix(head, []byte("{")) {
			visit(data)
		}
	}
	return walkMail(message.Header, message.Body, func(part mailPart) {
		if !part.attachment {
			return
		}
		switch strings.ToLower(filepath.Ext(part.name)) {
		case ".csv", ".txt", ".json":
			accept(part.body)
		case ".zip":
			z, e := zip.NewReader(bytes.NewReader(part.body), int64(len(part.body)))
			if e != nil || len(z.File) > 100 {
				return
			}
			var size uint64
			for _, f := range z.File {
				if f.UncompressedSize64 > tariffFileLimit || f.UncompressedSize64 > 2*tariffFileLimit-size {
					return
				}
				size += f.UncompressedSize64
			}
			if size > uint64(2*tariffFileLimit-total) {
				return
			}
			for _, f := range z.File {
				if f.FileInfo().IsDir() {
					continue
				}
				if !publicEnum(strings.ToLower(filepath.Ext(f.Name)), ".csv", ".txt", ".json") {
					continue
				}
				r, e := f.Open()
				if e != nil {
					continue
				}
				data, e := io.ReadAll(io.LimitReader(r, tariffFileLimit+1))
				r.Close()
				if e == nil {
					accept(data)
				}
			}
		}
	}, 0)
}

func publicIMAPFetch(c *client.Client, uid uint32, section *imap.BodySectionName, limit int64) ([]byte, uint32, error) {
	set := new(imap.SeqSet)
	set.AddNum(uid)
	messages := make(chan *imap.Message, 1)
	done := make(chan error, 1)
	go func() { done <- c.UidFetch(set, []imap.FetchItem{imap.FetchRFC822Size, section.FetchItem()}, messages) }()
	var data []byte
	var size uint32
	var readErr error
	for message := range messages {
		if message == nil {
			continue
		}
		size = message.Size
		if body := message.GetBody(section); body != nil && int64(body.Len()) <= limit {
			data, readErr = io.ReadAll(io.LimitReader(body, limit+1))
		}
	}
	if e := <-done; e != nil {
		return nil, 0, e
	}
	if readErr != nil {
		return nil, 0, readErr
	}
	if int64(len(data)) > limit {
		return nil, size, nil
	}
	return data, size, nil
}

func publicMailboxReservations(c *client.Client) (map[string]string, error) {
	if _, e := c.Select(tariffMailboxState, true); e != nil {
		if e = c.Create(tariffMailboxState); e != nil {
			return nil, e
		}
		if _, e = c.Select(tariffMailboxState, true); e != nil {
			return nil, e
		}
	}
	uids, e := c.UidSearch(imap.NewSearchCriteria())
	if e != nil {
		return nil, e
	}
	state := map[string]string{}
	section := &imap.BodySectionName{Peek: true}
	for _, uid := range uids {
		data, _, e := publicIMAPFetch(c, uid, section, 8192)
		if e != nil {
			return nil, e
		}
		msg, e := mail.ReadMessage(bytes.NewReader(data))
		if e != nil {
			return nil, e
		}
		body, e := io.ReadAll(msg.Body)
		if e != nil {
			return nil, e
		}
		var r mailboxReservation
		if e = json.Unmarshal(body, &r); e != nil || !pipelineContacts[r.Retailer] {
			return nil, fmt.Errorf("invalid reservation")
		}
		date, ok := publicDate(r.Date)
		if !ok || date == "" {
			return nil, fmt.Errorf("invalid reservation date")
		}
		if r.Kind == "followup" {
			state["followup:"+r.Retailer] = date
			continue
		}
		if r.Kind != "" {
			return nil, fmt.Errorf("invalid reservation kind")
		}
		if date > state[r.Retailer] {
			state[r.Retailer] = date
		}
	}
	return state, nil
}

func publicSMTP(host, mailbox, password string) (*smtp.Client, error) {
	conn, e := tls.DialWithDialer(&net.Dialer{Timeout: 30 * time.Second}, "tcp", net.JoinHostPort(host, "465"), &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12})
	if e != nil {
		return nil, e
	}
	if e = conn.SetDeadline(time.Now().Add(2 * time.Minute)); e != nil {
		conn.Close()
		return nil, e
	}
	c, e := smtp.NewClient(conn, host)
	if e != nil {
		conn.Close()
		return nil, e
	}
	if e = c.Auth(smtp.PlainAuth("", mailbox, password, host)); e != nil {
		c.Close()
		return nil, e
	}
	return c, nil
}

func publicSendDue(c *client.Client, contacts []mailboxContact, state map[string]string, host, mailbox, password string) (int, error) {
	if os.Getenv("TARIFF_SEND_ENABLED") != "true" {
		return 0, nil
	}
	today := time.Now().In(nz).Format("2006-01-02")
	now, _ := time.Parse("2006-01-02", today)
	due := []mailboxContact{}
	for _, contact := range contacts {
		last := max(contact.InitialRequestDate, state[contact.Retailer])
		if last == "" {
			due = append(due, contact)
			continue
		}
		d, e := time.Parse("2006-01-02", last)
		if e != nil {
			return 0, e
		}
		if now.Sub(d) >= 90*24*time.Hour {
			due = append(due, contact)
		}
	}
	if len(due) == 0 {
		return 0, nil
	}
	smtpClient, e := publicSMTP(host, mailbox, password)
	if e != nil {
		return 0, e
	}
	defer smtpClient.Close()
	sent := 0
	for _, contact := range due {
		reservation, e := json.Marshal(mailboxReservation{Retailer: contact.Retailer, Date: today})
		if e != nil {
			return sent, e
		}
		marker := bytes.NewBuffer(append([]byte("Subject: PowerSlop reservation\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n"), reservation...))
		// An uncertain delivery is never automatically retried during the cooldown.
		if e = c.Append(tariffMailboxState, nil, time.Now(), marker); e != nil {
			return sent, e
		}
		if e = smtpClient.Mail(mailbox); e != nil {
			return sent, e
		}
		if e = smtpClient.Rcpt(contact.Email); e != nil {
			return sent, e
		}
		w, e := smtpClient.Data()
		if e != nil {
			return sent, e
		}
		message := fmt.Sprintf("From: %s\r\nTo: %s\r\nSubject: %s\r\nDate: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n%s\r\n", mailbox, contact.Email, tariffMailboxSubject, time.Now().Format(time.RFC1123Z), tariffMailboxBody)
		if _, e = io.WriteString(w, message); e != nil {
			return sent, e
		}
		if e = w.Close(); e != nil {
			return sent, e
		}
		sent++
	}
	return sent, nil
}

func publicCollectMailbox(c *client.Client, contacts []mailboxContact, mailbox, folder string) (int, map[int]publicFollowUpTarget, error) {
	followUps := map[int]publicFollowUpTarget{}
	if _, e := c.Select("INBOX", true); e != nil {
		return 0, nil, e
	}
	criteria := imap.NewSearchCriteria()
	criteria.Header.Add("To", mailbox)
	criteria.Header.Add("Subject", "EIEP14A")
	criteria.Smaller = 2*tariffFileLimit + 1
	uids, e := c.UidSearch(criteria)
	if e != nil {
		return 0, nil, e
	}
	allowed := map[string]int{}
	for i, contact := range contacts {
		d := addressDomain(contact.Email)
		if _, exists := allowed[d]; exists {
			return 0, nil, fmt.Errorf("ambiguous retailer domain")
		}
		allowed[d] = i
	}
	header := &imap.BodySectionName{Peek: true, BodyPartName: imap.BodyPartName{Specifier: imap.HeaderSpecifier, Fields: []string{"FROM", "TO", "SUBJECT", "AUTHENTICATION-RESULTS"}}}
	full := &imap.BodySectionName{Peek: true}
	count := 0
	for _, uid := range uids {
		data, size, e := publicIMAPFetch(c, uid, header, 1<<20)
		if e != nil {
			return count, nil, e
		}
		if size > 2*tariffFileLimit {
			continue
		}
		msg, e := mail.ReadMessage(bytes.NewReader(data))
		if e != nil {
			continue
		}
		domain := addressDomain(mailAddress(msg.Header.Get("From")))
		i, ok := allowed[domain]
		if !ok || !publicTrustedReply(msg, mailbox, domain) {
			continue
		}
		data, size, e = publicIMAPFetch(c, uid, full, 2*tariffFileLimit)
		if e != nil {
			return count, nil, e
		}
		if size > 2*tariffFileLimit {
			continue
		}
		msg, e = mail.ReadMessage(bytes.NewReader(data))
		if e != nil || !publicTrustedReply(msg, mailbox, domain) {
			continue
		}
		var archiveErr error
		archived := 0
		e = publicAttachmentPayloads(msg, func(data []byte) {
			if archiveErr != nil {
				return
			}
			name := fmt.Sprintf("%d-%s.eiep", i, publicID(string(data)))
			archiveErr = writePrivateAtomic(filepath.Join(folder, name), data)
			if archiveErr == nil {
				count++
				archived++
			}
		})
		if archiveErr != nil {
			return count, nil, archiveErr
		}
		if e != nil {
			continue
		}
		if archived == 0 {
			if again, e := mail.ReadMessage(bytes.NewReader(data)); e == nil {
				if target, ok := publicFollowUpFor(again); ok {
					followUps[i] = target
				}
			}
		}
	}
	return count, followUps, nil
}

type publicFollowUpTarget struct {
	Subject, MessageID string
}

func publicAutomated(h mail.Header) bool {
	if v := strings.ToLower(strings.TrimSpace(h.Get("Auto-Submitted"))); v != "" && v != "no" {
		return true
	}
	switch strings.ToLower(strings.TrimSpace(h.Get("Precedence"))) {
	case "bulk", "junk", "auto_reply", "list":
		return true
	}
	return h.Get("X-Autoreply") != "" || h.Get("X-Autorespond") != "" || h.Get("List-Id") != ""
}

// publicFollowUpFor reports whether a trusted reply without tariff data asks
// for an address or ICP. Only the retailer's own text is examined; quoted
// copies of our request are removed first.
func publicFollowUpFor(msg *mail.Message) (publicFollowUpTarget, bool) {
	if publicAutomated(msg.Header) {
		return publicFollowUpTarget{}, false
	}
	id := strings.TrimSpace(msg.Header.Get("Message-ID"))
	if !messageIDValue.MatchString(id) {
		return publicFollowUpTarget{}, false
	}
	var text strings.Builder
	if walkMail(msg.Header, msg.Body, func(part mailPart) {
		if !part.attachment && part.kind == "text/plain" && text.Len() < 1<<16 {
			text.Write(part.body)
			text.WriteByte('\n')
		}
	}, 0) != nil {
		return publicFollowUpTarget{}, false
	}
	own := text.String()
	if loc := quotedMarker.FindStringIndex(own); loc != nil {
		own = own[:loc[0]]
	}
	if !locationRequest.MatchString(own) {
		return publicFollowUpTarget{}, false
	}
	subject := strings.NewReplacer("\r", " ", "\n", " ").Replace(decodedHeader(msg.Header.Get("Subject")))
	return publicFollowUpTarget{Subject: subject, MessageID: id}, true
}

// publicSendFollowUps replies once per retailer, to the registry address only.
func publicSendFollowUps(c *client.Client, contacts []mailboxContact, targets map[int]publicFollowUpTarget, state map[string]string, host, mailbox, password string) (int, error) {
	if os.Getenv("TARIFF_SEND_ENABLED") != "true" || len(targets) == 0 {
		return 0, nil
	}
	today := time.Now().In(nz).Format("2006-01-02")
	var smtpClient *smtp.Client
	sent := 0
	for i, target := range targets {
		contact := contacts[i]
		if state["followup:"+contact.Retailer] != "" {
			continue
		}
		if smtpClient == nil {
			var e error
			if smtpClient, e = publicSMTP(host, mailbox, password); e != nil {
				return sent, e
			}
			defer smtpClient.Close()
		}
		reservation, e := json.Marshal(mailboxReservation{contact.Retailer, today, "followup"})
		if e != nil {
			return sent, e
		}
		marker := bytes.NewBuffer(append([]byte("Subject: PowerSlop reservation\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n"), reservation...))
		// Reserve before sending: an uncertain delivery is never retried.
		if e = c.Append(tariffMailboxState, nil, time.Now(), marker); e != nil {
			return sent, e
		}
		state["followup:"+contact.Retailer] = today
		subject := target.Subject
		if !regexp.MustCompile(`(?i)^re:`).MatchString(subject) {
			subject = "Re: " + subject
		}
		if e = smtpClient.Mail(mailbox); e != nil {
			return sent, e
		}
		if e = smtpClient.Rcpt(contact.Email); e != nil {
			return sent, e
		}
		w, e := smtpClient.Data()
		if e != nil {
			return sent, e
		}
		message := fmt.Sprintf("From: %s\r\nTo: %s\r\nSubject: %s\r\nIn-Reply-To: %s\r\nReferences: %s\r\nDate: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n%s\r\n", mailbox, contact.Email, mime.QEncoding.Encode("utf-8", subject), target.MessageID, target.MessageID, time.Now().Format(time.RFC1123Z), tariffFollowUpBody)
		if _, e = io.WriteString(w, message); e != nil {
			return sent, e
		}
		if e = w.Close(); e != nil {
			return sent, e
		}
		sent++
	}
	return sent, nil
}

func runPublicTariffMailbox(output string) error {
	mailbox, password, host := os.Getenv("TARIFF_MAIL_ADDRESS"), os.Getenv("TARIFF_MAIL_PASSWORD"), os.Getenv("TARIFF_MAIL_HOST")
	for _, k := range []string{"TARIFF_MAIL_ADDRESS", "TARIFF_MAIL_PASSWORD", "TARIFF_MAIL_HOST"} {
		os.Unsetenv(k)
	}
	if !validMailbox(mailbox) || password == "" || !regexp.MustCompile(`^[A-Za-z0-9.-]+$`).MatchString(host) {
		return errors.New("invalid mailbox configuration")
	}
	var contacts []mailboxContact
	if e := json.Unmarshal(contactRegistry, &contacts); e != nil {
		return e
	}
	for _, contact := range contacts {
		if !validMailbox(contact.Email) {
			return fmt.Errorf("invalid contact")
		}
	}
	folder, e := os.MkdirTemp("", "powerslop-mail-")
	if e != nil {
		return e
	}
	defer os.RemoveAll(folder)
	contactsPath := filepath.Join(folder, "contacts.json")
	if e = os.WriteFile(contactsPath, contactRegistry, 0600); e != nil {
		return e
	}
	c, e := client.DialWithDialerTLS(&net.Dialer{Timeout: 30 * time.Second}, net.JoinHostPort(host, "993"), &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12})
	if e != nil {
		return e
	}
	c.Timeout = 30 * time.Second
	c.ErrorLog = log.New(io.Discard, "", 0)
	defer c.Logout()
	if e = c.Login(mailbox, password); e != nil {
		return e
	}
	state, e := publicMailboxReservations(c)
	if e != nil {
		return e
	}
	sent, e := publicSendDue(c, contacts, state, host, mailbox, password)
	if e != nil {
		return e
	}
	count, followUps, e := publicCollectMailbox(c, contacts, mailbox, folder)
	if e != nil {
		return e
	}
	followed, e := publicSendFollowUps(c, contacts, followUps, state, host, mailbox, password)
	if e != nil {
		return e
	}
	if e = buildPublicCatalogue(folder, contactsPath, output); e != nil {
		return e
	}
	if e = verifyPipeline(output, false); e != nil {
		os.Remove(output)
		return e
	}
	published, e := os.ReadFile(output)
	if e != nil {
		return e
	}
	for _, private := range []string{mailbox, password} {
		if bytes.Contains(bytes.ToLower(published), []byte(strings.ToLower(private))) {
			os.Remove(output)
			return fmt.Errorf("private material in output")
		}
	}
	fmt.Printf("Requests submitted: %d; follow-ups sent: %d; candidate attachments: %d\n", sent, followed, count)
	return nil
}
