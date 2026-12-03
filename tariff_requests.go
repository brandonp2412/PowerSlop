package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

func tariffRequests(root string, args []string) error {
	f := flag.NewFlagSet("tariff-requests", flag.ContinueOnError)
	retailer := f.String("retailer", "", "retailer")
	to := f.String("to", "", "verified recipient for an additional retailer")
	if err := f.Parse(args); err != nil {
		return err
	}
	var household struct{ ICP string }
	if err := readJSONFile(filepath.Join(root, "data", "household.json"), &household); err != nil {
		return err
	}
	icp := household.ICP
	if override, ok := os.LookupEnv("POWERSLOP_ICP"); ok {
		icp = override
	}
	icp = strings.ToUpper(strings.TrimSpace(icp))
	if !regexp.MustCompile(`^[A-Z0-9]{15}$`).MatchString(icp) {
		return fmt.Errorf("configure a valid 15-character ICP")
	}
	var drafts []map[string]any
	if *to != "" {
		if *retailer == "" || !validMailbox(*to) {
			return fmt.Errorf("--to needs a retailer and verified email address")
		}
		drafts = []map[string]any{{"retailer": *retailer, "to": *to,
			"subject": "EIEP14A residential tariff information request",
			"body":    "Kia ora,\n\nPlease send the current generally available residential electricity tariffs for the ICP above in EIEP14A CSV or JSON format. Please include product codes, daily and unit rates, time bands, GST, fees, discounts and eligibility. I’m requesting tariff information only.\n\nThanks"}}
	} else if err := readJSONFile(filepath.Join(root, "data", "tariff-request-queue.json"), &drafts); err != nil {
		return err
	}
	match := regexp.MustCompile(`(?i)\b` + icp + `\b`)
	for _, draft := range drafts {
		name, _ := draft["retailer"].(string)
		if *retailer != "" && !strings.EqualFold(name, *retailer) {
			continue
		}
		body, ok := draft["body"].(string)
		if !ok {
			return fmt.Errorf("invalid tariff request body")
		}
		if !match.MatchString(body) {
			draft["body"] = fmt.Sprintf("Supply ICP: %s.\n\n%s", icp, body)
		}
		if err := json.NewEncoder(os.Stdout).Encode(draft); err != nil {
			return err
		}
	}
	return nil
}
