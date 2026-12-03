package main

import (
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPublicCatalogueRedaction(t *testing.T) {
	root := t.TempDir()
	input := filepath.Join(root, "input")
	if e := os.Mkdir(input, 0700); e != nil {
		t.Fatal(e)
	}
	// Free text and source identifiers must not make it into the published database.
	raw := strings.Replace(string(fixtureTariff()), "Standard,2026-01-01", "private@example.test,2026-01-01", 1)
	raw = strings.ReplaceAll(raw, "PLAN_A", "0000000000ZZ998")
	if e := os.WriteFile(filepath.Join(input, "0-"+publicID(raw)+".eiep"), []byte(raw), 0600); e != nil {
		t.Fatal(e)
	}
	config := filepath.Join(root, "contacts.json")
	if e := os.WriteFile(config, []byte(`[{"retailer":"Fixture"}]`), 0600); e != nil {
		t.Fatal(e)
	}
	output := filepath.Join(root, "public.sqlite")
	if e := buildPublicCatalogue(input, config, output); e != nil {
		t.Fatal(e)
	}
	db, e := sql.Open("sqlite", output)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	var n int
	if e = db.QueryRow("select count(*) from tariff_rates").Scan(&n); e != nil || n != 2 {
		t.Fatalf("expected two rates, got %d: %v", n, e)
	}
	b, e := os.ReadFile(output)
	if e != nil {
		t.Fatal(e)
	}
	if strings.Contains(string(b), "private@example.test") || strings.Contains(string(b), "0000000000ZZ998") {
		t.Fatal("private text leaked")
	}
}
