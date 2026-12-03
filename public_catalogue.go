package main

import (
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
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

var publicCategory = regexp.MustCompile(`^[A-Z][A-Z0-9]{0,7}$`)

var publicNSP = regexp.MustCompile(`^[A-Z]{3}[0-9]{4}VECT$`)

var publicDays = regexp.MustCompile(`^(MON|TUE|WED|THU|FRI|SAT|SUN|ANY)$`)

var publicMonths = regexp.MustCompile(`^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|ANY)$`)

var publicRegister = regexp.MustCompile(`^[A-Z0-9]{1,5}-[A-Z0-9]{1,5}$`)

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

func publicDate(s string) (string, bool) {
	if s == "" {
		return "", true
	}
	v, e := time.Parse("2006-01-02", s)
	if e != nil {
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
 INSERT INTO metadata VALUES('network','VECT'),('scope','generally available residential tariff components; not a household quote'),('gst_basis','as supplied; not assumed inclusive'),('schema_version','1'),('plan_keys','hashed source product identifiers; free text deliberately omitted');`)
	if e != nil {
		return e
	}
	for i, c := range contacts {
		status, sourceDate, count := "awaiting-valid-data", "", 0
		if snap, ok := snapshots[i]; ok {
			sourceDate = snap.revision.Run.UTC().Format("2006-01-02")
			if conflicts[i] || !partial[i].Before(snap.revision.Run) && !partial[i].IsZero() {
				status = "revision-needs-review"
			} else {
				status = "validated-components"
				for _, rt := range snap.revision.Retailers {
					for _, plan := range rt.Plans {
						if !publicEnum(strings.ToLower(strings.TrimSpace(plan.Customer)), "residential", "general domestic", "domestic") {
							continue
						}
						start, a := publicDate(plan.Start)
						end, b := publicDate(plan.End)
						closeDate, d := publicDate(plan.Close)
						if !a || !b || !d || !publicEnum(plan.Low, "", "0", "1", "Y", "N", "Yes", "No", "TRUE", "FALSE") {
							continue
						}
						for _, tariff := range plan.Rates {
							typ, ok := rt.Types[tariff.Type]
							if !ok || !publicEnum(typ.Kind, "F", "V") || !publicEnum(typ.Unit, "Day", "kWh", "kW", "kVA", "kVAr", "QTYDAYS", "CENTSDAYS", "WDAYS", "kVAkm") || !publicEnum(typ.Flow, "I", "X", "B", "") {
								continue
							}
							rate, err := strconv.ParseFloat(tariff.Rate, 64)
							if err != nil || math.IsNaN(rate) || math.IsInf(rate, 0) || math.Abs(rate) > 10000 {
								continue
							}
							register, ok := publicTokens(typ.Register, publicRegister)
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
								if len(n) != 4 || n[0] != "VECT" {
									continue
								}
								nsp, a := publicTokens(n[1], publicNSP)
								cat, b := publicTokens(n[2], publicCategory)
								loss, d := publicTokens(n[3], publicCategory)
								if !a || !b || !d {
									continue
								}
								conditions := strings.TrimSpace(plan.Attr+plan.CustomerAttr+tariff.Attr+typ.Attr) != ""
								_, e = tx.Exec("INSERT INTO tariff_rates VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", c.Retailer, publicID(rt.Name+"|"+plan.ID), publicID(tariff.ID), "VECT", start, end, closeDate, plan.Low, typ.Kind, typ.Unit, typ.Flow, rate, nsp, cat, loss, register, strings.Join(schedules, " "), conditions, sourceDate)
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
