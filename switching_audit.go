package main

import (
	"fmt"
	"net/url"
	"strings"
	"time"
)

type switchingTrader struct {
	Code, Retailer string
	Gains, Losses  int
}

type switchingAudit struct {
	Start, End, Source, Region, VerifiedOn string
	Traders                                []switchingTrader
}

func loadSwitchingAudit(root, period string, asOf time.Time) (map[string]switchingTrader, string, error) {
	var a switchingAudit
	ok, err := readOptionalJSON(root, "switching-audit.json", &a)
	if err != nil || !ok {
		return nil, "", err
	}
	checked, err := day(a.VerifiedOn)
	if err != nil || checked.After(asOf) || asOf.Sub(checked) > 31*24*time.Hour || a.End != period || a.Region != "Auckland" {
		return nil, "", nil
	}
	end, err := day(a.End)
	if err != nil {
		return nil, "", fmt.Errorf("invalid switching end")
	}
	next := end.AddDate(0, 0, 1)
	if next.Day() != 1 || a.Start != next.AddDate(-1, 0, 0).Format("2006-01-02") {
		return nil, "", fmt.Errorf("invalid switching period")
	}
	u, err := url.Parse(a.Source)
	if err != nil || u.Scheme != "https" || u.Host != "www.emi.ea.govt.nz" || u.Path != "/Retail/Reports/1D1AHX" || strings.ContainsAny(a.Source, "|\r\n<>") {
		return nil, "", fmt.Errorf("invalid switching source")
	}
	q := u.Query()
	for k, v := range map[string]string{"DateFrom": strings.ReplaceAll(a.Start, "-", ""), "DateTo": strings.ReplaceAll(a.End, "-", ""), "RegionType": "REG_COUNCIL", "RegionCode": "2", "RetailEntity": "Trader", "MarketSegment": "Res", "SwitchTypecode": "ALL", "Show": "Count_Net"} {
		if q.Get(k) != v {
			return nil, "", fmt.Errorf("invalid switching filter")
		}
	}
	rows := map[string]switchingTrader{}
	codes := map[string]bool{}
	if len(a.Traders) < 2 {
		return nil, "", fmt.Errorf("missing switching rows")
	}
	for _, r := range a.Traders {
		k := canonicalRetailer(r.Retailer)
		if k == "" || r.Code == "" || codes[r.Code] || rows[k].Code != "" || r.Gains < 0 || r.Losses < 0 || strings.ContainsAny(r.Retailer+r.Code, "|\r\n<>") {
			return nil, "", fmt.Errorf("invalid switching record")
		}
		codes[r.Code] = true
		rows[k] = r
	}
	return rows, a.Source, nil
}
