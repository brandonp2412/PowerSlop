package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestIncomingEvidenceRejectsInvalidCatalogue(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "data", "incoming")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	for _, d := range [][]byte{fixtureTariff(), bytes.ReplaceAll(fixtureTariff(), []byte("Anytime,V,kWh"), []byte("Anytime,F,kWh"))} {
		digest := fmt.Sprintf("%x", sha256.Sum256(d))
		meta, _ := json.Marshal(map[string]string{"sender": "tariffs@example.test", "sha256": digest})
		if err := os.WriteFile(filepath.Join(dir, digest+".eiep"), d, 0600); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, digest+".json"), meta, 0600); err != nil {
			t.Fatal(err)
		}
	}
	var out bytes.Buffer
	if err := writeIncomingEvidence(&out, root); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"Format validation passed", "Withheld:", "fixed_energy"} {
		if !strings.Contains(out.String(), want) {
			t.Fatalf("missing %q: %s", want, out.String())
		}
	}
}
