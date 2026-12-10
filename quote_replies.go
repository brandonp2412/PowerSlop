package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/mail"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// Retailers that answer a quote request by email, keyed by sender domain.
var quoteReplyRetailers = map[string]string{
	"cnergy.co.nz": "Stack Energy",
}

type quoteReply struct {
	Retailer  string  `json:"retailer"`
	Sender    string  `json:"sender"`
	Subject   string  `json:"subject"`
	Received  string  `json:"received"`
	MessageID string  `json:"message_id"`
	Daily     float64 `json:"daily,omitempty"`
	Volume    float64 `json:"volume,omitempty"`
	GST       string  `json:"gst"`
	Text      string  `json:"text"`
}

var (
	quoteDailyRate  = regexp.MustCompile(`(?i)\$\s*(\d+(?:\.\d+)?)\s*(?:/|per)\s*day`)
	quoteCentsRate  = regexp.MustCompile(`(?i)(\d+(?:\.\d+)?)\s*(?:c|cents?)\s*(?:/|per)\s*kwh`)
	quoteDollarRate = regexp.MustCompile(`(?i)\$\s*(0?\.\d+)\s*(?:/|per)\s*kwh`)
	htmlTag         = regexp.MustCompile(`(?s)<[^>]*>`)
)

// parseQuoteRates reads the daily and usage charges out of an emailed offer. It
// reports nothing when either is missing, so a review stays with a person.
func parseQuoteRates(text string) (daily, volume float64, gst string) {
	if m := quoteDailyRate.FindStringSubmatch(text); m != nil {
		daily, _ = strconv.ParseFloat(m[1], 64)
	}
	if m := quoteDollarRate.FindStringSubmatch(text); m != nil {
		volume, _ = strconv.ParseFloat(m[1], 64)
	} else if m := quoteCentsRate.FindStringSubmatch(text); m != nil {
		cents, _ := strconv.ParseFloat(m[1], 64)
		volume = cents / 100
	}
	lower := strings.ToLower(text)
	switch {
	case strings.Contains(lower, "excl") && strings.Contains(lower, "gst") &&
		!strings.Contains(lower, "incl"):
		gst = "excludes GST"
	case strings.Contains(lower, "incl") && strings.Contains(lower, "gst"):
		gst = "includes GST"
	default:
		gst = "GST not stated"
	}
	if daily <= 0 || volume <= 0 {
		return 0, 0, gst
	}
	return daily, volume, gst
}

func archiveQuoteReplies(root string) error {
	dir := filepath.Join(root, "data", "quote-replies")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	var domains []string
	for domain := range quoteReplyRetailers {
		domains = append(domains, "from:"+domain)
	}
	sort.Strings(domains)
	files, err := notmuchFiles(defaultNotmuchConfig(), "date:2026-12-01.. and ("+strings.Join(domains, " or ")+")")
	if err != nil {
		return err
	}
	for _, path := range files {
		if path == "" {
			continue
		}
		data, err := readMail(path, 2*tariffFileLimit)
		if err != nil {
			return err
		}
		message, err := mail.ReadMessage(bytes.NewReader(data))
		if err != nil {
			continue
		}
		sender := mailAddress(message.Header.Get("From"))
		_, domain, _ := strings.Cut(sender, "@")
		retailer := ""
		for known, name := range quoteReplyRetailers {
			if domain == known || strings.HasSuffix(domain, "."+known) {
				retailer = name
			}
		}
		if retailer == "" {
			continue
		}
		var text strings.Builder
		err = walkMail(message.Header, message.Body, func(part mailPart) {
			if part.attachment {
				return
			}
			switch part.kind {
			case "text/plain":
				text.Write(part.body)
			case "text/html":
				text.WriteString(htmlTag.ReplaceAllString(string(part.body), " "))
			}
			text.WriteByte('\n')
		}, 0)
		if err != nil {
			return err
		}
		body := strings.Join(strings.Fields(text.String()), " ")
		if len(body) > 20000 {
			body = body[:20000]
		}
		reply := quoteReply{
			Retailer: retailer, Sender: sender,
			Subject:   decodedHeader(message.Header.Get("Subject")),
			Received:  message.Header.Get("Date"),
			MessageID: message.Header.Get("Message-ID"),
			Text:      body,
		}
		reply.Daily, reply.Volume, reply.GST = parseQuoteRates(body)
		out, err := json.MarshalIndent(reply, "", "  ")
		if err != nil {
			return err
		}
		name := fmt.Sprintf("%x.json", sha256.Sum256([]byte(reply.MessageID+reply.Subject+reply.Received)))
		if err := writePrivateAtomic(filepath.Join(dir, name), out); err != nil {
			return err
		}
	}
	return nil
}

func loadQuoteReplies(root string) ([]quoteReply, error) {
	paths, err := filepath.Glob(filepath.Join(root, "data", "quote-replies", "*.json"))
	if err != nil {
		return nil, err
	}
	var replies []quoteReply
	for _, path := range paths {
		var r quoteReply
		b, err := os.ReadFile(path)
		if err != nil || json.Unmarshal(b, &r) != nil {
			continue
		}
		replies = append(replies, r)
	}
	sort.Slice(replies, func(i, j int) bool { return replies[i].Received < replies[j].Received })
	return replies, nil
}

func writeQuoteReplies(w io.Writer, root string) error {
	replies, err := loadQuoteReplies(root)
	if err != nil || len(replies) == 0 {
		return err
	}
	fmt.Fprintln(w, "\n## Quotes emailed for this ICP\n\nRetailers that quote by request were asked for this connection's price. Rates are read from the email text and need a person's check before they are used.\n\n| Retailer | Received | Subject | Daily | Usage | GST |\n|---|---|---|---:|---:|---|")
	for _, r := range replies {
		daily, volume := "needs review", "needs review"
		if r.Daily > 0 && r.Volume > 0 {
			daily, volume = fmt.Sprintf("$%.4f/day", r.Daily), fmt.Sprintf("%.2f¢/kWh", r.Volume*100)
		}
		fmt.Fprintf(w, "| %s | %s | %s | %s | %s | %s |\n", publicOfferText(r.Retailer), publicOfferText(r.Received), publicOfferText(r.Subject), daily, volume, r.GST)
	}
	return nil
}
