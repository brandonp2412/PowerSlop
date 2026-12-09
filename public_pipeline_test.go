package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/mail"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPublicPipelineMergeHistory(t *testing.T) {
	root := t.TempDir()
	email, scrape := filepath.Join(root, "email.sqlite"), filepath.Join(root, "scrape.json")
	if e := publicPipelineCLI([]string{"empty-email", email}); e != nil {
		t.Fatal(e)
	}
	previous := filepath.Join(root, "missing.sqlite")
	expected := []float64{2.5, 2.5, 2.6, 2.6, 2.5}
	revisions := []int{1, 1, 2, 2, 3}
	for i, amount := range expected {
		rows := []publicScrape{}
		for id := range pipelineSources {
			r := publicScrape{ID: id, Status: "not-attempted", Facts: []publicFact{}}
			if id == "telnet" {
				if i == 3 {
					r.Status = "source-unavailable-or-changed"
				} else {
					r.Status = "verified-components"
					r.Facts = []publicFact{{Plan: "standard anytime", Component: "Daily charge", Unit: "day", Amount: &amount, GST: "exclusive"}}
				}
			}
			rows = append(rows, r)
		}
		b, e := json.Marshal(rows)
		if e != nil {
			t.Fatal(e)
		}
		if e = os.WriteFile(scrape, b, 0600); e != nil {
			t.Fatal(e)
		}
		out := filepath.Join(root, string(rune('a'+i))+".sqlite")
		if e = pipelineMerge(email, scrape, previous, out, ""); e != nil {
			t.Fatal(e)
		}
		db, e := pipelineReadDB(out)
		if e != nil {
			t.Fatal(e)
		}
		var count int
		var actual float64
		e = db.QueryRow("select count(*) from revisions").Scan(&count)
		if e != nil || count != revisions[i] {
			t.Fatalf("revision count: %d, %v", count, e)
		}
		e = db.QueryRow("select amount from website_rates").Scan(&actual)
		db.Close()
		if e != nil || actual != amount {
			t.Fatalf("retained amount: %v, %v", actual, e)
		}
		previous = out
	}
	export := filepath.Join(root, "catalogue.json")
	if e := pipelineExport(previous, export); e != nil {
		t.Fatal(e)
	}
	b, e := os.ReadFile(export)
	if e != nil || !json.Valid(b) {
		t.Fatal("invalid catalogue export", e)
	}
	db, e := sql.Open("sqlite", previous)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = db.Exec("update website_rates set plan='private@example.test'"); e != nil {
		t.Fatal(e)
	}
	db.Close()
	if e = verifyPipeline(previous, false); e == nil {
		t.Fatal("private label accepted")
	}
}

func TestPublicPipelineQuarantine(t *testing.T) {
	path := filepath.Join(t.TempDir(), "scrape.json")
	amount := 2.5
	for _, bad := range []publicFact{{Plan: "private@example.test", Component: "Daily charge", Unit: "day", Amount: &amount, GST: "exclusive"}, {Plan: "standard anytime", Component: "Daily charge", Unit: "day", Amount: &amount, GST: "exclusive"}} {
		rows := []publicScrape{}
		for id := range pipelineSources {
			r := publicScrape{ID: id, Status: "not-attempted", Facts: []publicFact{}}
			if id == "telnet" {
				r.Status = "verified-components"
				r.Facts = []publicFact{{Plan: "standard anytime", Component: "Daily charge", Unit: "day", Amount: &amount, GST: "exclusive"}, bad}
			}
			rows = append(rows, r)
		}
		b, _ := json.Marshal(rows)
		if e := os.WriteFile(path, b, 0600); e != nil {
			t.Fatal(e)
		}
		clean, e := normalizedPublicScrape(path)
		if e != nil {
			t.Fatal(e)
		}
		for _, r := range clean {
			if r.ID == "telnet" && (len(r.Facts) != 0 || r.Status != "source-unavailable-or-changed") {
				t.Fatal("non-atomic source quarantine")
			}
		}
	}
}

func TestPublicMailboxAuthentication(t *testing.T) {
	base := "From: rates@retailer.example\r\nTo: tariffs@example.test\r\nSubject: Re: EIEP14A request\r\nAuthentication-Results: example.test; dmarc=pass header.from=retailer.example\r\n\r\nUntrusted body"
	check := func(raw string) bool {
		msg, e := mail.ReadMessage(strings.NewReader(raw))
		return e == nil && publicTrustedReply(msg, "tariffs@example.test", "retailer.example")
	}
	if !check(base) {
		t.Fatal("trusted reply rejected")
	}
	for _, change := range [][2]string{{"rates@retailer.example", "rates@attacker.example"}, {"tariffs@example.test", "other@example.test"}, {"EIEP14A", "EIEP13A"}, {"example.test; dmarc", "evil.example; dmarc"}, {"dmarc=pass", "dmarc=fail"}} {
		if check(strings.Replace(base, change[0], change[1], 1)) {
			t.Fatal("untrusted reply accepted", change)
		}
	}
	if !check(strings.Replace(base, "dmarc=pass header.from=", "dkim=pass header.d=", 1)) {
		t.Fatal("aligned DKIM rejected")
	}
}

func TestPublicMailboxAttachments(t *testing.T) {
	raw := "MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=boundary\r\n\r\n--boundary\r\nContent-Type: text/plain\r\n\r\nHDR,PRCSCHD,body\r\n--boundary\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename=tariffs.csv\r\n\r\nHDR,PRCSCHD,attachment\r\n--boundary\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename=invoice.pdf\r\n\r\nprivate\r\n--boundary--\r\n"
	msg, e := mail.ReadMessage(strings.NewReader(raw))
	if e != nil {
		t.Fatal(e)
	}
	var found []string
	if e = publicAttachmentPayloads(msg, func(b []byte) { found = append(found, string(b)) }); e != nil {
		t.Fatal(e)
	}
	if len(found) != 1 || found[0] != "HDR,PRCSCHD,attachment" {
		t.Fatalf("unexpected attachments: %v", found)
	}
}

func TestPublicPipelineRequiresAllFactFields(t *testing.T) {
	for _, raw := range []string{
		`{"plan":"standard anytime","component":"Daily charge","unit":"day","gst":"exclusive","start":null,"end":null,"days":""}`,
		`{"plan":"standard anytime","component":"Daily charge","unit":"day","amount":2,"gst":"exclusive","start":null,"end":null,"days":null}`,
	} {
		if _, err := decodePublicFact([]byte(raw)); err == nil {
			t.Fatal("malformed fact accepted")
		}
	}
}

func TestEmailCoverageGroupSeparatesConnectionTariffs(t *testing.T) {
	base := []any{"Mercury", "plan", "tariff", "UNET", "2026-01-01", "", "", "N", "F", "Day", "I", 1.0, "NSP", "W1", "VECW1", "", "", 0, "2026-12-04"}
	usage := append([]any(nil), base...)
	usage[2], usage[8], usage[9], usage[11] = "usage", "V", "kWh", 0.2
	if emailCoverageGroup("Mercury", base) != emailCoverageGroup("Mercury", usage) {
		t.Fatal("matching fixed and usage components must group together")
	}
	for _, i := range []int{1, 3, 4, 5, 6, 7, 12, 13, 14} {
		changed := append([]any(nil), usage...)
		changed[i] = "different"
		if emailCoverageGroup("Mercury", base) == emailCoverageGroup("Mercury", changed) {
			t.Fatalf("unrelated tariff category field %d incorrectly grouped", i)
		}
	}
}

func TestLegacyOctopusSourceURLMigration(t *testing.T) {
	root := t.TempDir()
	email := filepath.Join(root, "email.sqlite")
	scrape := filepath.Join(root, "scrape.json")
	previous := filepath.Join(root, "previous.sqlite")
	output := filepath.Join(root, "output.sqlite")
	if err := publicPipelineCLI([]string{"empty-email", email}); err != nil {
		t.Fatal(err)
	}
	if err := publicPipelineCLI([]string{"empty-scrape", scrape}); err != nil {
		t.Fatal(err)
	}
	if err := pipelineMerge(email, scrape, filepath.Join(root, "missing.sqlite"), previous, ""); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", previous)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("update website_sources set url=?,status='verified-components' where source_id='terms-7'", "https://octopusenergy.nz/plans"); err != nil {
		t.Fatal(err)
	}
	db.Close()
	if verifyPipeline(previous, false) == nil {
		t.Fatal("strict validation accepted old source URL")
	}
	if err = verifyPipeline(previous, true); err != nil {
		t.Fatal(err)
	}
	if err = pipelineMerge(email, scrape, previous, output, ""); err != nil {
		t.Fatal(err)
	}
	if err = verifyPipeline(output, false); err != nil {
		t.Fatal(err)
	}
	db, err = pipelineReadDB(output)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var url, status string
	if err = db.QueryRow("select url,status from website_sources where source_id='terms-7'").Scan(&url, &status); err != nil {
		t.Fatal(err)
	}
	if url != pipelineSources["terms-7"].URL || status != "source-unavailable-or-changed" {
		t.Fatal("legacy source not migrated conservatively")
	}
	if pipelineSourceURLValid(pipelineSources["terms-7"], "https://example.test", true) {
		t.Fatal("unknown URL accepted")
	}
}

func TestPipelineFailureMessages(t *testing.T) {
	got := pipelineFailure("merge", invalidHere())
	if !strings.HasPrefix(got, "Public pipeline failed in merge: validation check at public_pipeline_test.go:") {
		t.Fatalf("unexpected message %q", got)
	}
	fileErr := errors.New("open previous/public-tariffs.sqlite: no such file")
	if got = pipelineFailure("merge", fileErr); got != "Public pipeline failed in merge: "+fileErr.Error() {
		t.Fatalf("expected the real error, got %q", got)
	}
	t.Setenv("TARIFF_MAIL_ADDRESS", "tariffs@example.test")
	t.Setenv("TARIFF_MAIL_HOST", "imap.example.test")
	mailErr := errors.New("login tariffs@example.test failed at imap.example.test:993")
	got = pipelineFailure("mail", mailErr)
	if strings.Contains(got, "example.test") || !strings.Contains(got, "login [redacted] failed at [redacted]:993") {
		t.Fatalf("mailbox details leaked or message lost: %q", got)
	}
}
