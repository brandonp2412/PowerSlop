package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"
)

type catalogueRevision struct {
	Hash, Sender, Owner, Status, Utility string
	Run                                  time.Time
	Retailers                            []*RawRetailer
}

func catalogueHeader(data []byte) (catalogueRevision, error) {
	var v catalogueRevision
	var run string
	if bytes.HasPrefix(bytes.TrimSpace(data), []byte("{")) {
		var m map[string]any
		if e := json.Unmarshal(data, &m); e != nil {
			return v, e
		}
		v.Sender = field(m, "Sender")
		v.Owner = field(m, "SentOnBehalfOf")
		v.Status = field(m, "FileStatus")
		v.Utility = field(m, "UtilType")
		run = field(m, "RunDateTime")
	} else {
		r := csv.NewReader(bytes.NewReader(data))
		r.FieldsPerRecord = -1
		h, e := r.Read()
		if e != nil || len(h) < 12 {
			return v, errors.New("invalid catalogue header")
		}
		v.Sender, v.Owner, run, v.Utility, v.Status = h[3], h[4], h[6], h[10], h[11]
	}
	var e error
	v.Run, e = time.Parse(time.RFC3339, run)
	if e != nil {
		v.Run, e = time.Parse("2006-01-02T15:04:05-07", run)
	}
	if e != nil || v.Owner == "" || v.Sender == "" || v.Utility != "E" || !strings.Contains("|I|R|X|", "|"+v.Status+"|") {
		return v, errors.New("unsupported catalogue header")
	}
	return v, nil
}

type activeCataloguePlan struct {
	Revision     catalogueRevision
	Retailer     *RawRetailer
	Plan         *RawPlan
	Issue        string
	SourceHashes []string
}

// A partial replacement is identified by the stable TARIFF identifier.
// Definition IDs are file-local. Namespace each file's definitions before
// merging, so changes to a schedule/type cannot silently reprice a retained
// tariff from the older catalogue.
func namespaceRetailer(rt *RawRetailer, p *RawPlan, prefix string) (*RawRetailer, *RawPlan) {
	out := newRetailer(rt.Name)
	key := func(s string) string {
		if s == "" {
			return ""
		}
		return prefix + s
	}
	ids := func(s string) string {
		v := strings.Fields(s)
		for i := range v {
			v[i] = key(v[i])
		}
		return strings.Join(v, " ")
	}
	for k, v := range rt.Attributes {
		out.Attributes[key(k)] = v
	}
	for k, v := range rt.Regions {
		out.Regions[key(k)] = v
	}
	for k, v := range rt.Schedules {
		out.Schedules[key(k)] = v
	}
	for k, v := range rt.Types {
		v.Schedules = ids(v.Schedules)
		v.Attr = ids(v.Attr)
		out.Types[key(k)] = v
	}
	plan := *p
	plan.Attr = ids(p.Attr)
	plan.CustomerAttr = ids(p.CustomerAttr)
	plan.Rates = append([]RawTariff(nil), p.Rates...)
	for i := range plan.Rates {
		r := &plan.Rates[i]
		r.Region = key(r.Region)
		r.Type = key(r.Type)
		r.Attr = ids(r.Attr)
	}
	out.Plans = []*RawPlan{&plan}
	return out, &plan
}
func mergePartial(old activeCataloguePlan, v catalogueRevision, rt *RawRetailer, p *RawPlan) (activeCataloguePlan, error) {
	if old.Issue != "" {
		return old, errors.New("prior catalogue unresolved")
	}
	if len(p.Rates) == 0 || len(old.Plan.Rates) == 0 {
		return old, errors.New("missing tariff identifiers")
	}
	// Plan and customer terms may be changed in a partial file, but such a
	// change is not safely attributable to only the listed tariffs.
	if old.Plan.Name != p.Name || old.Plan.Start != p.Start || old.Plan.End != p.End || old.Plan.Close != p.Close || old.Plan.Low != p.Low || old.Plan.Customer != p.Customer || strings.TrimSpace(old.Plan.Attr) != "" || strings.TrimSpace(old.Plan.CustomerAttr) != "" || strings.TrimSpace(p.Attr) != "" || strings.TrimSpace(p.CustomerAttr) != "" {
		return old, errors.New("partial catalogue changes plan terms or has plan-level attributes")
	}
	a, ap := namespaceRetailer(old.Retailer, old.Plan, "old:")
	b, bp := namespaceRetailer(rt, p, "new:")
	index := map[string]int{}
	for i, r := range ap.Rates {
		if r.ID == "" {
			return old, errors.New("missing prior tariff identifier")
		}
		if _, ok := index[r.ID]; ok {
			return old, errors.New("duplicate prior tariff identifier")
		}
		index[r.ID] = i
	}
	seen := map[string]bool{}
	for _, r := range bp.Rates {
		if r.ID == "" || seen[r.ID] {
			return old, errors.New("missing or duplicate updated tariff identifier")
		}
		seen[r.ID] = true
		if i, ok := index[r.ID]; ok {
			ap.Rates[i] = r
		} else {
			ap.Rates = append(ap.Rates, r)
		}
	}
	for k, x := range b.Attributes {
		a.Attributes[k] = x
	}
	for k, x := range b.Types {
		a.Types[k] = x
	}
	for k, x := range b.Regions {
		a.Regions[k] = x
	}
	for k, x := range b.Schedules {
		a.Schedules[k] = x
	}
	// Hash the complete composite rather than allowing an old per-file review
	// to authorize changed terms; retain all contributing file hashes.
	hashes := append(append([]string(nil), old.SourceHashes...), v.Hash)
	v.Hash = fmt.Sprintf("%x", sha256.Sum256([]byte(strings.Join(hashes, "\n"))))
	return activeCataloguePlan{Revision: v, Retailer: a, Plan: ap, SourceHashes: hashes}, nil
}

// R replaces an entire owner's catalogue; X only changes named tariffs.
func activeCatalogue(revisions []catalogueRevision) []activeCataloguePlan {
	sort.SliceStable(revisions, func(i, j int) bool { return revisions[i].Run.Before(revisions[j].Run) })
	active := map[string]activeCataloguePlan{}
	initialized := map[string]bool{}
	latest := map[string]time.Time{}
	for _, v := range revisions {
		owner := v.Owner + "|" + v.Utility + "|"
		sameTime := latest[owner].Equal(v.Run)
		if v.Status == "R" || v.Status == "I" {
			if !sameTime {
				for k := range active {
					if strings.HasPrefix(k, owner) {
						delete(active, k)
					}
				}
			}
			initialized[owner] = true
		}
		for _, rt := range v.Retailers {
			for _, plan := range rt.Plans {
				key := owner + canonicalRetailer(rt.Name) + "|" + plan.ID
				item := activeCataloguePlan{Revision: v, Retailer: rt, Plan: plan, SourceHashes: []string{v.Hash}}
				old, exists := active[key]
				if v.Status == "X" {
					if !initialized[owner] || !exists {
						item.Issue = "partial tariff replacement has no initial plan"
					} else {
						merged, err := mergePartial(old, v, rt, plan)
						if err != nil {
							item.Issue = "partial tariff replacement withheld: " + err.Error()
						} else {
							item = merged
						}
					}
				}
				if exists && old.Revision.Run.Equal(v.Run) {
					item.Issue = "conflicting simultaneous catalogue versions"
				}
				active[key] = item
			}
		}
		if sameTime {
			for k, x := range active {
				if strings.HasPrefix(k, owner) {
					x.Issue = "conflicting simultaneous catalogue versions"
					active[k] = x
				}
			}
		}
		latest[owner] = v.Run
	}
	keys := make([]string, 0, len(active))
	for k := range active {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	out := make([]activeCataloguePlan, 0, len(keys))
	for _, k := range keys {
		out = append(out, active[k])
	}
	return out
}
