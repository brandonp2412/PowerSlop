package main

import (
	"fmt"
	"net/mail"
	"strings"
	"testing"
)

func TestRatesAreDatedByTheirOwnAttributes(t *testing.T) {
	rt := newRetailer("A")
	rt.Attributes["jan"] = RawAttribute{Code: "TARIFF_START_DATE", Date: "2026-01-01"}
	rt.Attributes["apr"] = RawAttribute{Code: "TARIFF_START_DATE", Date: "2026-04-01"}
	rate := func(attr string) RawTariff { return RawTariff{Region: "r", Type: "t", Attr: attr} }
	got := publicRateWindows(rt, &RawPlan{Rates: []RawTariff{rate("jan"), rate("apr"), rate("jan apr")}})
	want := []rateWindow{{"2026-01-01", "2026-03-31"}, {"2026-04-01", ""}, {}}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("rate %d: got %v want %v", i, got[i], want[i])
		}
	}
}

func TestElectricKiwiCSVAppliesPublishedHours(t *testing.T) {
	data := []byte(`"id_ek_pricing_plan","pricing_plan_name","pricing_plan_desc","low_user","start_date","close_date","fixed_charges_value","variable_charge_flat","variable_charge_peak","variable_charge_off_peak","variable_charge_off_peak_shoulder","variable_charge_off_peak_night"
"1","E - VECT - ARHSU - UN","Everyday","N","2026-08-12","","1.8","","0.4","0.4","",""
"2","MM - VECT - ARHSU - UN","MoveMaster","N","2026-08-19","","2.1","","0.4","","0.3","0.1"
"3","SS - VECT - ARHSU - UN","Sunday Saver All Inclusive Residential (Standard User)","N","2026-06-02","","2.7","","0.3","0.27","",""
"4","SH - VECT - ARHSU - UN","Half Price","N","2026-06-02","","2.7","","0.3","0.27","",""
"5","E - VECT - ABSH - UN","Everyday General","N","2026-07-14","","3.2","","0.2","0.2","",""
`)
	r, e := readTariffRevision(data)
	if e != nil || len(r.Retailers[0].Plans) != 3 || r.Run.Format("2006-01-02") != "2026-08-19" {
		t.Fatalf("%v %+v", e, r)
	}
	rt := r.Retailers[0]
	if name, ok := publicPlanName(rt.Plans[2].Name); !ok {
		t.Fatal("unpublishable name", name)
	}
	// Every half hour of the week has exactly one price in each timed plan.
	for _, p := range rt.Plans[1:] {
		covered := map[string]int{}
		for _, tr := range p.Rates {
			for _, id := range strings.Fields(rt.Types[tr.Type].Schedules) {
				s := rt.Schedules[id]
				from, _ := clock(s.Start, 0)
				to, _ := clock(s.End, 1440)
				days := publicDayTypes(s.Days)
				if days == "" {
					days = "MON TUE WED THU FRI SAT SUN"
				}
				for _, day := range strings.Fields(days) {
					for m := from; m < to; m += 30 {
						covered[fmt.Sprint(day, m)]++
					}
				}
			}
		}
		if len(covered) != 336 {
			t.Fatal(p.Name, len(covered))
		}
		for slot, n := range covered {
			if n != 1 {
				t.Fatal(p.Name, slot, n)
			}
		}
	}
}

func TestLocalRepliesNeedAVerifiedRetailerSender(t *testing.T) {
	contacts := []mailboxContact{{Retailer: "Mercury", Email: "service@mercury.co.nz"}}
	read := func(auth string) int {
		m, e := mail.ReadMessage(strings.NewReader("Authentication-Results: example.nz; " + auth + "\r\nFrom: x@mercury.co.nz\r\nTo: me@example.nz\r\nSubject: EIEP14A\r\n\r\n"))
		if e != nil {
			t.Fatal(e)
		}
		i, _ := localReplyContact(m, "me@example.nz", contacts)
		return i
	}
	if read("dkim=pass header.d=mercury.co.nz;") != 0 || read("dkim=fail header.d=mercury.co.nz;") != -1 {
		t.Fatal("sender verification")
	}
}

func TestDiscountedAndLargeSupplyRatesAreRecognised(t *testing.T) {
	rt := newRetailer("A")
	rt.Types["v"] = TariffType{Kind: "V", Flow: "X"}
	rt.Attributes["special"] = RawAttribute{Code: "DISCOUNT_OTHER"}
	rt.Attributes["big"] = RawAttribute{Code: "KVA_MIN", Number: "30"}
	plan := &RawPlan{Rates: []RawTariff{{Type: "v"}, {Type: "v", Attr: "special"}}}
	if !publicHasDiscountOption(rt, plan) || publicHasDiscountOption(rt, &RawPlan{Rates: plan.Rates[1:]}) {
		t.Fatal("discount option")
	}
	if !publicBeyondHousehold(rt, RawTariff{Attr: "big"}) || publicBeyondHousehold(rt, plan.Rates[0]) {
		t.Fatal("supply size")
	}
}
