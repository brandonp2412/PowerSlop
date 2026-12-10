package main

import (
	"crypto/sha256"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/lightswitchnz/eiep-validate/eiep"
	_ "modernc.org/sqlite"
)

var nz = func() *time.Location {
	l, e := time.LoadLocation("Pacific/Auckland")
	if e != nil {
		panic(e)
	}
	return l
}()

type Bill struct {
	Hash  string
	Start string
	End   string
	ICP   string
	Plan  string
	KWh   float64
	Gross float64
	Paid  float64
}

type Interval struct {
	At  time.Time
	KWh float64
}

type Band struct {
	Days   []int
	Months []int
	Start  int
	End    int
	Rate   float64
}

type Plan struct {
	ID                   string
	Retailer             string
	Name                 string
	Network              string
	ICP                  string
	Source               string
	VerifiedOn           string
	ValidFrom            string
	ValidUntil           string
	Daily                float64
	Flat                 *float64
	Bands                []Band
	AnnualCredit         float64
	FirstYearCredit      float64
	SetupFee             float64
	FixedTermUntil       string
	ExitFee              float64
	EligibilityConfirmed bool // Deprecated: not required for price comparison.
	Excluded             bool // Explicit published ineligibility or incomplete tariff.
	GSTInclusive         bool
}

type Quote struct {
	Plan      string
	Cost      float64
	FirstYear float64
}

func must(e error) {
	if e != nil {
		fmt.Fprintln(os.Stderr, e)
		os.Exit(1)
	}
}

func check(ok bool, msg string) error {
	if !ok {
		return errors.New(msg)
	}
	return nil
}

func day(s string) (time.Time, error) { return time.ParseInLocation("2006-01-02", s, nz) }

func finite(x float64) bool { return !math.IsNaN(x) && !math.IsInf(x, 0) }

func contains(xs []int, n int) bool {
	if len(xs) == 0 {
		return true
	}
	for _, x := range xs {
		if x == n {
			return true
		}
	}
	return false
}

func price(p Plan, t time.Time) (float64, error) {
	if p.Flat != nil {
		return *p.Flat, nil
	}
	t = t.In(nz)
	m := t.Hour()*60 + t.Minute()
	n := 0
	rate := 0.0
	for _, b := range p.Bands {
		if contains(b.Days, int(t.Weekday())) && contains(b.Months, int(t.Month())) && m >= b.Start && m < b.End {
			n++
			rate = b.Rate
		}
	}
	if n != 1 {
		return 0, fmt.Errorf("interval has %d matching tariff bands", n)
	}
	return rate, nil
}

func validatePlan(p Plan, asOf time.Time, icp, network string) error {
	if p.Excluded {
		return errors.New("explicit tariff exclusion")
	}
	if p.ID == "" || p.Retailer == "" || p.Name == "" || p.Source == "" || network == "" || p.Network != network || p.ICP != icp || !p.GSTInclusive {
		return errors.New("missing applicable property mapping, source or GST")
	}
	v, e := day(p.VerifiedOn)
	if e != nil || v.After(asOf) || asOf.Sub(v) > 31*24*time.Hour {
		return errors.New("tariff verification date missing or stale")
	}
	a, e := day(p.ValidFrom)
	if e != nil || a.After(asOf) {
		return errors.New("tariff not yet valid")
	}
	if p.ValidUntil != "" {
		b, e := day(p.ValidUntil)
		if e != nil || asOf.After(b) {
			return errors.New("tariff expired")
		}
	}
	for _, x := range []float64{p.Daily, p.AnnualCredit, p.FirstYearCredit, p.SetupFee, p.ExitFee} {
		if !finite(x) || x < 0 {
			return errors.New("invalid charge")
		}
	}
	if p.Flat != nil {
		if len(p.Bands) != 0 || !finite(*p.Flat) || *p.Flat < 0 {
			return errors.New("invalid flat tariff")
		}
	} else {
		if len(p.Bands) == 0 {
			return errors.New("missing rate bands")
		}
		for _, b := range p.Bands {
			if b.Start < 0 || b.End > 1440 || b.Start >= b.End || b.Start%30 != 0 || b.End%30 != 0 || !finite(b.Rate) || b.Rate < 0 {
				return errors.New("invalid band")
			}
			for _, d := range b.Days {
				if d < 0 || d > 6 {
					return errors.New("invalid weekday")
				}
			}
			for _, m := range b.Months {
				if m < 1 || m > 12 {
					return errors.New("invalid month")
				}
			}
		}
	}
	return nil
}

func replay(p Plan, readings []Interval, start, end time.Time) (Quote, error) {
	cost, err := replayElectricity(readings, start, end, p.Daily, func(t time.Time) (float64, error) { return price(p, t) })
	if err != nil {
		return Quote{}, err
	}
	if !start.AddDate(1, 0, 0).Equal(end) {
		return Quote{}, errors.New("annual replay requires a complete calendar year; no extrapolation")
	}
	annual := cost - p.AnnualCredit
	return Quote{p.Retailer + " — " + p.Name, annual, annual - p.FirstYearCredit + p.SetupFee}, nil
}

func dbOpen(root string) (*sql.DB, error) {
	dir := filepath.Join(root, "data")
	if e := os.MkdirAll(dir, 0700); e != nil {
		return nil, e
	}
	path := filepath.Join(dir, "wattsnipe.sqlite")
	db, e := sql.Open("sqlite", path)
	if e != nil {
		return nil, e
	}
	db.SetMaxOpenConns(1)
	_, e = db.Exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS bills(hash TEXT PRIMARY KEY, icp TEXT NOT NULL,start TEXT NOT NULL,end TEXT NOT NULL,plan TEXT NOT NULL,kwh REAL NOT NULL,gross REAL NOT NULL,paid REAL NOT NULL, UNIQUE(icp,start,end)); CREATE TABLE IF NOT EXISTS intervals(icp TEXT NOT NULL, ts INTEGER NOT NULL,kwh REAL NOT NULL, PRIMARY KEY(icp,ts)); CREATE TABLE IF NOT EXISTS tariff_files(hash TEXT PRIMARY KEY,format TEXT NOT NULL,content BLOB NOT NULL,imported TEXT NOT NULL,plans TEXT NOT NULL);")
	if e == nil {
		e = os.Chmod(path, 0600)
	}
	return db, e
}

func importBills(db *sql.DB) error {
	bills, e := billsFromMail()
	if e != nil {
		return e
	}
	tx, e := db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	for _, v := range bills {
		a, e := day(v.Start)
		if e != nil {
			return e
		}
		z, e := day(v.End)
		if e != nil || z.Before(a) || v.ICP == "" || v.Hash == "" || !finite(v.KWh) || v.KWh <= 0 || !finite(v.Gross) || !finite(v.Paid) || v.Gross < 0 || v.Paid < 0 || v.Paid > v.Gross+.01 {
			return errors.New("invalid bill")
		}
		var h string
		e = tx.QueryRow("SELECT hash FROM bills WHERE icp=? AND start=? AND end=?", v.ICP, v.Start, v.End).Scan(&h)
		if e == nil && h != v.Hash {
			return errors.New("conflicting bill revision; inspect manually")
		}
		if e != nil && e != sql.ErrNoRows {
			return e
		}
		if _, e = tx.Exec("INSERT OR IGNORE INTO bills VALUES(?,?,?,?,?,?,?,?)", v.Hash, v.ICP, v.Start, v.End, v.Plan, v.KWh, v.Gross, v.Paid); e != nil {
			return e
		}
	}
	return tx.Commit()
}

func insertReadings(db *sql.DB, icp string, rows []Interval) error {
	if len(rows) == 0 || icp == "" {
		return errors.New("no consumption")
	}
	tx, e := db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	seen := map[int64]bool{}
	for _, r := range rows {
		ts := r.At.Unix()
		if ts%1800 != 0 || !finite(r.KWh) || r.KWh < 0 || seen[ts] {
			return errors.New("invalid or duplicate reading in input")
		}
		seen[ts] = true
		var k float64
		e = tx.QueryRow("SELECT kwh FROM intervals WHERE icp=? AND ts=?", icp, ts).Scan(&k)
		if e == nil && math.Abs(k-r.KWh) > 1e-8 {
			return errors.New("conflicting meter reading")
		}
		if e != nil && e != sql.ErrNoRows {
			return e
		}
		if _, e = tx.Exec("INSERT OR IGNORE INTO intervals VALUES(?,?,?)", icp, ts, r.KWh); e != nil {
			return e
		}
	}
	return tx.Commit()
}

func importCSV(db *sql.DB, icp, path string) error {
	rows, err := readMeterCSV(path)
	if err != nil {
		return err
	}
	return insertReadings(db, icp, rows)
}

func readMeterCSV(path string) ([]Interval, error) {
	f, e := os.Open(path)
	if e != nil {
		return nil, e
	}
	defer f.Close()
	r := csv.NewReader(f)
	h, e := r.Read()
	if e != nil || len(h) != 2 || h[0] != "timestamp" || h[1] != "kwh" {
		return nil, errors.New("expected timestamp,kwh CSV with RFC3339 timestamps")
	}
	var rows []Interval
	for {
		v, e := r.Read()
		if e == io.EOF {
			break
		}
		if e != nil {
			return nil, e
		}
		t, e := time.Parse(time.RFC3339, v[0])
		if e != nil {
			return nil, e
		}
		k, e := strconv.ParseFloat(v[1], 64)
		if e != nil {
			return nil, e
		}
		rows = append(rows, Interval{t, k})
	}
	return rows, nil
}

func importEIEP(db *sql.DB, icp, path string) error {
	data, e := os.ReadFile(path)
	if e != nil {
		return e
	}
	r := eiep.Check(data)
	if len(r.Findings) > 0 {
		j, _ := json.MarshalIndent(r.Findings, "", "  ")
		return fmt.Errorf("EIEP validation failed: %s", j)
	}
	if !strings.HasPrefix(r.Format, "EIEP14A") && !strings.HasPrefix(r.Format, "EIEP13A") {
		return errors.New("unsupported EIEP format")
	}
	if strings.HasPrefix(r.Format, "EIEP13A") {
		rows, err := eiepMeterRows(data, icp)
		if err != nil {
			return err
		}
		if err = insertReadings(db, icp, rows); err != nil {
			return err
		}
		fmt.Printf("Imported %d half-hour consumption records.\n", len(rows))
	}
	p, _ := json.Marshal(r.Plans())
	h := fmt.Sprintf("%x", sha256.Sum256(data))
	_, e = db.Exec("INSERT OR IGNORE INTO tariff_files VALUES(?,?,?,?,?)", h, r.Format, data, time.Now().Format(time.RFC3339), string(p))
	if e != nil {
		return e
	}
	fmt.Printf("Validated and archived %s; %d plans, %d warnings. Convert applicable rates to catalogue before ranking.\n", r.Format, len(r.Plans()), len(r.Warnings))
	return nil
}

func report(db *sql.DB, root string, household Household, w io.Writer) error {
	asOf, _ := day(time.Now().In(nz).Format("2006-01-02"))
	start, end := comparisonWindow(asOf)
	icp := household.ICP
	rows, e := db.Query("SELECT start,end,plan,kwh,gross,paid FROM bills WHERE icp=? ORDER BY start", icp)
	if e != nil {
		return e
	}
	fmt.Fprintln(w, "# Wattsnipe electricity report\n\n## Actual bills (GST inclusive)\n\n| Period | kWh | Cost (before separate credits) | Pack savings |\n|---|---:|---:|---:|")
	var bills []Bill
	for rows.Next() {
		var b Bill
		if e = rows.Scan(&b.Start, &b.End, &b.Plan, &b.KWh, &b.Gross, &b.Paid); e != nil {
			rows.Close()
			return e
		}
		bills = append(bills, b)
		fmt.Fprintf(w, "| %s – %s | %.1f | $%.2f | $%.2f |\n", b.Start, b.End, b.KWh, b.Paid, b.Gross-b.Paid)
	}
	e = rows.Err()
	rows.Close()
	if e != nil {
		return e
	}

	if len(bills) == 0 {
		fmt.Fprintln(w, "\nThere are no matching bills to use as a savings baseline. The comparison can still use actual meter imports.")
		if err := writeObservedComparison(w, db, root, icp, nil, asOf, start, end); err != nil {
			return err
		}
		return writeMarketComparison(w, root, household, nil, start, end)
	}
	if err := writeBillBaseline(w, bills, start, end); err != nil {
		return err
	}
	if err := writeMeterCoverage(w); err != nil {
		return err
	}
	if err := writeAccountLedger(w); err != nil {
		return err
	}
	if err := writeObservedComparison(w, db, root, icp, bills, asOf, start, end); err != nil {
		return err
	}
	if err := writePowershopRatecard(w, root, icp, asOf); err != nil {
		return err
	}
	if err := writeIncomingEvidence(w, root); err != nil {
		return err
	}
	if err := writeQuoteReplies(w, root); err != nil {
		return err
	}
	if err := writeMajorTerms(w, root, asOf); err != nil {
		return err
	}
	if err := writeMarketComparison(w, root, household, bills, start, end); err != nil {
		return err
	}
	fmt.Fprintln(w, "\n## Eligible verified current plans")
	fmt.Fprintln(w, "\nAnnual imported-tariff comparison only; see the recurring monthly ranking above for partial-year actual consumption.")
	rs, e := db.Query("SELECT ts,kwh FROM intervals WHERE icp=? AND ts>=? AND ts<? ORDER BY ts", icp, start.Unix(), end.Unix())
	if e != nil {
		return e
	}
	var readings []Interval
	for rs.Next() {
		var ts int64
		var k float64
		if e = rs.Scan(&ts, &k); e != nil {
			rs.Close()
			return e
		}
		readings = append(readings, Interval{time.Unix(ts, 0), k})
	}
	e = rs.Err()
	rs.Close()
	if e != nil {
		return e
	}
	fmt.Fprintf(w, "\nMeter coverage: %d/%d half-hours (%s to %s inclusive).\n", len(readings), int(end.Sub(start)/(30*time.Minute)), start.Format("2006-01-02"), end.AddDate(0, 0, -1).Format("2006-01-02"))
	// Reconcile meter totals against every available bill in the comparison window.
	for _, b := range bills {
		a, _ := day(b.Start)
		z, _ := day(b.End)
		z = z.AddDate(0, 0, 1)
		if a.Before(start) || z.After(end) {
			continue
		}
		total := 0.0
		count := 0
		for _, r := range readings {
			if !r.At.Before(a) && r.At.Before(z) {
				total += r.KWh
				count++
			}
		}
		if count == int(z.Sub(a)/(30*time.Minute)) && math.Abs(total-b.KWh) > math.Max(1, b.KWh*.01) {
			fmt.Fprintln(w, "\nThe meter readings and bills could not be reconciled, so no ranking is available.")
			return nil
		}
	}
	raw, e := os.ReadFile(filepath.Join(root, "data", "plans.json"))
	if os.IsNotExist(e) {
		raw, e = os.ReadFile(filepath.Join(root, "data", "generated-plans.json"))
	}
	if os.IsNotExist(e) {
		fmt.Fprintln(w, "\nNo verified tariff catalogue. No cheapest provider claimed.")
		return nil
	}
	if e != nil {
		return e
	}
	var plans []Plan
	if e = json.Unmarshal(raw, &plans); e != nil {
		return e
	}
	var quotes []Quote
	for _, p := range plans {
		if e = validatePlan(p, asOf, icp, household.Network); e != nil {
			fmt.Fprintf(w, "\nExcluded %s: %s.\n", p.Name, e)
			continue
		}
		q, e := replay(p, readings, start, end)
		if e != nil {
			fmt.Fprintf(w, "\nExcluded %s: %s.\n", p.Name, e)
			continue
		}
		quotes = append(quotes, q)
	}
	sort.Slice(quotes, func(i, j int) bool { return quotes[i].Cost < quotes[j].Cost })
	if len(quotes) == 0 {
		fmt.Fprintln(w, "\nNo imported plans qualify for the full-year comparison. The monthly comparison still applies.")
		return nil
	}
	fmt.Fprintln(w, "\n| Plan | Ongoing annual | First year |\n|---|---:|---:|")
	for _, q := range quotes {
		fmt.Fprintf(w, "| %s | $%.2f | $%.2f |\n", q.Plan, q.Cost, q.FirstYear)
	}
	fmt.Fprintln(w, "\nRanking covers only verified imported plans; excludes unsupported conditional charges, switching costs and future rate changes.")
	return nil
}

func main() {
	root := os.Getenv("WATTSNIPE_HOME")
	if root == "" {
		h, e := os.UserHomeDir()
		must(e)
		root = filepath.Join(h, "wattsnipe")
	}
	if len(os.Args) > 1 && os.Args[1] == "public-pipeline" {
		if e := publicPipelineCLI(os.Args[2:]); e != nil {
			command := "unknown command"
			if len(os.Args) > 2 {
				command = os.Args[2]
			}
			fmt.Fprintln(os.Stderr, pipelineFailure(command, e))
			os.Exit(1)
		}
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "public-catalogue" {
		must(check(len(os.Args) == 5, "usage: wattsnipe public-catalogue INPUT CONTACTS OUTPUT"))
		must(buildPublicCatalogue(os.Args[2], os.Args[3], os.Args[4]))
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "credentials" {
		must(runCredentials(root, os.Args[2:]))
		return
	}
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "onboarding-mail":
			must(check(len(os.Args) == 3 && os.Args[2] == "--poll", "provide --poll"))
			must(pollOnboardingMail(root))
			return
		case "credit-consent":
			f := flag.NewFlagSet("credit-consent", flag.ContinueOnError)
			manual := f.Bool("manual", false, "match the exact message ID")
			automatic := f.Bool("automatic", false, "use the opted-in automatic policy")
			dryRun := f.Bool("dry-run", false, "preview the reply")
			must(f.Parse(os.Args[2:]))
			must(check(*manual != *automatic && f.NArg() == 0, "provide exactly one of --manual or --automatic"))
			must(runCreditConsent(root, *automatic, *dryRun))
			return
		case "tariff-requests":
			must(tariffRequests(root, os.Stdout, os.Args[2:]))
			return
		case "incoming":
			must(archiveIncoming(root))
			must(archiveQuoteReplies(root))
			return
		case "refresh-powershop-card":
			must(check(len(os.Args) == 3, "provide the ratecard source URL"))
			must(refreshPowershopCard(root, os.Args[2]))
			return
		case "pdf-text":
			must(runPDFText(os.Args[2:]))
			return
		case "check-meter-manifest":
			must(check(len(os.Args) == 3, "provide meter manifest path"))
			var manifest struct{ Frequency, Quality string }
			must(readJSONFile(os.Args[2], &manifest))
			must(check(manifest.Frequency == "THIRTY_MIN_INTERVAL" && manifest.Quality == "ACTUAL only", "fresh actual half-hour export unavailable"))
			return
		}
	}
	if len(os.Args) == 2 && os.Args[1] == "render-html" {
		must(renderReportHTML(root))
		return
	}
	household, e := loadHousehold(root)
	must(e)
	icp := household.ICP
	if len(os.Args) < 2 {
		must(errors.New("usage: wattsnipe bills | import-meter FILE | import-eiep FILE | report"))
	}
	db, e := dbOpen(root)
	must(e)
	defer db.Close()
	switch os.Args[1] {
	case "bills":
		must(importBills(db))
	case "import-meter":
		if len(os.Args) != 3 {
			must(errors.New("provide CSV path"))
		}
		must(importCSV(db, icp, os.Args[2]))
	case "import-eiep":
		if len(os.Args) != 3 {
			must(errors.New("provide EIEP file"))
		}
		must(importEIEP(db, icp, os.Args[2]))
	case "render-html":
		must(renderReportHTML(root))
	case "notify":
		must(notify(root))
	case "convert-tariffs":
		must(convertCatalogue(db, root, icp, household.Network))
	case "report":
		must(report(db, root, household, os.Stdout))
	default:
		must(errors.New("unknown command"))
	}
}

// Import a single consumption register's half-hours from validated EIEP13A.
// Reject ambiguous local DST timestamps and estimated readings.
// Multi-register files need an explicit register aggregation policy to prevent double counting.
func eiepMeterRows(data []byte, icp string) ([]Interval, error) {
	r := csv.NewReader(strings.NewReader(strings.ReplaceAll(strings.ReplaceAll(string(data), "\r\n", "\n"), "\r", "\n")))
	r.FieldsPerRecord = -1
	if _, e := r.Read(); e != nil {
		return nil, e
	}
	var readings []Interval
	reg := ""
	parse := func(s string, loc *time.Location) (time.Time, error) {
		if strings.HasSuffix(s, " 24:00:00") {
			t, e := time.ParseInLocation("02/01/2006", s[:10], loc)
			return t.AddDate(0, 0, 1), e
		}
		t, e := time.ParseInLocation("02/01/2006 15:04:05", s, loc)
		if e != nil {
			return t, e
		}
		if t.In(loc).Format("02/01/2006 15:04:05") != s {
			return t, errors.New("nonexistent DST time; request NZST data")
		}
		if loc == nz && (t.Add(time.Hour).In(loc).Format("02/01/2006 15:04:05") == s || t.Add(-time.Hour).In(loc).Format("02/01/2006 15:04:05") == s) {
			return t, errors.New("ambiguous DST time; request NZST data")
		}
		return t, nil
	}
	for {
		v, e := r.Read()
		if e == io.EOF {
			break
		}
		if e != nil {
			return nil, e
		}
		if len(v) != 14 || !strings.EqualFold(v[0], "DET") {
			return nil, errors.New("invalid consumption row")
		}
		if v[2] != icp || v[3] != "000" {
			continue
		}
		if !strings.EqualFold(v[6], "X") {
			continue
		}
		if !strings.EqualFold(v[11], "RD") {
			return nil, errors.New("estimated meter readings require review")
		}
		key := strings.Join(v[5:9], "|")
		if reg != "" && reg != key {
			return nil, errors.New("multiple registers; review aggregation before import")
		}
		reg = key
		loc := nz
		if strings.EqualFold(v[4], "NZST") {
			loc = time.FixedZone("NZST", 12*3600)
		}
		start, e := parse(v[9], loc)
		if e != nil {
			return nil, e
		}
		end, e := parse(v[10], loc)
		if e != nil {
			return nil, e
		}
		if start.Second() == 1 {
			start = start.Add(-time.Second)
		}
		if end.Sub(start) != 30*time.Minute {
			return nil, errors.New("not a half-hour interval; request half-hour NZST data")
		}
		k, e := strconv.ParseFloat(v[12], 64)
		if e != nil {
			return nil, e
		}
		readings = append(readings, Interval{start, k})
	}
	if len(readings) == 0 {
		return nil, errors.New("no matching actual consumption records")
	}
	return readings, nil
}
