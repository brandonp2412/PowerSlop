package main

import (
	"bytes"
	"context"
	"errors"
	"net/mail"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestTariffRequestDelivery(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "data")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "tariff-request-mail.json"), []byte(`{"from":"tariffs@example.com","smtpAccount":"tariff-requests"}`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "tariff-request-queue.json"), []byte(`[{"retailer":"One","to":"one@example.com","status":"draft"},{"retailer":"Two","to":"two@example.com","status":"draft"},{"retailer":"Blocked","to":"blocked@example.com","status":"contact route requires review"}]`), 0600); err != nil {
		t.Fatal(err)
	}
	var checks, sends int
	fake := func(_ context.Context, _ string, account, to string, message []byte, check bool) error {
		if account != "tariff-requests" {
			t.Fatal("wrong account")
		}
		if check {
			checks++
			return nil
		}
		sends++
		m, err := mail.ReadMessage(bytes.NewReader(message))
		if err != nil {
			t.Fatal(err)
		}
		if m.Header.Get("From") != "tariffs@example.com" || m.Header.Get("To") != to {
			t.Fatal("wrong sender or recipient")
		}
		if to == "two@example.com" {
			return errors.New("simulated uncertain submission")
		}
		return nil
	}
	var out bytes.Buffer
	if err := sendTariffRequests(root, &out, []string{"--dry-run"}, fake); err != nil {
		t.Fatal(err)
	}
	if sends != 0 || checks != 0 || strings.Count(out.String(), "would-send") != 2 {
		t.Fatal(out.String())
	}
	out.Reset()
	if err := sendTariffRequests(root, &out, nil, fake); err == nil {
		t.Fatal("expected uncertainty")
	}
	if sends != 2 || checks != 1 || !strings.Contains(out.String(), "smtp-accepted") || !strings.Contains(out.String(), "uncertain") {
		t.Fatal(out.String())
	}
	out.Reset()
	if err := sendTariffRequests(root, &out, nil, fake); err != nil {
		t.Fatal(err)
	}
	if sends != 2 || checks != 1 || !strings.Contains(out.String(), "already-smtp-accepted") || !strings.Contains(out.String(), "already-uncertain") {
		t.Fatal(out.String())
	}
	if err := os.Remove(filepath.Join(dir, "tariff-request-mail.json")); err != nil {
		t.Fatal(err)
	}
	if err := sendTariffRequests(root, &out, nil, fake); err == nil {
		t.Fatal("missing config accepted")
	}
}
