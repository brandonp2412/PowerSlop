package main

import (
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/lightswitchnz/eiep-validate/eiep"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

type Candidate struct {
	Plan         Plan
	Issues       []string
	SourceHashes []string
}

type TariffType struct{ Kind, Unit, Flow, Register, Schedules, Attr string }

type TariffRegion struct{ Networks [][]string }

type RawSchedule struct{ DST, Start, End, Days, Months string }

type RawAttribute struct{ Code, Date, Number, Text, Description string }

type RawTariff struct{ Region, Type, Rate, Attr, ID string }

type RawPlan struct {
	ID, Name, Start, End, Close, Low, Attr, Customer, CustomerAttr string
	Rates                                                          []RawTariff
}

type RawRetailer struct {
	Name       string
	Types      map[string]TariffType
	Regions    map[string]*TariffRegion
	Schedules  map[string]RawSchedule
	Attributes map[string]RawAttribute
	Plans      []*RawPlan
}

type Review struct {
	Hash, Retailer, PlanID, ICP, Network, NetworkCode, PriceCategory, NSP, LossCategory, Register, VerifiedOn, ValidFrom string
	GSTInclusive, GSTExclusive, EligibilityConfirmed, TermsReviewed                                                      bool
}

func newRetailer(name string) *RawRetailer {
	return &RawRetailer{Name: name, Types: map[string]TariffType{}, Regions: map[string]*TariffRegion{}, Schedules: map[string]RawSchedule{}, Attributes: map[string]RawAttribute{}}
}

func readTariffs(data []byte) ([]*RawRetailer, error) {
	if len(eiep.Check(data).Findings) > 0 {
		return nil, errors.New("invalid EIEP file")
	}
	return parseTariffs(data)
}

// The public catalogue also allows two faults in Mercury's file: register lists
// where a known content code has no hours, and "fixed" charges priced per kWh
// (the builder skips those). Anything else rejects the file.
func readPublicTariffs(data []byte) ([]*RawRetailer, error) {
	findings := eiep.Check(data).Findings
	for _, finding := range findings {
		if finding.Code != "bad_rcc_poa" && finding.Code != "fixed_energy" {
			return nil, errors.New("invalid EIEP file")
		}
	}
	retailers, e := parseTariffs(data)
	if e != nil || len(findings) == 0 {
		return retailers, e
	}
	for _, rt := range retailers {
		for _, typ := range rt.Types {
			for _, token := range strings.Fields(typ.Register) {
				if !publicEnum(token, publicCodes["register"]...) && !publicEnum(strings.TrimSuffix(token, "-0"), publicCodes["register_content"]...) {
					return nil, errors.New("invalid EIEP register")
				}
			}
		}
	}
	return retailers, nil
}

func parseTariffs(data []byte) ([]*RawRetailer, error) {
	if strings.HasPrefix(strings.TrimSpace(string(data)), "{") {
		return readJSONTariffs(data)
	}
	r := csv.NewReader(strings.NewReader(strings.ReplaceAll(strings.ReplaceAll(string(data), "\r\n", "\n"), "\r", "\n")))
	r.FieldsPerRecord = -1
	rows, e := r.ReadAll()
	if e != nil {
		return nil, e
	}
	if len(rows) < 2 || rows[0][1] != "PRCSCHD" {
		return nil, errors.New("not EIEP14A")
	}
	var out []*RawRetailer
	var rt *RawRetailer
	var rg *TariffRegion
	var p *RawPlan
	customer, ca := "", ""
	for _, v := range rows[1:] {
		if len(v) < 9 {
			padded := make([]string, 9)
			copy(padded, v)
			v = padded
		}
		switch strings.ToUpper(v[0]) {
		case "RETAILER":
			rt = newRetailer(v[3])
			out = append(out, rt)
			rg = nil
			p = nil
			customer = ""
			ca = ""
		case "ATTRIBUTE":
			rt.Attributes[v[1]] = RawAttribute{v[2], v[3], v[4], v[5], v[6]}
		case "SCHEDULE":
			rt.Schedules[v[1]] = RawSchedule{v[2], v[3], v[4], v[5], v[6]}
		case "TARIFFTYPE":
			rt.Types[v[1]] = TariffType{v[3], v[4], v[5], v[6], v[7], v[8]}
		case "TARIFFREGION":
			rg = &TariffRegion{}
			rt.Regions[v[1]] = rg
		case "NETWORK":
			n := make([]string, 4)
			copy(n, v[1:])
			rg.Networks = append(rg.Networks, n)
		case "CUSTOMER":
			customer, ca = v[1], v[2]
		case "PLAN":
			p = &RawPlan{ID: v[1], Name: v[2], Start: v[3], End: v[4], Close: v[5], Low: v[6], Attr: v[7], Customer: customer, CustomerAttr: ca}
			rt.Plans = append(rt.Plans, p)
		case "TARIFF":
			p.Rates = append(p.Rates, RawTariff{Region: v[2], Type: v[3], Rate: v[4], Attr: v[5], ID: v[1]})
		default:
			return nil, fmt.Errorf("unhandled record %s", v[0])
		}
	}
	return out, nil
}

func jsText(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case json.Number:
		return string(x)
	case []any:
		a := []string{}
		for _, i := range x {
			a = append(a, jsText(i))
		}
		return strings.Join(a, " ")
	}
	return ""
}

func jsObj(v any) map[string]any { x, _ := v.(map[string]any); return x }

func jsArray(v any) []any { x, _ := v.([]any); return x }

func field(m map[string]any, k string) string { return jsText(m[k]) }

func alias(m map[string]any, a, b string) string {
	if s := field(m, a); s != "" {
		return s
	}
	return field(m, b)
}

func readJSONTariffs(data []byte) ([]*RawRetailer, error) {
	d := json.NewDecoder(strings.NewReader(string(data)))
	d.UseNumber()
	var doc map[string]any
	if e := d.Decode(&doc); e != nil {
		return nil, e
	}
	if field(doc, "FileType") != "PRCSCHD" {
		return nil, errors.New("not EIEP14A JSON")
	}
	var out []*RawRetailer
	for _, r := range jsArray(doc["Retailers"]) {
		m := jsObj(r)
		rt := newRetailer(field(m, "RetailerBrandName"))
		out = append(out, rt)
		for _, v := range jsArray(m["Attributes"]) {
			a := jsObj(v)
			rt.Attributes[field(a, "AttributeId")] = RawAttribute{field(a, "Attribute"), field(a, "DateValue"), field(a, "NumValue"), field(a, "TextValue"), field(a, "Description")}
		}
		for _, v := range jsArray(m["Schedules"]) {
			a := jsObj(v)
			rt.Schedules[field(a, "ScheduleId")] = RawSchedule{field(a, "DaylightSavings"), field(a, "StartTime"), field(a, "EndTime"), field(a, "DayType"), field(a, "Month")}
		}
		for _, v := range jsArray(m["TariffTypes"]) {
			a := jsObj(v)
			register := field(a, "RCC-POA")
			if rs := jsArray(a["RCC-POA"]); len(rs) > 0 {
				var pairs []string
				for _, x := range rs {
					if pair := jsArray(x); len(pair) == 2 {
						pairs = append(pairs, jsText(pair[0])+"-"+jsText(pair[1]))
					} else {
						pairs = append(pairs, jsText(x))
					}
				}
				register = strings.Join(pairs, " ")
			}
			rt.Types[field(a, "TariffTypeId")] = TariffType{field(a, "FixedVariable"), field(a, "Unit"), field(a, "FlowDirection"), register, field(a, "ScheduleIds"), field(a, "AttributeIds")}
		}
		for _, v := range jsArray(m["TariffRegions"]) {
			a := jsObj(v)
			rg := &TariffRegion{}
			for _, n := range jsArray(a["Networks"]) {
				x := jsObj(n)
				rg.Networks = append(rg.Networks, []string{field(x, "Network"), field(x, "NSP"), field(x, "DistributorPriceCategory"), field(x, "DistributorLossCategory")})
			}
			rt.Regions[field(a, "TariffRegionId")] = rg
		}
		for _, v := range jsArray(m["CustomerGroups"]) {
			a := jsObj(v)
			for _, x := range jsArray(a["Plans"]) {
				q := jsObj(x)
				p := &RawPlan{ID: alias(q, "PlanId", "Plan"), Name: field(q, "Description"), Start: field(q, "StartDate"), End: field(q, "EndDate"), Close: field(q, "CloseDate"), Low: field(q, "LowFixedCharge"), Attr: field(q, "AttributeIds"), Customer: field(a, "CustomerGroup"), CustomerAttr: field(a, "AttributeIds")}
				rt.Plans = append(rt.Plans, p)
				for _, v := range jsArray(q["Tariffs"]) {
					t := jsObj(v)
					p.Rates = append(p.Rates, RawTariff{Region: alias(t, "TariffRegionId", "TariffRegion"), Type: alias(t, "TariffTypeId", "TariffType"), Rate: field(t, "Rate"), Attr: field(t, "AttributeIds"), ID: field(t, "Tariff")})
				}
			}
		}
	}
	return out, nil
}

func tokenHas(s, v string) bool {
	for _, a := range strings.Fields(s) {
		if a == v {
			return true
		}
	}
	return false
}

func clock(s string, def int) (int, error) {
	if s == "" {
		return def, nil
	}
	p := strings.Split(s, ":")
	if len(p) != 2 {
		return 0, errors.New("invalid schedule time")
	}
	h, e := strconv.Atoi(p[0])
	if e != nil {
		return 0, e
	}
	m, e := strconv.Atoi(p[1])
	if e != nil || h < 0 || h > 24 || m < 0 || m > 59 || h == 24 && m != 0 {
		return 0, errors.New("invalid clock")
	}
	return h*60 + m, nil
}

func mapSet(s string, names []string, offset int) ([]int, error) {
	if s == "" || s == "ANY" {
		return nil, nil
	}
	var a []int
	for _, x := range strings.Fields(s) {
		i := 0
		for i < len(names) && names[i] != x {
			i++
		}
		if i == len(names) {
			return nil, errors.New("unsupported schedule day/month: " + x)
		}
		a = append(a, i+offset)
	}
	return a, nil
}

func candidate(rt *RawRetailer, p *RawPlan, r Review, asOf string) Candidate {
	q := Plan{ID: p.ID, Retailer: rt.Name, Name: p.Name, Network: r.Network, ICP: r.ICP, Source: "EIEP14A SHA256 " + r.Hash, VerifiedOn: r.VerifiedOn, ValidFrom: p.Start, ValidUntil: p.End, GSTInclusive: true, EligibilityConfirmed: true}
	var issues []string
	bad := func(s string) { issues = append(issues, s) }
	if q.ValidFrom == "" {
		q.ValidFrom = r.ValidFrom
	}
	if q.ValidFrom == "" || q.ValidFrom > asOf || p.End != "" && p.End < asOf || p.Close != "" && p.Close <= asOf {
		bad("plan dates not verified or closed")
	}
	if r.ICP == "" || r.Network == "" || r.NetworkCode == "" || r.Register == "" {
		bad("missing property/network/register mapping")
	}
	if r.GSTInclusive == r.GSTExclusive {
		bad("GST basis not confirmed")
	}
	multiplier := 1.0
	if r.GSTExclusive {
		multiplier = 1.15
	}
	monetary := map[string]RawAttribute{}
	attrs := func(ids string, planLevel bool) bool {
		valid := true
		dates := map[string]string{}
		for _, id := range strings.Fields(ids) {
			a, ok := rt.Attributes[id]
			if !ok {
				bad("missing attribute " + id)
				valid = false
				continue
			}
			if a.Code == "TARIFF_START_DATE" || a.Code == "TARIFF_END_DATE" || a.Code == "TARIFF_CLOSE_DATE" {
				if prior, exists := dates[a.Code]; exists && prior != a.Date {
					bad("conflicting dates for " + a.Code)
					valid = false
				}
				dates[a.Code] = a.Date
			}
			switch a.Code {
			case "TARIFF_START_DATE":
				if a.Date > asOf {
					valid = false
				}
			case "TARIFF_END_DATE", "TARIFF_CLOSE_DATE":
				if a.Date < asOf {
					valid = false
				}
			case "URL", "TERMS_AND_CONDITIONS", "ANZSIC":
			case "DISCOUNT_PROMPT_PAYMENT", "DISCOUNT_PAYMENT_RETAILER_INITIATED", "DISCOUNT_GAS":
				// Deduct conditional discounts only when there is evidence of eligibility.
			case "CREDIT_CHECK":
				// A routine account check is not a price or a supply exclusion.
			case "EXIT_FEE", "SIGNON_FEE", "SIGNON_BONUS", "FIXED_TERM_DATE":
				if !planLevel {
					bad("ambiguous tariff-level monetary attribute " + a.Code)
					continue
				}
				if prior, exists := monetary[a.Code]; exists && prior != a {
					bad("conflicting monetary attribute " + a.Code)
					continue
				}
				monetary[a.Code] = a
				if a.Code == "FIXED_TERM_DATE" {
					if _, err := day(a.Date); err != nil {
						bad("invalid fixed term date")
					} else {
						q.FixedTermUntil = a.Date
					}
					continue
				}
				v, err := strconv.ParseFloat(a.Number, 64)
				if err != nil || !validMarketAmount(v) || (a.Text != "$" && a.Text != "NZD") {
					bad("unverified monetary amount or currency for " + a.Code)
					continue
				}
				switch a.Code {
				case "EXIT_FEE":
					q.ExitFee = v * multiplier
				case "SIGNON_FEE":
					q.SetupFee = v * multiplier
				case "SIGNON_BONUS":
					// The published bonus may have qualification or clawback terms.
					// Do not count it without source-specific review.
					if !r.TermsReviewed {
						bad("sign-on bonus conditions unverified")
					} else {
						q.FirstYearCredit = v * multiplier
					}
				}
			default:
				bad("unsupported attribute " + a.Code)
			}
		}
		if valid {
			if start := dates["TARIFF_START_DATE"]; start > q.ValidFrom {
				q.ValidFrom = start
			}
			for _, code := range []string{"TARIFF_END_DATE", "TARIFF_CLOSE_DATE"} {
				if end := dates[code]; end != "" && (q.ValidUntil == "" || end < q.ValidUntil) {
					q.ValidUntil = end
				}
			}
		}
		return valid
	}
	if !attrs(p.Attr+" "+p.CustomerAttr, true) {
		bad("inactive plan attributes")
	}
	fixed := 0
	variable := 0
	activeTypes := map[string]bool{}
	for _, t := range p.Rates {
		if t.Region != "" {
			rg := rt.Regions[t.Region]
			if rg == nil {
				bad("missing region")
				continue
			}
			match, unknown := false, false
			for _, n := range rg.Networks {
				if len(n) != 4 || n[0] != r.NetworkCode {
					continue
				}
				values := []string{r.NSP, r.PriceCategory, r.LossCategory}
				mismatch, missing := false, false
				for i, value := range values {
					allowed := n[i+1]
					if allowed == "" {
						continue
					}
					if value == "" {
						missing = true
						continue
					}
					if !tokenHas(allowed, value) {
						mismatch = true
						break
					}
				}
				if mismatch {
					continue
				}
				if missing {
					unknown = true
					continue
				}
				match = true
			}
			if !match && unknown {
				bad("distributor NSP, price category or loss category requires review")
			}
			if !match {
				continue
			}
		}
		ty, ok := rt.Types[t.Type]
		if !ok {
			bad("missing tariff type")
			continue
		}
		if !attrs(t.Attr+" "+ty.Attr, false) {
			continue
		}
		if ty.Flow == "I" {
			bad("export tariff not supported")
			continue
		}
		if ty.Flow != "X" && ty.Flow != "B" && ty.Flow != "" {
			bad("unknown flow")
			continue
		}
		if ty.Register != "" && !tokenHas(ty.Register, r.Register) {
			bad("register-specific tariff needs review")
			continue
		}
		rate, e := strconv.ParseFloat(t.Rate, 64)
		if e != nil || !finite(rate) || rate < 0 {
			bad("invalid rate")
			continue
		}
		if activeTypes[t.Type] {
			bad("multiple active rates for tariff type " + t.Type)
			continue
		}
		activeTypes[t.Type] = true
		rate *= multiplier
		switch {
		case ty.Kind == "F" && strings.EqualFold(ty.Unit, "Day") && ty.Schedules == "":
			fixed++
			q.Daily += rate
		case ty.Kind == "V" && strings.EqualFold(ty.Unit, "kWh"):
			variable++
			if ty.Schedules == "" {
				v := rate
				if q.Flat != nil {
					bad("multiple flat rates")
				}
				q.Flat = &v
				continue
			}
			for _, sid := range strings.Fields(ty.Schedules) {
				s, ok := rt.Schedules[sid]
				if !ok {
					bad("missing schedule")
					continue
				}
				if s.DST != "1" && s.DST != "" {
					bad("fixed NZST tariff schedule not supported")
					continue
				}
				a, e := clock(s.Start, 0)
				z, f := clock(s.End, 1440)
				if e != nil || f != nil || a >= z || a%30 != 0 || z%30 != 0 {
					bad("unsupported schedule boundaries")
					continue
				}
				var days []int
				switch s.Days {
				case "WD":
					days = []int{1, 2, 3, 4, 5}
				case "WE":
					days = []int{0, 6}
				default:
					days, e = mapSet(s.Days, []string{"SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"}, 0)
				}
				months, f := mapSet(s.Months, []string{"JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"}, 1)
				if e != nil || f != nil {
					bad("unsupported holiday/day/month schedule")
					continue
				}
				q.Bands = append(q.Bands, Band{days, months, a, z, rate})
			}
		default:
			bad("unsupported tariff type " + ty.Kind + "/" + ty.Unit)
		}
	}
	if fixed == 0 || variable == 0 {
		bad("missing applicable daily or consumption rate")
	}
	if q.Flat != nil && len(q.Bands) > 0 {
		bad("mixed flat and scheduled rates")
	}
	if q.Flat == nil && len(q.Bands) > 0 {
		for m := 1; m <= 12; m++ {
			for d := 0; d < 7; d++ {
				for t := 0; t < 1440; t += 30 {
					n := 0
					for _, b := range q.Bands {
						if contains(b.Days, d) && contains(b.Months, m) && t >= b.Start && t < b.End {
							n++
						}
					}
					if n != 1 {
						bad("tariff bands overlap or leave gaps")
						goto done
					}
				}
			}
		}
	}
done:
	if len(issues) > 0 {
		q.EligibilityConfirmed = false
		q.Excluded = true
	}
	return Candidate{Plan: q, Issues: issues}
}

func convertCatalogue(db *sql.DB, root, icp, network string) error {
	reviewPath := filepath.Join(root, "data", "tariff-reviews.json")
	var reviews []Review
	if b, e := os.ReadFile(reviewPath); e == nil {
		if e = json.Unmarshal(b, &reviews); e != nil {
			return e
		}
	} else if !os.IsNotExist(e) {
		return e
	}
	rows, e := db.Query("SELECT hash,content FROM tariff_files WHERE format LIKE 'EIEP14A%' ORDER BY imported,hash")
	if e != nil {
		return e
	}
	defer rows.Close()
	var candidates []Candidate
	var plans []Plan
	asOf := time.Now().In(nz).Format("2006-01-02")
	var revisions []catalogueRevision
	for rows.Next() {
		var hash string
		var data []byte
		if e = rows.Scan(&hash, &data); e != nil {
			return e
		}
		rs, err := readTariffs(data)
		if err != nil {
			return fmt.Errorf("archived tariff %s invalid: %w", hash, err)
		}
		v, err := catalogueHeader(data)
		if err != nil {
			return fmt.Errorf("archived tariff %s header: %w", hash, err)
		}
		v.Hash = hash
		v.Retailers = rs
		if v.Run.After(time.Now()) {
			return fmt.Errorf("catalogue %s has future run time", hash)
		}
		revisions = append(revisions, v)
	}
	if e = rows.Err(); e != nil {
		return e
	}
	for _, item := range activeCatalogue(revisions) {
		rt, p, hash := item.Retailer, item.Plan, item.Revision.Hash
		r := Review{Hash: hash, ICP: icp, Network: network}
		for _, x := range reviews {
			if x.Retailer == rt.Name && x.PlanID == p.ID && x.ICP == icp {
				r = x
				r.Network = network
				r.Hash = hash
				if x.Hash != hash {
					r.TermsReviewed = false
				}
				r.VerifiedOn = item.Revision.Run.In(nz).Format("2006-01-02")
				if x.Hash == hash {
					break
				}
			}
		}
		c := candidate(rt, p, r, asOf)
		c.SourceHashes = append([]string(nil), item.SourceHashes...)
		if item.Issue != "" {
			c.Issues = append(c.Issues, item.Issue)
			c.Plan.EligibilityConfirmed = false
			c.Plan.Excluded = true
		}
		candidates = append(candidates, c)
		if len(c.Issues) == 0 {
			plans = append(plans, c.Plan)
		}
	}
	sort.Slice(plans, func(i, j int) bool { return plans[i].Retailer+plans[i].ID < plans[j].Retailer+plans[j].ID })
	for name, v := range map[string]any{"tariff-candidates.json": candidates, "generated-plans.json": plans} {
		b, e := json.MarshalIndent(v, "", "  ")
		if e != nil {
			return e
		}
		path := filepath.Join(root, "data", name)
		if e = os.WriteFile(path+".tmp", b, 0600); e != nil {
			return e
		}
		if e = os.Rename(path+".tmp", path); e != nil {
			return e
		}
	}
	fmt.Printf("Tariff candidates: %d; comparable plans: %d\n", len(candidates), len(plans))
	return nil
}
