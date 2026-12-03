package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"github.com/lightswitchnz/eiep-validate/eiep"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

func writeIncomingEvidence(w io.Writer, root string) error {
	paths, err := filepath.Glob(filepath.Join(root, "data", "incoming", "*.eiep"))
	if err != nil {
		return err
	}
	if len(paths) == 0 {
		return nil
	}
	fmt.Fprintln(w, "\n## Direct retailer EIEP attachments\n\nRetailer-supplied files are validated before any tariff enters the comparison. Invalid files are retained privately for review.\n\n| Sender domain | Source digest | Validation |\n|---|---|---|")
	for _, path := range paths {
		var meta struct{ Sender, SHA256 string }
		b, err := os.ReadFile(strings.TrimSuffix(path, ".eiep") + ".json")
		if err != nil || json.Unmarshal(b, &meta) != nil {
			continue
		}
		domain := "unknown"
		if i := strings.LastIndex(meta.Sender, "@"); i >= 0 {
			domain = meta.Sender[i+1:]
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		digest := fmt.Sprintf("%x", sha256.Sum256(data))
		if digest != meta.SHA256 || filepath.Base(path) != digest+".eiep" {
			fmt.Fprintf(w, "| %s | — | Attachment integrity mismatch; withheld |\n", publicOfferText(domain))
			continue
		}
		check := eiep.Check(data)
		status := "Format validation passed; match tariff components to the household"
		if len(check.Findings) > 0 {
			counts := map[string]int{}
			for _, f := range check.Findings {
				counts[f.Code]++
			}
			codes := []string{}
			for code, count := range counts {
				codes = append(codes, fmt.Sprintf("%s: %d", code, count))
			}
			sort.Strings(codes)
			status = fmt.Sprintf("Withheld: %d validator findings (%s)", len(check.Findings), strings.Join(codes, "; "))
		}
		fmt.Fprintf(w, "| %s | %s | %s |\n", publicOfferText(domain), digest[:12], publicOfferText(status))
	}
	return nil
}
