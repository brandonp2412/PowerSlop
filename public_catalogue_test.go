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
	raw := strings.Replace(strings.Replace(string(fixtureTariff()), "NETWORK,VECT,,RSU,", "NETWORK,VECT,,ARHSU,VECA1", 1), "Standard,2026-01-01", "private@example.test,2026-01-01", 1)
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

func TestPublicCatalogueRejectsUnknownCodes(t *testing.T) {
	base := strings.Replace(string(fixtureTariff()), "NETWORK,VECT,,RSU,", "NETWORK,VECT,,ARHSU,VECA1", 1)
	cases := []struct {
		field, replacement string
		expected           int
	}{
		{"ARHSU", "UNAPPROVED TOKEN", 0},
		{"VECA1", "UNKNOWN", 0},
		{"NETWORK,VECT,,", "NETWORK,VECT,ABC1234VECT,", 0},
		{"ARHSU", "WRHSU", 0},
		{"UN-24", "XX-99", 0},
		{"PLAN_A", "PRIVATE-FIXTURE", 2},
	}
	for _, c := range cases {
		t.Run(c.field, func(t *testing.T) {
			root := t.TempDir()
			input := filepath.Join(root, "input")
			if err := os.Mkdir(input, 0700); err != nil {
				t.Fatal(err)
			}
			raw := strings.ReplaceAll(base, c.field, c.replacement)
			if err := os.WriteFile(filepath.Join(input, "0-"+publicID(raw)+".eiep"), []byte(raw), 0600); err != nil {
				t.Fatal(err)
			}
			config := filepath.Join(root, "contacts.json")
			if err := os.WriteFile(config, []byte(`[{"retailer":"Fixture"}]`), 0600); err != nil {
				t.Fatal(err)
			}
			output := filepath.Join(root, "public.sqlite")
			if err := buildPublicCatalogue(input, config, output); err != nil {
				t.Fatal(err)
			}
			db, err := sql.Open("sqlite", output)
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			var count int
			if err = db.QueryRow("select count(*) from tariff_rates").Scan(&count); err != nil || count != c.expected {
				t.Fatalf("expected %d safe rows, got %d (%v)", c.expected, count, err)
			}
			b, err := os.ReadFile(output)
			if err != nil {
				t.Fatal(err)
			}
			if strings.Contains(string(b), c.replacement) {
				t.Fatal("unexpected source text in public database")
			}
		})
	}
}
