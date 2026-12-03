package main

import (
	"testing"
	"time"
)

func TestCatalogueReplacement(t *testing.T) {
	mk := func(status string, offset int, ids ...string) catalogueRevision {
		r := newRetailer("Test")
		for _, id := range ids {
			r.Plans = append(r.Plans, &RawPlan{ID: id})
		}
		return catalogueRevision{Owner: "TEST", Utility: "E", Status: status, Run: time.Unix(int64(offset), 0), Retailers: []*RawRetailer{r}}
	}
	a := mk("I", 1, "a", "b")
	x := mk("X", 2, "a")
	got := activeCatalogue([]catalogueRevision{x, a})
	if len(got) != 2 || got[0].Issue == "" || got[1].Issue != "" {
		t.Fatal(got)
	}
	got = activeCatalogue([]catalogueRevision{a, x, mk("R", 3, "c")})
	if len(got) != 1 || got[0].Plan.ID != "c" || got[0].Issue != "" {
		t.Fatal(got)
	}
	got = activeCatalogue([]catalogueRevision{a, mk("R", 1, "c")})
	for _, v := range got {
		if v.Issue == "" {
			t.Fatal("simultaneous conflict accepted")
		}
	}
	v, e := catalogueHeader(fixtureTariff())
	if e != nil || v.Status != "I" || v.Owner != "ASRL" {
		t.Fatal(v, e)
	}
}

func TestCataloguePartialMergesIdentifiedTariffs(t *testing.T) {
	rt, e := readTariffs(fixtureTariff())
	if e != nil {
		t.Fatal(e)
	}
	base, e := catalogueHeader(fixtureTariff())
	if e != nil {
		t.Fatal(e)
	}
	base.Hash = "first"
	base.Retailers = rt
	patch, e := readTariffs(fixtureTariff())
	if e != nil {
		t.Fatal(e)
	}
	patch[0].Plans[0].Rates = patch[0].Plans[0].Rates[1:]
	patch[0].Plans[0].Rates[0].Rate = "0.3"
	x := base
	x.Hash = "second"
	x.Status = "X"
	x.Run = x.Run.Add(time.Hour)
	x.Retailers = patch
	items := activeCatalogue([]catalogueRevision{x, base})
	if len(items) != 1 || items[0].Issue != "" || len(items[0].SourceHashes) != 2 || items[0].Revision.Hash == base.Hash {
		t.Fatal(items)
	}
	item := items[0]
	r := approvedReview()
	r.Hash = item.Revision.Hash
	c := candidate(item.Retailer, item.Plan, r, "2026-12-02")
	if len(c.Issues) != 0 || c.Plan.Flat == nil || *c.Plan.Flat < .3449 || *c.Plan.Flat > .3451 || c.Plan.Daily < 2.299 || c.Plan.Daily > 2.301 {
		t.Fatal(c)
	}
}
