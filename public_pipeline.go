package main

import (
	"bytes"
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"time"
)

//go:embed automation/scraper-sources.json
var sourceManifest []byte

//go:embed automation/public-labels.json
var sourceLabels []byte

//go:embed automation/retailers.json
var retailerRegistry []byte

//go:embed automation/tariff-contacts.json
var contactRegistry []byte

type publicSource struct {
	ID           string `json:"id"`
	Retailer     string `json:"retailer"`
	URL          string `json:"url"`
	Scope        string `json:"scope"`
	SnapshotOnly bool   `json:"snapshot_only,omitempty"`
}

type publicRegistry struct {
	Traders []string          `json:"traders"`
	Aliases map[string]string `json:"aliases"`
}

type publicFact struct {
	Plan      string   `json:"plan"`
	Component string   `json:"component"`
	Unit      string   `json:"unit"`
	Amount    *float64 `json:"amount"`
	GST       string   `json:"gst"`
	Start     *int     `json:"start"`
	End       *int     `json:"end"`
	Days      string   `json:"days"`
}

type publicScrape struct {
	ID     string       `json:"id"`
	Status string       `json:"status"`
	Facts  []publicFact `json:"facts"`
}

var pipelineBase = map[string]string{
	"providers":    "retailer,status,source_date,rate_rows",
	"tariff_rates": "retailer,plan_key,tariff_key,network,valid_from,valid_until,close_date,low_fixed_charge,kind,unit,flow,rate,nsp,price_category,loss_category,register,schedule_key,conditions_present,source_date",
	"schedules":    "schedule_key,dst,start_minute,end_minute,days,months",
	"metadata":     "key,value",
}

// Datasets published before plan names were kept have no plans table.
const pipelinePlanColumns = "retailer,plan_key,name"

var pipelineExtra = map[string]string{
	"website_sources":  "source_id,retailer,url,scope,status,checked_on,last_verified",
	"website_rates":    "source_id,plan,component,unit,amount,gst,start,end,days",
	"revisions":        "id,channel,source_id,digest,first_seen,last_seen",
	"revision_rows":    "revision_id,row_hash",
	"historical_facts": "row_hash,payload",
}

var publicStatuses = []string{"verified-components", "no-numeric-components", "source-unavailable-or-changed", "not-attempted"}

var pipelineSources = func() map[string]publicSource {
	var list []publicSource
	if json.Unmarshal(sourceManifest, &list) != nil {
		panic("invalid source manifest")
	}
	m := map[string]publicSource{}
	for _, s := range list {
		m[s.ID] = s
	}
	return m
}()

var pipelineLabels = func() map[[4]string]bool {
	var list [][4]string
	if json.Unmarshal(sourceLabels, &list) != nil {
		panic("invalid source labels")
	}
	m := map[[4]string]bool{}
	for _, l := range list {
		m[l] = true
	}
	return m
}()

var pipelineContacts = func() map[string]bool {
	var list []publicContact
	if json.Unmarshal(contactRegistry, &list) != nil {
		panic("invalid contact registry")
	}
	m := map[string]bool{}
	for _, c := range list {
		m[c.Retailer] = true
	}
	return m
}()

var pipelineHash = regexp.MustCompile("^[a-f0-9]{64}$")

var pipelinePlan = regexp.MustCompile("^p[0-9]{1,5}-[0-9]{1,5}$")

var pipelineTariff = regexp.MustCompile("^t[0-9]{1,5}-[0-9]{1,5}-[0-9]{1,5}$")

func publicNumber(v float64, limit float64) bool {
	return finite(v) && math.Abs(v) <= limit && math.Abs(v*1e8-math.Round(v*1e8)) < 0.01
}

func factValid(sid string, f publicFact) bool {
	if !pipelineLabels[[4]string{sid, f.Plan, f.Component, f.Unit}] || !publicEnum(f.GST, "unknown", "inclusive", "exclusive") {
		return false
	}
	if f.Amount != nil && !publicNumber(*f.Amount, 1e6) {
		return false
	}
	if f.Start == nil || f.End == nil {
		return f.Start == nil && f.End == nil && f.Days == ""
	}
	if *f.Start < 0 || *f.End > 1440 || *f.Start >= *f.End || f.Days == "" {
		return false
	}
	last := rune('0' - 1)
	for _, c := range f.Days {
		if c < '0' || c > '6' || c <= last {
			return false
		}
		last = c
	}
	return true
}

func factValues(f publicFact) []any {
	var amount, start, end any
	if f.Amount != nil {
		amount = *f.Amount
	}
	if f.Start != nil {
		start = *f.Start
	}
	if f.End != nil {
		end = *f.End
	}
	return []any{f.Plan, f.Component, f.Unit, amount, f.GST, start, end, f.Days}
}

func factIdentity(f publicFact) string {
	v := factValues(f)
	b, _ := json.Marshal([]any{v[0], v[1], v[2], v[5], v[6], v[7]})
	return string(b)
}

func decodeStrict(data []byte, dst any) error {
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if e := d.Decode(dst); e != nil {
		return e
	}
	var extra any
	if e := d.Decode(&extra); e == nil || !errors.Is(e, io.EOF) {
		return fmt.Errorf("trailing JSON")
	}
	return nil
}

func decodePublicFact(data []byte) (publicFact, error) {
	var raw map[string]json.RawMessage
	var f publicFact
	if e := json.Unmarshal(data, &raw); e != nil {
		return f, e
	}
	fields := []string{"plan", "component", "unit", "amount", "gst", "start", "end", "days"}
	if len(raw) != len(fields) {
		return f, fmt.Errorf("invalid fact fields")
	}
	for _, name := range fields {
		value, ok := raw[name]
		if !ok {
			return f, fmt.Errorf("missing fact field")
		}
		if !publicEnum(name, "amount", "start", "end") && bytes.Equal(value, []byte("null")) {
			return f, fmt.Errorf("null fact field")
		}
	}
	if e := decodeStrict(data, &f); e != nil {
		return f, e
	}
	return f, nil
}

func normalizedPublicScrape(path string) ([]publicScrape, error) {
	b, e := os.ReadFile(path)
	if e != nil {
		return nil, e
	}
	var raw []struct {
		ID     string            `json:"id"`
		Status string            `json:"status"`
		Facts  []json.RawMessage `json:"facts"`
	}
	if e = decodeStrict(b, &raw); e != nil {
		return nil, e
	}
	if len(raw) != len(pipelineSources) {
		return nil, fmt.Errorf("source count mismatch")
	}
	seen := map[string]bool{}
	rows := make([]publicScrape, 0, len(raw))
	for _, source := range raw {
		r := publicScrape{ID: source.ID, Status: source.Status, Facts: []publicFact{}}
		if pipelineSources[r.ID].ID == "" || seen[r.ID] || !publicEnum(r.Status, publicStatuses...) || source.Facts == nil || len(source.Facts) > 200 || (len(source.Facts) > 0) != (r.Status == "verified-components") {
			return nil, fmt.Errorf("invalid source snapshot")
		}
		seen[r.ID] = true
		ids := map[string]bool{}
		for _, data := range source.Facts {
			f, e := decodePublicFact(data)
			k := factIdentity(f)
			if e != nil || !factValid(r.ID, f) || ids[k] {
				r.Facts = []publicFact{}
				r.Status = "source-unavailable-or-changed"
				break
			}
			ids[k] = true
			r.Facts = append(r.Facts, f)
		}
		rows = append(rows, r)
	}
	return rows, nil
}

func pipelineReadDB(path string) (*sql.DB, error) {
	abs, e := filepath.Abs(path)
	if e != nil {
		return nil, e
	}
	if _, e = os.Stat(abs); e != nil {
		return nil, e
	}
	u := url.URL{Scheme: "file", Path: abs, RawQuery: "mode=ro"}
	db, e := sql.Open("sqlite", u.String())
	if e == nil {
		db.SetMaxOpenConns(1)
	}
	return db, e
}

type pipelineQuery interface {
	Query(string, ...any) (*sql.Rows, error)
}

func pipelineRows(db pipelineQuery, q string, args ...any) ([][]any, error) {
	rows, e := db.Query(q, args...)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	cols, e := rows.Columns()
	if e != nil {
		return nil, e
	}
	out := [][]any{}
	for rows.Next() {
		v := make([]any, len(cols))
		ptr := make([]any, len(cols))
		for i := range v {
			ptr[i] = &v[i]
		}
		if e = rows.Scan(ptr...); e != nil {
			return nil, e
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func rowStr(r []any, i int) string {
	if i >= len(r) {
		return ""
	}
	s, _ := r[i].(string)
	return s
}

func stringRow(r []any, except ...int) bool {
	for i, v := range r {
		skip := false
		for _, j := range except {
			if i == j {
				skip = true
			}
		}
		if !skip {
			if _, ok := v.(string); !ok {
				return false
			}
		}
	}
	return true
}

func rowInt(v any) (int64, bool) {
	switch n := v.(type) {
	case int64:
		return n, true
	case float64:
		if finite(n) && math.Trunc(n) == n && math.Abs(n) < 1<<53 {
			return int64(n), true
		}
	case json.Number:
		i, e := n.Int64()
		return i, e == nil
	}
	return 0, false
}

func rowNum(v any) (float64, bool) {
	switch n := v.(type) {
	case int64:
		return float64(n), true
	case float64:
		return n, true
	case json.Number:
		f, e := n.Float64()
		return f, e == nil
	}
	return 0, false
}

func datesValid(r []any, indices ...int) bool {
	for _, i := range indices {
		s, ok := r[i].(string)
		if !ok {
			return false
		}
		d, ok := publicDate(s)
		if !ok || d != s {
			return false
		}
	}
	return true
}

func rateRowValid(r []any) bool {
	if len(r) != 19 || !stringRow(r, 11, 17) || !pipelineContacts[rowStr(r, 0)] || !pipelinePlan.MatchString(rowStr(r, 1)) || !pipelineTariff.MatchString(rowStr(r, 2)) || !publicEnum(rowStr(r, 3), "VECT", "UNET") || !datesValid(r, 4, 5, 6, 18) || !publicEnum(rowStr(r, 7), "", "0", "1", "Y", "N", "Yes", "No", "TRUE", "FALSE") || !publicEnum(rowStr(r, 8), "F", "V") || !publicEnum(rowStr(r, 9), "Day", "kWh", "kW", "kVA", "kVAr", "QTYDAYS", "CENTSDAYS", "WDAYS", "kVAkm") || !publicEnum(rowStr(r, 10), "I", "X", "B", "") {
		return false
	}
	n, ok := rowNum(r[11])
	if !ok || !publicNumber(n, 1000) {
		return false
	}
	for i, k := range []string{"nsp", "price_category", "loss_category", "register"} {
		s := rowStr(r, 12+i)
		v, ok := publicAllowedTokens(s, k)
		if !ok || v != s {
			return false
		}
	}
	network := rowStr(r, 3)
	prefix := "A"
	if network == "UNET" {
		prefix = "W"
	}
	if !publicAffiliation(rowStr(r, 12), network, true) || !publicAffiliation(rowStr(r, 13), prefix, false) || !publicAffiliation(rowStr(r, 14), "VEC"+prefix, false) {
		return false
	}
	keys := rowStr(r, 16)
	if keys != strings.Join(strings.Fields(keys), " ") {
		return false
	}
	for _, k := range strings.Fields(keys) {
		if !pipelineHash.MatchString(k) {
			return false
		}
	}
	c, ok := rowInt(r[17])
	return ok && (c == 0 || c == 1)
}

func scheduleRowValid(r []any) bool {
	if len(r) != 6 || !stringRow(r, 2, 3) || !pipelineHash.MatchString(rowStr(r, 0)) || !publicEnum(rowStr(r, 1), "", "0", "1", "2") {
		return false
	}
	start, a := rowInt(r[2])
	end, b := rowInt(r[3])
	if !a || !b || start < 0 || start > 1440 || end < 0 || end > 1440 {
		return false
	}
	days, a := publicTokens(rowStr(r, 4), publicDays)
	months, b := publicTokens(rowStr(r, 5), publicMonths)
	return a && b && days == rowStr(r, 4) && months == rowStr(r, 5) && rowStr(r, 0) == publicID(fmt.Sprintf("%s|%d|%d|%s|%s", rowStr(r, 1), start, end, days, months))
}

func factRow(r []any) (publicFact, bool) {
	if len(r) != 8 || !stringRow(r, 3, 5, 6) {
		return publicFact{}, false
	}
	f := publicFact{Plan: rowStr(r, 0), Component: rowStr(r, 1), Unit: rowStr(r, 2), GST: rowStr(r, 4), Days: rowStr(r, 7)}
	if r[3] != nil {
		n, ok := rowNum(r[3])
		if !ok {
			return f, false
		}
		f.Amount = &n
	}
	for i, dst := range []**int{&f.Start, &f.End} {
		if r[i+5] != nil {
			n, ok := rowInt(r[i+5])
			if !ok || n < 0 || n > 1440 {
				return f, false
			}
			v := int(n)
			*dst = &v
		}
	}
	return f, true
}

// Only explicitly reviewed historical URLs may be migrated; all other fields
// and all current output remain subject to the strict manifest.
var pipelineReplacedURLs = map[string]string{
	"terms-7":        "https://octopusenergy.nz/plans",
	"stack":          "https://cnergy.co.nz/",
	"snapshot-stack": "https://cnergy.co.nz/",
}

func pipelineSourceURLValid(s publicSource, value string, legacy bool) bool {
	return value == s.URL || (legacy && value != "" && value == pipelineReplacedURLs[s.ID])
}

func verifyPipeline(path string, legacy bool) error {
	db, e := pipelineReadDB(path)
	if e != nil {
		return e
	}
	defer db.Close()
	return verifyPipelineDB(db, legacy)
}

func verifyPipelineDB(db *sql.DB, legacy bool) error {
	integrity, e := pipelineRows(db, "pragma integrity_check")
	if e != nil || len(integrity) != 1 || rowStr(integrity[0], 0) != "ok" {
		return invalidHere()
	}
	tables, e := pipelineRows(db, "select name,type,sql from sqlite_schema")
	if e != nil {
		return invalidHere()
	}
	schema := map[string]string{}
	for k, v := range pipelineBase {
		schema[k] = v
	}
	actual := map[string]bool{}
	for _, r := range tables {
		name, typ := rowStr(r, 0), rowStr(r, 1)
		switch typ {
		case "table":
			actual[name] = true
		case "index":
			if r[2] != nil && !publicEnum(name, "rates_retailer", "website_rates_source", "revision_source") {
				return invalidHere()
			}
		default:
			return invalidHere()
		}
	}
	if actual["plans"] {
		schema["plans"] = pipelinePlanColumns
	}
	full := actual["website_sources"]
	if full {
		for k, v := range pipelineExtra {
			schema[k] = v
		}
	}
	if len(schema) != len(actual) {
		return invalidHere()
	}
	all := map[string][][]any{}
	for name, cols := range schema {
		if !actual[name] {
			return invalidHere()
		}
		info, e := pipelineRows(db, "pragma table_info("+name+")")
		if e != nil {
			return invalidHere()
		}
		var got []string
		for _, r := range info {
			got = append(got, rowStr(r, 1))
		}
		if strings.Join(got, ",") != cols {
			return invalidHere()
		}
		rows, e := pipelineRows(db, "select "+cols+" from "+name)
		if e != nil {
			return invalidHere()
		}
		all[name] = rows
	}
	providers := map[string]int64{}
	counts := map[string]int64{}
	schedules := map[string]bool{}
	for _, r := range all["providers"] {
		name := rowStr(r, 0)
		n, ok := rowInt(r[3])
		_, dup := providers[name]
		if !stringRow(r, 3) || !pipelineContacts[name] || dup || !publicEnum(rowStr(r, 1), "awaiting-valid-data", "revision-needs-review", "validated-components", "no-publishable-vector-components", "retained-last-validated") || !datesValid(r, 2) || !ok || n < 0 || n > 1000000 {
			return invalidHere()
		}
		providers[name] = n
	}
	for k := range pipelineContacts {
		if _, ok := providers[k]; !ok && !legacy {
			return invalidHere()
		}
	}
	metadata := map[string][]string{"network": {"VECT", "VECT,UNET"}, "scope": {"generally available residential tariff components; not a household quote"}, "gst_basis": {"as supplied; not assumed inclusive"}, "schema_version": {"1", "2"}, "plan_keys": {"snapshot-local ordinal keys; source identifiers and free text omitted", "hashed source product identifiers; free text deliberately omitted", "snapshot-local ordinal keys; plan names kept, source identifiers and other free text omitted"}}
	for _, r := range all["metadata"] {
		if !stringRow(r) || !publicEnum(rowStr(r, 1), metadata[rowStr(r, 0)]...) {
			return invalidHere()
		}
	}
	for _, r := range all["schedules"] {
		if !scheduleRowValid(r) || schedules[rowStr(r, 0)] {
			return invalidHere()
		}
		schedules[rowStr(r, 0)] = true
	}
	for _, r := range all["tariff_rates"] {
		if !rateRowValid(r) {
			return invalidHere()
		}
		name := rowStr(r, 0)
		if _, ok := providers[name]; !ok {
			return invalidHere()
		}
		counts[name]++
		for _, k := range strings.Fields(rowStr(r, 16)) {
			if !schedules[k] {
				return invalidHere()
			}
		}
	}
	for _, r := range all["plans"] {
		name, ok := publicPlanName(rowStr(r, 2))
		if _, known := providers[rowStr(r, 0)]; !known || !stringRow(r) || !ok || name != rowStr(r, 2) {
			return invalidHere()
		}
	}
	for k, n := range providers {
		if counts[k] != n {
			return invalidHere()
		}
	}
	if !full {
		return nil
	}
	sources := map[string]bool{}
	facts := map[string]bool{}
	for _, r := range all["website_sources"] {
		sid := rowStr(r, 0)
		s, ok := pipelineSources[sid]
		if !ok || sources[sid] || !stringRow(r) || s.Retailer != rowStr(r, 1) || !pipelineSourceURLValid(s, rowStr(r, 2), legacy) || s.Scope != rowStr(r, 3) || !publicEnum(rowStr(r, 4), publicStatuses...) || !datesValid(r, 5, 6) || rowStr(r, 6) > rowStr(r, 5) {
			return invalidHere()
		}
		sources[sid] = true
	}
	for _, r := range all["website_rates"] {
		sid := rowStr(r, 0)
		f, ok := factRow(r[1:])
		key := sid + "|" + factIdentity(f)
		if !sources[sid] || !ok || !factValid(sid, f) || facts[key] {
			return invalidHere()
		}
		facts[key] = true
	}
	payloads := map[string]string{}
	referenced := map[string]bool{}
	for _, r := range all["historical_facts"] {
		h, p := rowStr(r, 0), rowStr(r, 1)
		if !stringRow(r) || !pipelineHash.MatchString(h) || publicID(p) != h || payloads[h] != "" {
			return invalidHere()
		}
		payloads[h] = p
	}
	revs := map[int64][]any{}
	links := map[int64][]string{}
	seenLink := map[string]bool{}
	for _, r := range all["revisions"] {
		id, ok := rowInt(r[0])
		channel, source := rowStr(r, 1), rowStr(r, 2)
		if !ok || id <= 0 || revs[id] != nil || !stringRow(r, 0) || !((channel == "email" && pipelineContacts[source]) || (channel == "website" && pipelineSources[source].ID != "")) || !pipelineHash.MatchString(rowStr(r, 3)) || !datesValid(r, 4, 5) || rowStr(r, 4) > rowStr(r, 5) {
			return invalidHere()
		}
		revs[id] = r
	}
	for _, r := range all["revision_rows"] {
		id, ok := rowInt(r[0])
		h := rowStr(r, 1)
		key := fmt.Sprintf("%d|%s", id, h)
		if !ok || revs[id] == nil || payloads[h] == "" || seenLink[key] {
			return invalidHere()
		}
		seenLink[key] = true
		links[id] = append(links[id], h)
		referenced[h] = true
	}
	for h := range payloads {
		if !referenced[h] {
			return invalidHere()
		}
	}
	for id, r := range revs {
		hashes := links[id]
		if len(hashes) == 0 {
			return invalidHere()
		}
		sort.Slice(hashes, func(i, j int) bool { return payloads[hashes[i]] < payloads[hashes[j]] })
		if publicID(strings.Join(hashes, "|")) != rowStr(r, 3) {
			return invalidHere()
		}
		for _, h := range hashes {
			var v []any
			d := json.NewDecoder(strings.NewReader(payloads[h]))
			d.UseNumber()
			if d.Decode(&v) != nil || len(v) == 0 {
				return invalidHere()
			}
			var trailing any
			if !errors.Is(d.Decode(&trailing), io.EOF) || !canonicalHistory(payloads[h], v) {
				return invalidHere()
			}
			// Re-encoding is not used to compare historical numbers: legacy Python
			// JSON uses a different canonical spelling for integral floating values.
			if rowStr(r, 1) == "website" {
				f, ok := factRow(v)
				if !ok || !factValid(rowStr(r, 2), f) {
					return invalidHere()
				}
			} else if rowStr(v, 0) == "rate" {
				if !rateRowValid(v[1:]) || rowStr(v, 1) != rowStr(r, 2) {
					return invalidHere()
				}
			} else if rowStr(v, 0) == "schedule" {
				if !scheduleRowValid(v[1:]) {
					return invalidHere()
				}
			} else {
				return invalidHere()
			}
		}
	}
	return nil
}

func canonicalHistory(payload string, value []any) bool {
	g, err := json.Marshal(value)
	if err != nil {
		return false
	}
	if payload == string(g) {
		return true
	}
	var buffer bytes.Buffer
	encoder := json.NewEncoder(&buffer)
	encoder.SetEscapeHTML(false)
	if encoder.Encode(value) != nil {
		return false
	}
	var ascii strings.Builder
	for _, r := range strings.TrimSuffix(buffer.String(), "\n") {
		switch {
		case r < 128:
			ascii.WriteRune(r)
		case r <= 0xffff:
			fmt.Fprintf(&ascii, "\\u%04x", r)
		default:
			r -= 0x10000
			fmt.Fprintf(&ascii, "\\u%04x\\u%04x", 0xd800+(r>>10), 0xdc00+(r&0x3ff))
		}
	}
	return payload == ascii.String()
}

func pipelineInsert(tx *sql.Tx, table string, rows [][]any, mode string) error {
	for _, r := range rows {
		placeholders := strings.TrimSuffix(strings.Repeat("?,", len(r)), ",")
		if _, e := tx.Exec("insert "+mode+" into "+table+" values("+placeholders+")", r...); e != nil {
			return e
		}
	}
	return nil
}

func pipelineNewDB(path string) (*sql.DB, error) {
	if _, e := os.Stat(path); !os.IsNotExist(e) {
		return nil, fmt.Errorf("output must not exist")
	}
	db, e := sql.Open("sqlite", path)
	if e != nil {
		return nil, e
	}
	db.SetMaxOpenConns(1)
	_, e = db.Exec(`CREATE TABLE providers(retailer TEXT PRIMARY KEY,status TEXT NOT NULL,source_date TEXT NOT NULL,rate_rows INTEGER NOT NULL);
 CREATE TABLE tariff_rates(retailer TEXT NOT NULL,plan_key TEXT NOT NULL,tariff_key TEXT NOT NULL,network TEXT NOT NULL,valid_from TEXT NOT NULL,valid_until TEXT NOT NULL,close_date TEXT NOT NULL,low_fixed_charge TEXT NOT NULL,kind TEXT NOT NULL,unit TEXT NOT NULL,flow TEXT NOT NULL,rate REAL NOT NULL,nsp TEXT NOT NULL,price_category TEXT NOT NULL,loss_category TEXT NOT NULL,register TEXT NOT NULL,schedule_key TEXT NOT NULL,conditions_present INTEGER NOT NULL,source_date TEXT NOT NULL);
 CREATE TABLE schedules(schedule_key TEXT PRIMARY KEY,dst TEXT NOT NULL,start_minute INTEGER NOT NULL,end_minute INTEGER NOT NULL,days TEXT NOT NULL,months TEXT NOT NULL);
 CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
 CREATE INDEX rates_retailer ON tariff_rates(retailer,plan_key);
 CREATE TABLE plans(retailer TEXT NOT NULL,plan_key TEXT NOT NULL,name TEXT NOT NULL,PRIMARY KEY(retailer,plan_key));
 CREATE TABLE website_sources(source_id TEXT PRIMARY KEY,retailer TEXT,url TEXT,scope TEXT,status TEXT,checked_on TEXT,last_verified TEXT);
 CREATE TABLE website_rates(source_id TEXT,plan TEXT,component TEXT,unit TEXT,amount REAL,gst TEXT,start INTEGER,end INTEGER,days TEXT);
 CREATE INDEX website_rates_source ON website_rates(source_id,plan);
 CREATE TABLE revisions(id INTEGER PRIMARY KEY,channel TEXT,source_id TEXT,digest TEXT,first_seen TEXT,last_seen TEXT);
 CREATE INDEX revision_source ON revisions(channel,source_id,id);
 CREATE TABLE historical_facts(row_hash TEXT PRIMARY KEY,payload TEXT NOT NULL);
 CREATE TABLE revision_rows(revision_id INTEGER,row_hash TEXT,PRIMARY KEY(revision_id,row_hash));`)
	if e != nil {
		db.Close()
		return nil, e
	}
	return db, nil
}

func pipelineRevision(tx *sql.Tx, channel, source string, rows [][]any, today string) error {
	if len(rows) == 0 {
		return nil
	}
	// Compare decoded rows to retain identical legacy revisions without
	// creating a fresh revision merely because Go formats floats differently.
	last, e := pipelineRows(tx, "select id,digest from revisions where channel=? and source_id=? order by id desc limit 1", channel, source)
	if e != nil {
		return e
	}
	normalized := func(r []any) string {
		b, _ := json.Marshal(r)
		var v []any
		_ = json.Unmarshal(b, &v)
		b, _ = json.Marshal(v)
		return string(b)
	}
	payloadSet := map[string]bool{}
	for _, r := range rows {
		payloadSet[normalized(r)] = true
	}
	if len(last) > 0 {
		previous, e := pipelineRows(tx, "select payload from historical_facts join revision_rows using(row_hash) where revision_id=?", last[0][0])
		if e != nil {
			return e
		}
		old := map[string]bool{}
		for _, r := range previous {
			var v []any
			if json.Unmarshal([]byte(rowStr(r, 0)), &v) != nil {
				return fmt.Errorf("invalid history")
			}
			old[normalized(v)] = true
		}
		equal := len(old) == len(payloadSet)
		for p := range old {
			if !payloadSet[p] {
				equal = false
			}
		}
		if equal {
			_, e = tx.Exec("update revisions set last_seen=? where id=?", today, last[0][0])
			return e
		}
	}
	payloads := []string{}
	for p := range payloadSet {
		payloads = append(payloads, p)
	}
	sort.Strings(payloads)
	hashes := []string{}
	for _, p := range payloads {
		hashes = append(hashes, publicID(p))
	}
	res, e := tx.Exec("insert into revisions(channel,source_id,digest,first_seen,last_seen) values(?,?,?,?,?)", channel, source, publicID(strings.Join(hashes, "|")), today, today)
	if e != nil {
		return e
	}
	id, e := res.LastInsertId()
	if e != nil {
		return e
	}
	for i, h := range hashes {
		if _, e = tx.Exec("insert or ignore into historical_facts values(?,?)", h, payloads[i]); e != nil {
			return e
		}
		if _, e = tx.Exec("insert into revision_rows values(?,?)", id, h); e != nil {
			return e
		}
	}
	return nil
}

func pipelineMerge(emailPath, scrapePath, previous, output, backfill string) error {
	if e := verifyPipeline(emailPath, true); e != nil {
		return e
	}
	rows, e := normalizedPublicScrape(scrapePath)
	if e != nil {
		return e
	}
	baseline := emailPath
	if _, e = os.Stat(previous); e == nil {
		if e = verifyPipeline(previous, true); e != nil {
			return e
		}
		baseline = previous
	} else if !os.IsNotExist(e) {
		return e
	}
	db, e := pipelineNewDB(output)
	if e != nil {
		return e
	}
	ok := false
	defer func() {
		db.Close()
		if !ok {
			os.Remove(output)
		}
	}()
	tx, e := db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	old, e := pipelineReadDB(baseline)
	if e != nil {
		return e
	}
	for _, tables := range []map[string]string{pipelineBase, pipelineExtra, {"plans": pipelinePlanColumns}} {
		for table, cols := range tables {
			existing, e := pipelineRows(old, "select name from sqlite_schema where type='table' and name=?", table)
			if e != nil {
				old.Close()
				return e
			}
			if len(existing) == 0 {
				continue
			}
			rr, e := pipelineRows(old, "select "+cols+" from "+table)
			if e != nil {
				old.Close()
				return e
			}
			if e = pipelineInsert(tx, table, rr, ""); e != nil {
				old.Close()
				return e
			}
		}
	}
	old.Close()
	// Preserve verified facts and history, but do not claim a changed URL was refreshed.
	for id, replaced := range pipelineReplacedURLs {
		if _, e = tx.Exec("update website_sources set url=?,status='source-unavailable-or-changed' where source_id=? and url=?", pipelineSources[id].URL, id, replaced); e != nil {
			return e
		}
	}
	for name := range pipelineContacts {
		if _, e = tx.Exec("insert or ignore into providers values(?,?,?,?)", name, "awaiting-valid-data", "", 0); e != nil {
			return e
		}
	}
	fresh, e := pipelineReadDB(emailPath)
	if e != nil {
		return e
	}
	defer fresh.Close()
	providers, e := pipelineRows(fresh, "select * from providers")
	if e != nil {
		return e
	}
	today := time.Now().In(nz).Format("2006-01-02")
	for _, r := range providers {
		name, status, sourceDate := rowStr(r, 0), rowStr(r, 1), rowStr(r, 2)
		count, _ := rowInt(r[3])
		existing, e := pipelineRows(tx, "select source_date,rate_rows from providers where retailer=?", name)
		if e != nil {
			return e
		}
		oldCount, _ := rowInt(existing[0][1])
		if status == "validated-components" && count > 0 && (oldCount == 0 || sourceDate >= rowStr(existing[0], 0)) {
			rates, e := pipelineRows(fresh, "select * from tariff_rates where retailer=?", name)
			if e != nil {
				return e
			}
			if _, e = tx.Exec("delete from tariff_rates where retailer=?", name); e != nil {
				return e
			}
			if e = pipelineInsert(tx, "tariff_rates", rates, ""); e != nil {
				return e
			}
			// Plan keys are local to a snapshot, so names are replaced with the rates.
			if _, e = tx.Exec("delete from plans where retailer=?", name); e != nil {
				return e
			}
			hasPlans, e := pipelineRows(fresh, "select name from sqlite_schema where type='table' and name='plans'")
			if e != nil {
				return e
			}
			if len(hasPlans) > 0 {
				names, e := pipelineRows(fresh, "select "+pipelinePlanColumns+" from plans where retailer=?", name)
				if e != nil {
					return e
				}
				if e = pipelineInsert(tx, "plans", names, ""); e != nil {
					return e
				}
			}
			if e = pipelineInsert(tx, "providers", [][]any{r}, "or replace"); e != nil {
				return e
			}
			history := [][]any{}
			keys := map[string]bool{}
			for _, rate := range rates {
				history = append(history, append([]any{"rate"}, rate...))
				for _, k := range strings.Fields(rowStr(rate, 16)) {
					keys[k] = true
				}
			}
			for k := range keys {
				s, e := pipelineRows(fresh, "select * from schedules where schedule_key=?", k)
				if e != nil || len(s) != 1 {
					return fmt.Errorf("missing schedule")
				}
				history = append(history, append([]any{"schedule"}, s[0]...))
			}
			if e = pipelineRevision(tx, "email", name, history, today); e != nil {
				return e
			}
		} else if oldCount == 0 {
			if e = pipelineInsert(tx, "providers", [][]any{r}, "or replace"); e != nil {
				return e
			}
		} else {
			if _, e = tx.Exec("update providers set status='retained-last-validated' where retailer=?", name); e != nil {
				return e
			}
		}
	}
	schedules, e := pipelineRows(fresh, "select * from schedules")
	if e != nil {
		return e
	}
	if e = pipelineInsert(tx, "schedules", schedules, "or ignore"); e != nil {
		return e
	}
	if backfill != "" {
		b, e := os.ReadFile(backfill)
		if e != nil {
			return e
		}
		var back []struct {
			ID       string       `json:"id"`
			Observed string       `json:"observed_on"`
			Facts    []publicFact `json:"facts"`
		}
		if e = decodeStrict(b, &back); e != nil {
			return e
		}
		for _, r := range back {
			d, valid := publicDate(r.Observed)
			s, exists := pipelineSources[r.ID]
			if !valid || d == "" || d > today || !exists {
				return fmt.Errorf("invalid backfill")
			}
			known, e := pipelineRows(tx, "select 1 from website_rates where source_id=? limit 1", r.ID)
			if e != nil {
				return e
			}
			ids := map[string]bool{}
			for _, f := range r.Facts {
				key := factIdentity(f)
				if !factValid(r.ID, f) || ids[key] {
					return fmt.Errorf("invalid backfill fact")
				}
				ids[key] = true
			}
			if len(known) > 0 {
				continue
			}
			if _, e = tx.Exec("insert or replace into website_sources values(?,?,?,?,?,?,?)", r.ID, s.Retailer, s.URL, s.Scope, "verified-components", d, d); e != nil {
				return e
			}
			history := [][]any{}
			for _, f := range r.Facts {
				v := factValues(f)
				history = append(history, v)
				if e = pipelineInsert(tx, "website_rates", [][]any{append([]any{r.ID}, v...)}, ""); e != nil {
					return e
				}
			}
			if e = pipelineRevision(tx, "website", r.ID, history, d); e != nil {
				return e
			}
		}
	}
	for _, r := range rows {
		s := pipelineSources[r.ID]
		last, e := pipelineRows(tx, "select last_verified from website_sources where source_id=?", r.ID)
		if e != nil {
			return e
		}
		if r.Status == "not-attempted" && len(last) > 0 {
			continue
		}
		valid := ""
		if len(last) > 0 {
			valid = rowStr(last[0], 0)
		}
		if len(r.Facts) > 0 {
			old, e := pipelineRows(tx, "select plan,component,unit,amount,gst,start,end,days from website_rates where source_id=?", r.ID)
			if e != nil {
				return e
			}
			keys := map[string]bool{}
			for _, f := range r.Facts {
				keys[factIdentity(f)] = true
			}
			for _, v := range old {
				f, ok := factRow(v)
				if !ok || !keys[factIdentity(f)] {
					r.Facts = nil
					r.Status = "source-unavailable-or-changed"
					break
				}
			}
		}
		if len(r.Facts) > 0 {
			valid = today
			if _, e = tx.Exec("delete from website_rates where source_id=?", r.ID); e != nil {
				return e
			}
			history := [][]any{}
			for _, f := range r.Facts {
				v := factValues(f)
				history = append(history, v)
				if e = pipelineInsert(tx, "website_rates", [][]any{append([]any{r.ID}, v...)}, ""); e != nil {
					return e
				}
			}
			if e = pipelineRevision(tx, "website", r.ID, history, today); e != nil {
				return e
			}
		}
		if _, e = tx.Exec("insert or replace into website_sources values(?,?,?,?,?,?,?)", r.ID, s.Retailer, s.URL, s.Scope, r.Status, today, valid); e != nil {
			return e
		}
	}
	for k, v := range map[string]string{"schema_version": "2", "network": "VECT,UNET", "plan_keys": "snapshot-local ordinal keys; plan names kept, source identifiers and other free text omitted"} {
		if _, e = tx.Exec("insert or replace into metadata values(?,?)", k, v); e != nil {
			return e
		}
	}
	if e = tx.Commit(); e != nil {
		return e
	}
	if _, e = db.Exec("vacuum"); e != nil {
		return e
	}
	if e = verifyPipelineDB(db, false); e != nil {
		return e
	}
	ok = true
	return nil
}

func pipelineRowMaps(db *sql.DB, table, cols string) ([]map[string]any, error) {
	rows, e := pipelineRows(db, "select "+cols+" from "+table)
	if e != nil {
		return nil, e
	}
	names := strings.Split(cols, ",")
	out := []map[string]any{}
	for _, r := range rows {
		m := map[string]any{}
		for i, k := range names {
			m[k] = r[i]
		}
		out = append(out, m)
	}
	return out, nil
}

func emailCoverageGroup(name string, r []any) string {
	parts := []string{name}
	for _, i := range []int{1, 3, 4, 5, 6, 7, 12, 13, 14} {
		parts = append(parts, rowStr(r, i))
	}
	// NUL cannot occur in verified public fields.
	return strings.Join(parts, "\x00")
}

func pipelineQuality(db *sql.DB) (map[string]any, error) {
	var registry publicRegistry
	if e := json.Unmarshal(retailerRegistry, &registry); e != nil {
		return nil, e
	}
	canonical := func(n string) string {
		if a := registry.Aliases[n]; a != "" {
			return a
		}
		return n
	}
	evidence, pairs := map[string]bool{}, map[string]bool{}
	sources := map[string][]any{}
	freshness := map[string]int{"fresh": 0, "retained": 0, "older": 0, "missing": 0}
	rows, e := pipelineRows(db, "select * from website_sources")
	if e != nil {
		return nil, e
	}
	for _, r := range rows {
		sources[rowStr(r, 0)] = r
		last := rowStr(r, 6)
		d, _ := time.Parse("2006-01-02", last)
		switch {
		case last == "":
			freshness["missing"]++
		case rowStr(r, 4) != "verified-components":
			freshness["retained"]++
		case time.Since(d) > 31*24*time.Hour:
			freshness["older"]++
		default:
			freshness["fresh"]++
		}
	}
	type pair struct {
		daily, usage bool
		name         string
	}
	groups := map[string]pair{}
	web, e := pipelineRows(db, "select * from website_rates")
	if e != nil {
		return nil, e
	}
	for _, r := range web {
		s := sources[rowStr(r, 0)]
		name := canonical(rowStr(s, 1))
		evidence[name] = true
		if r[4] == nil || !publicEnum(rowStr(s, 3), "regional-list-rate", "regional-example", "regional-existing-customer", "regional-monthly-ratecard", "public-example", "sampled-connection-rate", "comparison-source-sample", "conditional-bundle") {
			continue
		}
		k := rowStr(r, 0) + "|" + rowStr(r, 1)
		g := groups[k]
		g.name = name
		comp := strings.ToLower(rowStr(r, 2))
		excluded := false
		for _, word := range []string{"export", "buyback", "solar buy", "levy", "fee", "donation", "transmission", "metering", "admin", "allocation", "credit"} {
			if strings.Contains(strings.ReplaceAll(comp, "including levy", ""), word) {
				excluded = true
			}
		}
		if !excluded && rowStr(r, 3) == "day" && strings.Contains(comp, "daily") {
			g.daily = true
		}
		if !excluded && rowStr(r, 3) == "kWh" {
			g.usage = true
		}
		groups[k] = g
	}
	for _, g := range groups {
		if g.daily && g.usage {
			pairs[g.name] = true
		}
	}
	email, e := pipelineRows(db, "select * from tariff_rates")
	if e != nil {
		return nil, e
	}
	groups = map[string]pair{}
	for _, r := range email {
		name := canonical(rowStr(r, 0))
		evidence[name] = true
		// A daily charge and usage price must belong to the same plan,
		// network, validity period and connection tariff category. Otherwise
		// unrelated schedules can incorrectly inflate Auckland coverage.
		k := emailCoverageGroup(name, r)
		g := groups[k]
		g.name = name
		if rowStr(r, 8) == "F" && rowStr(r, 9) == "Day" && publicEnum(rowStr(r, 10), "X", "B", "") {
			g.daily = true
		}
		if rowStr(r, 8) == "V" && rowStr(r, 9) == "kWh" && publicEnum(rowStr(r, 10), "X", "B", "") {
			g.usage = true
		}
		groups[k] = g
	}
	for _, g := range groups {
		if g.daily && g.usage {
			pairs[g.name] = true
		}
	}
	other, missing := []string{}, []string{}
	n, p := 0, 0
	for _, name := range registry.Traders {
		if evidence[name] {
			n++
			if pairs[name] {
				p++
			} else {
				other = append(other, name)
			}
		} else {
			missing = append(missing, name)
		}
	}
	return map[string]any{"retailerCount": len(registry.Traders), "withEvidence": n, "withImportPricePairs": p, "otherEvidenceOnly": other, "noEvidence": missing, "sourceFreshness": freshness, "websiteComponents": len(web), "emailComponents": len(email)}, nil
}

func pipelineExport(path, output string) error {
	if e := verifyPipeline(path, true); e != nil {
		return e
	}
	db, e := pipelineReadDB(path)
	if e != nil {
		return e
	}
	defer db.Close()
	quality, e := pipelineQuality(db)
	if e != nil {
		return e
	}
	data := map[string]any{"registry": json.RawMessage(retailerRegistry), "manifest": json.RawMessage(sourceManifest), "quality": quality}
	for key, table := range map[string]string{"providers": "providers", "sources": "website_sources", "websiteRates": "website_rates", "emailRates": "tariff_rates", "schedules": "schedules", "revisions": "revisions"} {
		cols := pipelineBase[table]
		if cols == "" {
			cols = pipelineExtra[table]
		}
		if table == "revisions" {
			cols = "channel,source_id,first_seen,last_seen"
		}
		data[key], e = pipelineRowMaps(db, table, cols)
		if e != nil {
			return e
		}
	}
	data["plans"] = []any{}
	hasPlans, e := pipelineRows(db, "select name from sqlite_schema where type='table' and name='plans'")
	if e != nil {
		return e
	}
	if len(hasPlans) > 0 {
		if data["plans"], e = pipelineRowMaps(db, "plans", pipelinePlanColumns); e != nil {
			return e
		}
	}
	b, e := json.Marshal(data)
	if e != nil {
		return e
	}
	return os.WriteFile(output, append(b, '\n'), 0644)
}

func publicPipelineCLI(args []string) error {
	if len(args) < 1 {
		return fmt.Errorf("missing public pipeline command")
	}
	switch args[0] {
	case "mail":
		if len(args) == 2 {
			return runPublicTariffMailbox(args[1])
		}
	case "import-mail":
		if len(args) == 4 {
			return importLocalMail(args[1], args[2], args[3])
		}
	case "empty-scrape":
		if len(args) == 2 {
			rows := []publicScrape{}
			for id := range pipelineSources {
				rows = append(rows, publicScrape{ID: id, Status: "not-attempted", Facts: []publicFact{}})
			}
			sort.Slice(rows, func(i, j int) bool { return rows[i].ID < rows[j].ID })
			b, e := json.Marshal(rows)
			if e != nil {
				return e
			}
			return os.WriteFile(args[1], b, 0600)
		}

	case "verify":
		if len(args) == 2 {
			return verifyPipeline(args[1], false)
		}
	case "normalize":
		if len(args) == 2 {
			rows, e := normalizedPublicScrape(args[1])
			if e != nil {
				return e
			}
			b, e := json.Marshal(rows)
			if e != nil {
				return e
			}
			return os.WriteFile(args[1], b, 0600)
		}
	case "empty-email":
		if len(args) == 2 {
			db, e := pipelineNewDB(args[1])
			if e != nil {
				return e
			}
			defer db.Close()
			for n := range pipelineContacts {
				if _, e = db.Exec("insert into providers values(?,?,?,?)", n, "awaiting-valid-data", "", 0); e != nil {
					return e
				}
			}
			return verifyPipelineDB(db, false)
		}
	case "merge":
		if len(args) == 6 {
			return pipelineMerge(args[1], args[2], args[3], args[4], args[5])
		}
	case "export":
		if len(args) == 3 {
			return pipelineExport(args[1], args[2])
		}
	case "quality":
		if len(args) == 2 {
			if e := verifyPipeline(args[1], true); e != nil {
				return e
			}
			db, e := pipelineReadDB(args[1])
			if e != nil {
				return e
			}
			defer db.Close()
			q, e := pipelineQuality(db)
			if e != nil {
				return e
			}
			b, e := json.MarshalIndent(q, "", "  ")
			if e != nil {
				return e
			}
			fmt.Println(string(b))
			return nil
		}
	case "nonempty":
		if len(args) == 2 {
			db, e := pipelineReadDB(args[1])
			if e != nil {
				return e
			}
			defer db.Close()
			var n int
			if e = db.QueryRow("select (select count(*) from tariff_rates)+(select count(*) from website_rates)").Scan(&n); e != nil {
				return e
			}
			if n == 0 {
				return fmt.Errorf("no validated rates")
			}
			return nil
		}
	}
	return fmt.Errorf("invalid public pipeline arguments")
}

// pipelineInvalid reports which validation check rejected a database, by source
// line, so a failed run can be diagnosed without printing any data.
type pipelineInvalid struct{ where string }

func (e pipelineInvalid) Error() string { return "invalid public database" }

func invalidHere() error {
	_, file, line, _ := runtime.Caller(1)
	return pipelineInvalid{fmt.Sprintf("%s:%d", filepath.Base(file), line)}
}

// Commands that only handle public data. Their errors are safe to print in full.
// Mailbox and scrape-normalising commands may touch credentials, so they stay terse.
var pipelinePublicCommands = map[string]bool{
	"verify": true, "merge": true, "quality": true, "nonempty": true,
	"empty-scrape": true, "empty-email": true,
}

// pipelineFailure is the only text printed when a pipeline command fails.
func pipelineFailure(command string, err error) string {
	var invalid pipelineInvalid
	if errors.As(err, &invalid) {
		return fmt.Sprintf("Public pipeline failed in %s: validation check at %s.", command, invalid.where)
	}
	if pipelinePublicCommands[command] {
		return fmt.Sprintf("Public pipeline failed in %s: %v", command, err)
	}
	return fmt.Sprintf("Public pipeline failed in %s; output withheld.", command)
}
