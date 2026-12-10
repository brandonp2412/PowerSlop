package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net/mail"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const attachmentLimit = 32 << 20

// EIEP14A files expand every plan by network and register; Meridian's are over
// 100 MiB unzipped.
const tariffFileLimit = 256 << 20

func notmuchFiles(config, query string) ([]string, error) {
	out, err := exec.Command("notmuch", "--config="+config, "search", "--format=text0", "--output=files", query).Output()
	if err != nil {
		return nil, fmt.Errorf("notmuch search failed: %w", err)
	}
	return strings.Split(strings.TrimRight(string(out), "\x00"), "\x00"), nil
}

func defaultNotmuchConfig() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".config", "notmuch-config")
}

type mailPart struct {
	kind, name string
	body       []byte
	attachment bool
}

func decodedHeader(s string) string {
	value, err := new(mime.WordDecoder).DecodeHeader(s)
	if err != nil {
		return s
	}
	return value
}

func walkMail(header mail.Header, body io.Reader, visit func(mailPart), depth int) error {
	if depth > 20 {
		return fmt.Errorf("email MIME nesting exceeds limit")
	}
	kind, params, _ := mime.ParseMediaType(header.Get("Content-Type"))
	if kind == "" {
		kind = "text/plain"
	}
	disposition, fields, _ := mime.ParseMediaType(header.Get("Content-Disposition"))
	if strings.HasPrefix(kind, "multipart/") && disposition != "attachment" {
		reader := multipart.NewReader(body, params["boundary"])
		for {
			part, err := reader.NextRawPart()
			if err == io.EOF {
				return nil
			}
			if err != nil {
				return err
			}
			err = walkMail(mail.Header(part.Header), part, visit, depth+1)
			part.Close()
			if err != nil {
				return err
			}
		}
	}
	switch strings.ToLower(header.Get("Content-Transfer-Encoding")) {
	case "base64":
		body = base64.NewDecoder(base64.StdEncoding, body)
	case "quoted-printable":
		body = quotedprintable.NewReader(body)
	}
	data, err := io.ReadAll(io.LimitReader(body, tariffFileLimit+1))
	if err != nil {
		return err
	}
	if len(data) <= tariffFileLimit {
		name := fields["filename"]
		if name == "" {
			name = params["name"]
		}
		visit(mailPart{kind, decodedHeader(name), data, disposition == "attachment" || name != ""})
	}
	return nil
}

func readMail(path string, max int64) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > max {
		return nil, nil
	}
	data, err := io.ReadAll(io.LimitReader(f, max+1))
	if int64(len(data)) > max {
		return nil, nil
	}
	return data, err
}

func mailAddress(raw string) string {
	a, err := mail.ParseAddress(raw)
	if err != nil {
		return ""
	}
	return strings.ToLower(a.Address)
}

const retailerDomains = "powershop.co.nz contactenergy.co.nz contact.co.nz mercury.co.nz genesisenergy.co.nz meridianenergy.co.nz electrickiwi.co.nz octopusenergy.nz ecotricity.co.nz novaenergy.co.nz pulseenergy.co.nz 2degrees.nz wiseprepay.co.nz forourgood.nz hanergy.nz simplyenergy.co.nz communitypower.co.nz gallagherandco.co.nz adonisenergy.net deepenergy.co.nz cnergy.co.nz powerhubgroup.com poweredge.nz aoteaenergy.com ecosmart.co.nz telnetnz.co.nz lodestoneenergy.co.nz lodestone.co.nz pauatothepeople.co.nz tensor.co.nz toastelectric.nz local.energy globug.co.nz smartorange.co.nz"

var eiepSubject = regexp.MustCompile(`\beiep(?:13a|14a)\b`)

var eiepJSON = regexp.MustCompile(`"FileType"\s*:\s*"PRCSCHD"`)

func approvedReply(domain, subject string) bool {
	subject = strings.Join(strings.Fields(strings.ToLower(subject)), " ")
	for _, retailer := range strings.Fields(retailerDomains) {
		if domain == retailer || strings.HasSuffix(domain, "."+retailer) {
			return eiepSubject.MatchString(subject) ||
				(retailer == "mercury.co.nz" && subject == "your requested electricity pricing information")
		}
	}
	return false
}

func expectedEIEP(data []byte) bool {
	head := bytes.TrimSpace(bytes.TrimPrefix(data[:min(400, len(data))], []byte{0xef, 0xbb, 0xbf}))
	return bytes.HasPrefix(head, []byte("HDR,ICPCONS,")) || bytes.HasPrefix(head, []byte("HDR,PRCSCHD,")) ||
		(bytes.HasPrefix(head, []byte("{")) && eiepJSON.Match(head))
}

func archivePayloads(part mailPart, visit func(string, []byte)) {
	if !strings.EqualFold(filepath.Ext(part.name), ".zip") {
		visit(part.name, part.body)
		return
	}
	reader, err := zip.NewReader(bytes.NewReader(part.body), int64(len(part.body)))
	if err != nil {
		return
	}
	for _, entry := range reader.File {
		if entry.FileInfo().IsDir() || entry.UncompressedSize64 > tariffFileLimit {
			continue
		}
		switch strings.ToLower(filepath.Ext(entry.Name)) {
		case ".csv", ".json", ".txt":
		default:
			continue
		}
		file, err := entry.Open()
		if err != nil {
			continue
		}
		data, err := io.ReadAll(io.LimitReader(file, tariffFileLimit+1))
		file.Close()
		if err == nil && len(data) <= tariffFileLimit {
			visit(entry.Name, data)
		}
	}
}

func writePrivateAtomic(path string, data []byte) error {
	dir := filepath.Dir(path)
	file, err := os.CreateTemp(dir, ".wattsnipe-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	defer file.Close()
	if _, err = file.Write(data); err != nil {
		return err
	}
	if err = file.Sync(); err != nil {
		return err
	}
	if err = file.Close(); err != nil {
		return err
	}
	if err = os.Rename(file.Name(), path); err != nil {
		return err
	}
	parent, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer parent.Close()
	return parent.Sync()
}

func archiveIncoming(root string) error {
	dir := filepath.Join(root, "data", "incoming")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	files, err := notmuchFiles(defaultNotmuchConfig(), `date:2026-12-01.. and (subject:EIEP13A or subject:EIEP14A or subject:"Your requested electricity pricing information")`)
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
		if !approvedReply(domain, decodedHeader(message.Header.Get("Subject"))) {
			continue
		}
		var archiveErr error
		err = walkMail(message.Header, message.Body, func(part mailPart) {
			if !part.attachment {
				return
			}
			archivePayloads(part, func(name string, payload []byte) {
				if archiveErr != nil || !expectedEIEP(payload) {
					return
				}
				hash := fmt.Sprintf("%x", sha256.Sum256(payload))
				path := filepath.Join(dir, hash+".eiep")
				metadata := filepath.Join(dir, hash+".json")
				if _, statErr := os.Stat(path); os.IsNotExist(statErr) {
					archiveErr = writePrivateAtomic(path, payload)
				}
				if _, statErr := os.Stat(metadata); archiveErr == nil && os.IsNotExist(statErr) {
					if name == "" {
						name = "attachment"
					}
					info, _ := json.Marshal(map[string]string{
						"sender": sender, "message_id": message.Header.Get("Message-ID"),
						"received": message.Header.Get("Date"), "filename": name, "sha256": hash,
					})
					archiveErr = writePrivateAtomic(metadata, info)
				}
				if archiveErr == nil {
					fmt.Println(path)
				}
			})
		}, 0)
		if err != nil {
			return err
		}
		if archiveErr != nil {
			return archiveErr
		}
	}
	return nil
}

// pdfText runs pdftotext. mode is "-layout", "-raw" or empty for its default.
func pdfText(data []byte, mode string) (string, error) {
	if !bytes.HasPrefix(data, []byte("%PDF-")) || len(data) > attachmentLimit {
		return "", fmt.Errorf("unexpected PDF input")
	}
	args := []string{"-enc", "UTF-8"}
	if mode != "" {
		args = append(args, mode)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "pdftotext", append(args, "-", "-")...)
	cmd.Stdin = bytes.NewReader(data)
	out, err := cmd.Output()
	if err != nil {
		return "", fmt.Errorf("PDF extraction failed: %w", err)
	}
	return string(out), nil
}

func runPDFText(args []string) error {
	if len(args) != 1 {
		return fmt.Errorf("provide PDF output mode: text, flat or pages, optionally prefixed raw-")
	}
	data, err := io.ReadAll(io.LimitReader(os.Stdin, attachmentLimit+1))
	if err != nil {
		return err
	}
	// Table rows stay on one line in raw order, whatever the Poppler version.
	kind, raw := strings.CutPrefix(args[0], "raw-")
	mode := ""
	if raw {
		mode = "-raw"
	}
	text, err := pdfText(data, mode)
	if err != nil {
		return err
	}
	pages := strings.Split(strings.TrimSuffix(text, "\f"), "\f")
	switch kind {
	case "pages":
		return json.NewEncoder(os.Stdout).Encode(pages)
	case "flat":
		_, err = fmt.Fprintln(os.Stdout, strings.Join(pages, " "))
	case "text":
		_, err = fmt.Fprintln(os.Stdout, strings.Join(pages, "\n"))
	default:
		return fmt.Errorf("invalid PDF output mode")
	}
	return err
}

var (
	billDates       = regexp.MustCompile(`Electricity charges\s+(\d{1,2} \w{3} \d{4}) to (\d{1,2} \w{3} \d{4})`)
	billLegacyDates = regexp.MustCompile(`Usage and Charges\s+\(for the period (\d{1,2} \w+ \d{4}) - (\d{1,2} \w+ \d{4})\)`)
	billICP         = regexp.MustCompile(`\bICP\s+([A-Z0-9]{15})\b`)
	billPlan        = regexp.MustCompile(`Quantity\s+Total\s+([^\n]+)`)
	billLegacyPlan  = regexp.MustCompile(`Usage and Charges[^\n]+\n[^\n]*Quantity Total\s+([^\n]+)`)
	billGross       = regexp.MustCompile(`Property charges for this period\s+([\d,.]+)\s+kWh\s+\$([\d,.]+)`)
	billTotals      = regexp.MustCompile(`(?s)Powerpacks\s+Powerpacks used.*?Totals\s+\$([\d,.]+)\s+\$([\d,.]+)`)
)

var billSpacing = regexp.MustCompile(`[ \t]+`)

func parseBill(data []byte, text string) (Bill, error) {
	text = billSpacing.ReplaceAllString(text, " ")
	dates, plan, layout := billDates.FindStringSubmatch(text), billPlan.FindStringSubmatch(text), "2 Jan 2006"
	if dates == nil {
		dates, layout = billLegacyDates.FindStringSubmatch(text), "2 January 2006"
		if legacy := billLegacyPlan.FindStringSubmatch(text); legacy != nil {
			plan = legacy
		}
	}
	icp, gross, totals := billICP.FindStringSubmatch(text), billGross.FindStringSubmatch(text), billTotals.FindStringSubmatch(text)
	if dates == nil || plan == nil || icp == nil || gross == nil || totals == nil {
		return Bill{}, fmt.Errorf("missing required bill fields")
	}
	start, err := time.Parse(layout, dates[1])
	if err != nil {
		return Bill{}, err
	}
	end, err := time.Parse(layout, dates[2])
	if err != nil {
		return Bill{}, err
	}
	var numbers [4]float64
	for i, raw := range []string{gross[1], gross[2], totals[1], totals[2]} {
		numbers[i], err = strconv.ParseFloat(strings.ReplaceAll(raw, ",", ""), 64)
		if err != nil {
			return Bill{}, err
		}
	}
	if math.Abs(numbers[1]-numbers[3]) > 0.01 {
		return Bill{}, fmt.Errorf("pack value does not reconcile with gross")
	}
	return Bill{
		Hash: fmt.Sprintf("%x", sha256.Sum256(data)), Start: start.Format(time.DateOnly), End: end.Format(time.DateOnly),
		ICP: icp[1], Plan: plan[1], KWh: numbers[0], Gross: numbers[1], Paid: numbers[2],
	}, nil
}

func billsFromMail() ([]Bill, error) {
	if _, err := exec.LookPath("pdftotext"); err != nil {
		return nil, fmt.Errorf("bill imports require pdftotext: %w", err)
	}
	paths, err := notmuchFiles(defaultNotmuchConfig(), `from:powershop and subject:"Account Review"`)
	if err != nil {
		return nil, err
	}
	var bills []Bill
	for _, path := range paths {
		if path == "" {
			continue
		}
		data, err := readMail(path, 2*tariffFileLimit)
		if err != nil {
			return nil, err
		}
		message, err := mail.ReadMessage(bytes.NewReader(data))
		if err != nil {
			continue
		}
		err = walkMail(message.Header, message.Body, func(part mailPart) {
			if part.kind != "application/pdf" {
				return
			}
			text, err := pdfText(part.body, "-layout")
			if err == nil {
				bill, parseErr := parseBill(part.body, text)
				if parseErr == nil {
					bills = append(bills, bill)
					return
				}
				err = parseErr
			}
			fmt.Fprintf(os.Stderr, "Skipped account review dated %s: %v\n", message.Header.Get("Date"), err)
		}, 0)
		if err != nil {
			return nil, err
		}
	}
	return bills, nil
}

func readJSONFile(path string, target any) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, target)
}
