package main

import (
	"bytes"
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
	json     bool
}

// One retailer can send a separate file for each of its trader codes.
type publicSnapshotKey struct {
	contact int
	sender  string
}

var publicUnits = []string{"Day", "kWh", "kW", "kVA", "kVAr", "QTYDAYS", "CENTSDAYS", "WDAYS", "kVAkm"}

func publicUnit(s string) (string, bool) {
	for _, unit := range publicUnits {
		if strings.EqualFold(s, unit) {
			return unit, true
		}
	}
	return "", false
}

// Drops tokens with no hours (Mercury sends "WE" and "D-0" among valid registers).
func publicRegisterTokens(s string) string {
	var keep []string
	for _, token := range strings.Fields(s) {
		if strings.Contains(token, "-") && !strings.HasSuffix(token, "-0") {
			keep = append(keep, token)
		}
	}
	return strings.Join(keep, " ")
}

var publicFile = regexp.MustCompile(`^([0-9]+)-([a-f0-9]{64})\.eiep$`)

//go:embed automation/public-codes.json
var publicCodeJSON []byte

var publicCodes = func() map[string][]string {
	var codes map[string][]string
	if err := json.Unmarshal(publicCodeJSON, &codes); err != nil {
		panic("invalid public code registry")
	}
	// A register is a content code and its hours of availability, e.g. UN-24.
	for _, content := range codes["register_content"] {
		for hours := 1; hours <= 24; hours++ {
			codes["register"] = append(codes["register"], fmt.Sprintf("%s-%d", content, hours))
		}
	}
	return codes
}()

func publicAllowedTokens(s, field string) (string, bool) {
	fields := strings.Fields(s)
	if len(fields) > 200 {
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

var publicPlanNamePattern = regexp.MustCompile(`^[\p{L}\p{N} .,:'’&()+/%$_–|-]{1,100}$`)

var publicPlanNamePrivate = regexp.MustCompile(`(?i)\d{6,}|https?|www\.`)

// publicPlanName accepts a retailer's plan title, and nothing that could carry
// an address, link, connection or account number.
func publicPlanName(s string) (string, bool) {
	s = strings.Join(strings.Fields(s), " ")
	return s, publicPlanNamePattern.MatchString(s) && !publicPlanNamePrivate.MatchString(s)
}

// publicDayTypes expands the EIEP14A weekday and weekend day types.
func publicDayTypes(s string) string {
	fields := strings.Fields(s)
	for i, f := range fields {
		switch f {
		case "WD":
			fields[i] = "MON TUE WED THU FRI"
		case "WE":
			fields[i] = "SAT SUN"
		}
	}
	return strings.Join(fields, " ")
}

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

func publicResidential(group string) bool {
	return publicEnum(strings.ToLower(strings.TrimSpace(group)), "residential", "residential customers", "general domestic", "domestic", "domestic - residential")
}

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
	snapshots := make(map[publicSnapshotKey]publicSnapshot)
	conflicts := map[publicSnapshotKey]bool{}
	partial := map[publicSnapshotKey]time.Time{}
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
		if e != nil || !info.Mode().IsRegular() || info.Size() > tariffFileLimit {
			continue
		}
		data, e := os.ReadFile(filepath.Join(input, entry.Name()))
		if e != nil || publicID(string(data)) != match[2] {
			continue
		}
		r, e := readTariffRevision(data)
		if e != nil || len(r.Retailers) == 0 {
			continue
		}
		key := publicSnapshotKey{i, r.Sender}
		if r.Status == "X" {
			if r.Run.After(partial[key]) {
				partial[key] = r.Run
			}
			continue
		}
		next := publicSnapshot{r, match[2], bytes.HasPrefix(bytes.TrimSpace(data), []byte("{"))}
		old, ok := snapshots[key]
		switch {
		case !ok || r.Run.After(old.revision.Run):
			snapshots[key], conflicts[key] = next, false
		case !r.Run.Equal(old.revision.Run) || next.hash == old.hash:
		case next.json == old.json:
			conflicts[key] = true
		case next.json:
			// The CSV and JSON copies of one run are not a conflict.
			snapshots[key] = next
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
 CREATE TABLE plans(retailer TEXT NOT NULL,plan_key TEXT NOT NULL,name TEXT NOT NULL,PRIMARY KEY(retailer,plan_key));
 CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
 INSERT INTO metadata VALUES('network','VECT,UNET'),('scope','generally available residential tariff components; not a household quote'),('gst_basis','as supplied; not assumed inclusive'),('schema_version','1'),('plan_keys','snapshot-local ordinal keys; plan names kept, source identifiers and other free text omitted');`)
	if e != nil {
		return e
	}
	for i, c := range contacts {
		status, sourceDate, count := "awaiting-valid-data", "", 0
		var keys []publicSnapshotKey
		for key := range snapshots {
			if key.contact == i {
				keys = append(keys, key)
			}
		}
		sort.Slice(keys, func(a, b int) bool { return keys[a].sender < keys[b].sender })
		review := false
		var retailers []*RawRetailer
		for _, key := range keys {
			snap := snapshots[key]
			date := snap.revision.Run.UTC().Format("2006-01-02")
			if _, ok := publicDate(date); !ok {
				review = true
				continue
			}
			sourceDate = max(sourceDate, date)
			review = review || conflicts[key] || !partial[key].IsZero() && !partial[key].Before(snap.revision.Run)
			retailers = append(retailers, snap.revision.Retailers...)
		}
		if len(keys) > 0 {
			if review {
				status = "revision-needs-review"
			} else {
				status = "validated-components"
				for ri, rt := range retailers {
					for pi, plan := range rt.Plans {
						if !publicResidential(plan.Customer) {
							continue
						}
						start, a := publicDate(plan.Start)
						end, b := publicDate(plan.End)
						closeDate, d := publicDate(plan.Close)
						if !a || !b || !d || !publicEnum(plan.Low, "", "0", "1", "Y", "N", "Yes", "No", "TRUE", "FALSE") {
							continue
						}
						windows := publicRateWindows(rt, plan)
						split := publicHasDiscountOption(rt, plan)
						for ti, tariff := range plan.Rates {
							from, until := windows[ti].within(start, end)
							from, a = publicDate(from)
							until, b = publicDate(until)
							if !a || !b || until != "" && from > until {
								continue
							}
							if publicBeyondHousehold(rt, tariff) {
								continue
							}
							typ, ok := rt.Types[tariff.Type]
							unit, known := publicUnit(typ.Unit)
							if !ok || !known || typ.Kind == "F" && unit == "kWh" || !publicEnum(typ.Kind, "F", "V") || !publicEnum(typ.Flow, "I", "X", "B", "") {
								continue
							}
							rate, err := strconv.ParseFloat(tariff.Rate, 64)
							if err != nil || math.IsNaN(rate) || math.IsInf(rate, 0) || math.Abs(rate) > 1000 || math.Abs(rate*100000000-math.Round(rate*100000000)) > 0.001 {
								continue
							}
							register, ok := publicAllowedTokens(publicRegisterTokens(typ.Register), "register")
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
								days, a := publicTokens(publicDayTypes(strings.ToUpper(s.Days)), publicDays)
								months, b := publicTokens(strings.ToUpper(s.Months), publicMonths)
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
								// A conditional discount is its own option, beside the standard rates.
								options := []int{pi}
								if split && typ.Kind == "F" {
									options = append(options, pi+len(rt.Plans))
								} else if split && publicDiscounted(rt, tariff) {
									options = []int{pi + len(rt.Plans)}
								}
								for _, option := range options {
									key := fmt.Sprintf("p%d-%d", ri, option)
									_, e = tx.Exec("INSERT INTO tariff_rates VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", c.Retailer, key, fmt.Sprintf("t%d-%d-%d", ri, option, ti), n[0], from, until, closeDate, plan.Low, typ.Kind, unit, typ.Flow, rate, nsp, cat, loss, register, strings.Join(schedules, " "), conditions, sourceDate)
									if e != nil {
										return e
									}
									count++
									title := plan.Name
									if option != pi {
										title += " (with conditional discount)"
									}
									if name, ok := publicPlanName(title); ok {
										if _, e = tx.Exec("INSERT OR IGNORE INTO plans VALUES(?,?,?)", c.Retailer, key, name); e != nil {
											return e
										}
									}
								}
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
