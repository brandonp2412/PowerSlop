package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSwitchingEvidenceMissingNotZero(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "data"), 0700); err != nil {
		t.Fatal(err)
	}
	body := `{"Start":"2025-11-01","End":"2026-10-31","Region":"Auckland","VerifiedOn":"2026-12-01","Source":"https://www.emi.ea.govt.nz/Retail/Reports/1D1AHX?DateFrom=20251101&DateTo=20261031&RegionType=REG_COUNCIL&RegionCode=2&RetailEntity=Trader&MarketSegment=Res&SwitchTypecode=ALL&Show=Count_Net","Traders":[{"Code":"GIVE","Retailer":"Paua to the People","Gains":7,"Losses":11},{"Code":"TTTL","Retailer":"Tensor NZ","Gains":0,"Losses":1}]}`
	if err := os.WriteFile(filepath.Join(root, "data", "switching-audit.json"), []byte(body), 0600); err != nil {
		t.Fatal(err)
	}
	d, _ := day("2026-12-01")
	rows, _, err := loadSwitchingAudit(root, "2026-10-31", d)
	if err != nil || rows["paua to the people"].Gains != 7 {
		t.Fatal(rows, err)
	}
	if _, ok := rows["orange services"]; ok {
		t.Fatal("absent trader fabricated")
	}
	if rows, _, err := loadSwitchingAudit(root, "2026-11-30", d); err != nil || rows != nil {
		t.Fatal(rows, err)
	}
}
