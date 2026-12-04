package main

import (
	"crypto/sha256"
	"database/sql"
	_ "embed"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

type publicContact struct {
	Retailer string `json:"retailer"`
}

type publicSnapshot struct {
	revision catalogueRevision
	hash     string
}

var publicFile = regexp.MustCompile(`^([0-9]+)-([a-f0-9]{64})\.eiep$`)

//go:embed automation/public-codes.json
var publicCodeJSON []byte

var publicCodes = func() map[string][]string {
	var codes map[string][]string
	if err := json.Unmarshal(publicCodeJSON, &codes); err != nil {
		panic("invalid public code registry")
	}
	return codes
}()

func publicAllowedTokens(s, field string) (string, bool) {
	fields := strings.Fields(s)
	if len(fields) > 100 {
		return "", false
	}
	seen := map[string]bool{}
	for _, v := range fields {
		if !publicEnum(v, publicCodes[field]...) || seen[v] {
			return "", false
		}
		seen[v] = true
	}
	// Canonical ordering prevents arbitrary ordering from carrying identifiers.
	sort.Strings(fields)
	return strings.Join(fields, " "), true
}

var publicDays = regexp.MustCompile(`^(MON|TUE|WED|THU|FRI|SAT|SUN|ANY)$`)

var publicMonths = regexp.MustCompile(`^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|ANY)$`)

func publicTokens(s string, pattern *regexp.Regexp) (string, bool) {
	fields := strings.Fields(s)
	if len(fields) > 100 {
		return "", false
	}
	for _, v := range fields {
		if !pattern.MatchString(v) {
			return "", false
		}
	}
	return strings.Join(fields, " "), true
}

func publicAffiliation(value, marker string, suffix bool) bool {
	for _, token := range strings.Fields(value) {
		if suffix && !strings.HasSuffix(token, marker) || !suffix && !strings.HasPrefix(token, marker) {
			return false
		}
	}
	return true
}

func publicDate(s string) (string, bool) {
	if s == "" {
		return "", true
	}
	v, e := time.Parse("2006-01-02", s)
	if e != nil || v.Year() < 2000 || v.Year() > 2100 {
		return "", false
	}
	return v.Format("2006-01-02"), true
}

func publicID(s string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(s))) }

func publicEnum(v string, choices ...string) bool {
	for _, x := range choices {
		if v == x {
			return true
		}
	}
	return false
}

// A new database, never a copy of the household database. No raw documents,
// free-text plan names, email addresses, account numbers, or ICPs are stored.
func buildPublicCatalogue(input, contactsPath, output string) error {
	b, e := os.ReadFile(contactsPath)
	if e != nil {
		return e
	}
	var contacts []publicContact
	if e = json.Unmarshal(b, &contacts); e != nil {
		return e
	}
	snapshots := make(map[int]publicSnapshot)
	conflicts := map[int]bool{}
	partial := map[int]time.Time{}
	entries, e := os.ReadDir(input)
	if e != nil {
		return e
	}
	for _, entry := range entries {
		match := publicFile.FindStringSubmatch(entry.Name())
		if match == nil || entry.IsDir() {
			continue
		}
		i, e := strconv.Atoi(match[1])
		if e != nil || i < 0 || i >= len(contacts) {
			continue
		}
		info, e := entry.Info()
		if e != nil || !info.Mode().IsRegular() || info.Size() > 32<<20 {
			continue
		}
		data, e := os.ReadFile(filepath.Join(input, entry.Name()))
		if e != nil || publicID(string(data)) != match[2] {
			continue
		}
		r, e := catalogueHeader(data)
		if e != nil {
			continue
		}
		r.Retailers, e = readTariffs(data)
		if e != nil || len(r.Retailers) == 0 {
			continue
		}
		if r.Status == "X" {
			if r.Run.After(partial[i]) {
				partial[i] = r.Run
			}
			continue
		}
		old, ok := snapshots[i]
		if ok && r.Run.Equal(old.revision.Run) && match[2] != old.hash {
			conflicts[i] = true
		}
		if !ok || r.Run.After(old.revision.Run) {
			snapshots[i] = publicSnapshot{r, match[2]}
			conflicts[i] = false
		}
	}
	if _, err := os.Stat(output); !os.IsNotExist(err) {
		return fmt.Errorf("output must not exist")
	}
	db, e := sql.Open("sqlite", output)
	if e != nil {
		return e
	}
	defer db.Close()
	tx, e := db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	_, e = tx.Exec(`CREATE TABLE providers(retailer TEXT PRIMARY KEY,status TEXT NOT NULL,source_date TEXT NOT NULL,rate_rows INTEGER NOT NULL);
 CREATE TABLE tariff_rates(retailer TEXT NOT NULL,plan_key TEXT NOT NULL,tariff_key TEXT NOT NULL,network TEXT NOT NULL,valid_from TEXT NOT NULL,valid_until TEXT NOT NULL,close_date TEXT NOT NULL,low_fixed_charge TEXT NOT NULL,kind TEXT NOT NULL,unit TEXT NOT NULL,flow TEXT NOT NULL,rate REAL NOT NULL,nsp TEXT NOT NULL,price_category TEXT NOT NULL,loss_category TEXT NOT NULL,register TEXT NOT NULL,schedule_key TEXT NOT NULL,conditions_present INTEGER NOT NULL,source_date TEXT NOT NULL);
 CREATE TABLE schedules(schedule_key TEXT PRIMARY KEY,dst TEXT NOT NULL,start_minute INTEGER NOT NULL,end_minute INTEGER NOT NULL,days TEXT NOT NULL,months TEXT NOT NULL);
 CREATE INDEX rates_retailer ON tariff_rates(retailer,plan_key);
 CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
 INSERT INTO metadata VALUES('network','VECT,UNET'),('scope','generally available residential tariff components; not a household quote'),('gst_basis','as supplied; not assumed inclusive'),('schema_version','1'),('plan_keys','snapshot-local ordinal keys; source identifiers and free text omitted');`)
	if e != nil {
		return e
	}
	for i, c := range contacts {
		status, sourceDate, count := "awaiting-valid-data", "", 0
		if snap, ok := snapshots[i]; ok {
			sourceDate = snap.revision.Run.UTC().Format("2006-01-02")
			if _, ok := publicDate(sourceDate); !ok {
				sourceDate = ""
				conflicts[i] = true
			}
			if conflicts[i] || !partial[i].Before(snap.revision.Run) && !partial[i].IsZero() {
				status = "revision-needs-review"
			} else {
				status = "validated-components"
				for ri, rt := range snap.revision.Retailers {
					for pi, plan := range rt.Plans {
						if !publicEnum(strings.ToLower(strings.TrimSpace(plan.Customer)), "residential", "general domestic", "domestic") {
							continue
						}
						start, a := publicDate(plan.Start)
						end, b := publicDate(plan.End)
						closeDate, d := publicDate(plan.Close)
						if !a || !b || !d || !publicEnum(plan.Low, "", "0", "1", "Y", "N", "Yes", "No", "TRUE", "FALSE") {
							continue
						}
						for ti, tariff := range plan.Rates {
							typ, ok := rt.Types[tariff.Type]
							if !ok || !publicEnum(typ.Kind, "F", "V") || !publicEnum(typ.Unit, "Day", "kWh", "kW", "kVA", "kVAr", "QTYDAYS", "CENTSDAYS", "WDAYS", "kVAkm") || !publicEnum(typ.Flow, "I", "X", "B", "") {
								continue
							}
							rate, err := strconv.ParseFloat(tariff.Rate, 64)
							if err != nil || math.IsNaN(rate) || math.IsInf(rate, 0) || math.Abs(rate) > 1000 || math.Abs(rate*100000000-math.Round(rate*100000000)) > 0.001 {
								continue
							}
							register, ok := publicAllowedTokens(typ.Register, "register")
							if !ok {
								continue
							}
							region := rt.Regions[tariff.Region]
							if region == nil {
								continue
							}
							var schedules []string
							valid := true
							for _, id := range strings.Fields(typ.Schedules) {
								s, ok := rt.Schedules[id]
								if !ok {
									valid = false
									break
								}
								sm, e1 := clock(s.Start, 0)
								em, e2 := clock(s.End, 1440)
								days, a := publicTokens(s.Days, publicDays)
								months, b := publicTokens(s.Months, publicMonths)
								if e1 != nil || e2 != nil || !a || !b || !publicEnum(s.DST, "", "0", "1", "2") {
									valid = false
									break
								}
								key := publicID(fmt.Sprintf("%s|%d|%d|%s|%s", s.DST, sm, em, days, months))
								if _, e = tx.Exec("INSERT OR IGNORE INTO schedules VALUES(?,?,?,?,?,?)", key, s.DST, sm, em, days, months); e != nil {
									return e
								}
								schedules = append(schedules, key)
							}
							if !valid {
								continue
							}
							for _, n := range region.Networks {
								if len(n) != 4 || !publicEnum(n[0], "VECT", "UNET") {
									continue
								}
								nsp, a := publicAllowedTokens(n[1], "nsp")
								cat, b := publicAllowedTokens(n[2], "price_category")
								loss, d := publicAllowedTokens(n[3], "loss_category")
								if !a || !b || !d {
									continue
								}
								prefix, lossPrefix := "A", "VECA"
								if n[0] == "UNET" {
									prefix, lossPrefix = "W", "VECW"
								}
								if !publicAffiliation(nsp, n[0], true) || !publicAffiliation(cat, prefix, false) || !publicAffiliation(loss, lossPrefix, false) {
									continue
								}

								conditions := strings.TrimSpace(plan.Attr+plan.CustomerAttr+tariff.Attr+typ.Attr) != ""
								_, e = tx.Exec("INSERT INTO tariff_rates VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", c.Retailer, fmt.Sprintf("p%d-%d", ri, pi), fmt.Sprintf("t%d-%d-%d", ri, pi, ti), n[0], start, end, closeDate, plan.Low, typ.Kind, typ.Unit, typ.Flow, rate, nsp, cat, loss, register, strings.Join(schedules, " "), conditions, sourceDate)
								if e != nil {
									return e
								}
								count++
							}
						}
					}
				}
				if count == 0 {
					status = "no-publishable-vector-components"
				}
			}
		}
		if _, e = tx.Exec("INSERT INTO providers VALUES(?,?,?,?)", c.Retailer, status, sourceDate, count); e != nil {
			return e
		}
	}
	return tx.Commit()
}
