import datetime as dt
import unittest
from decimal import Decimal as D

from providers.powershop_ratecard import (
    BANDS,
    NZ,
    SCHEDULE,
    SECTIONS,
    active_matches,
    complete_days,
    energy_cost,
    parse_card,
)


def fixture():
    rows=["Auckland North And West 1 April 2026",
          "Rates include government levies and GST. Powershop Classic Get Shifty",
          "Special rates are the rates you effectively pay if you buy your monthly Staying Power and all the monthly Specials",
          "standard 20% Staying Power discount"]
    for s in SECTIONS:
        rows.extend([s,"Daily charge (cents per day) 300.00",
                     "Rate (cents per kWh) Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec"])
        for conn in ("Uncontrolled","Controlled"):
            for band in BANDS:
                values=["40.00" if band=="Peak" else "20.00"]*13
                rows.append(f"{conn} connections - {band} "+" ".join(values))
    return "\n".join(rows)

class TestRatecard(unittest.TestCase):
    def test_all_months_and_cents(self):
        card=parse_card(fixture())
        p=card["plans"]["Standard User, Standard Power Rates"]
        self.assertEqual(p["daily"],3)
        self.assertEqual(p["rates"]["Peak"],[.4]*12)
        self.assertEqual(p["rates"]["Off Peak"],[.2]*12)
        self.assertEqual(card["specialDiscountAssumption"],20)
    def test_reject_bad_columns_tax_and_register_split(self):
        for bad in (fixture().replace("government levies and GST","GST"),
                    fixture().replace("Jan Feb Mar","Feb Jan Mar"),
                    fixture().replace("Controlled connections - Peak 40.00","Controlled connections - Peak 45.00",1)):
            with self.assertRaises(ValueError):parse_card(bad)
    def test_dst_complete_day(self):
        for date,hours in [(dt.date(2026,4,5),25),(dt.date(2026,9,27),23)]:
            a=dt.datetime.combine(date,dt.time(),NZ).astimezone(dt.UTC)
            rows={a+dt.timedelta(minutes=30*i):D(1) for i in range(hours*2)}
            self.assertEqual(len(complete_days(rows)[date]),hours*2)
            rows.pop(a)
            self.assertNotIn(date,complete_days(rows))
    def test_peak_boundaries_and_weekend(self):
        p=parse_card(fixture())["plans"]["Standard User, Standard Power Rates"]
        local=lambda day,h,m:dt.datetime(2026,7,day,h,m,tzinfo=NZ)
        rows=[(local(6,6,30),D(1)),(local(6,7,0),D(1)),
              (local(6,11,0),D(1)),(local(6,17,0),D(1)),
              (local(6,21,0),D(1)),(local(11,8,0),D(1))]
        self.assertEqual(energy_cost(p,rows),D("1.6"))
    def test_wrong_icp_and_network(self):
        card=parse_card(fixture())
        household={"CurrentRetailer":"Powershop","ICP":"TEST"}
        point={"marketIdentifier":"TEST","networkHistory":{"edges":[{"node":{"distributor":{"code":"UNET"}}}]},
               "activeAgreement":{"displayName":"Get Shifty Standard","validFrom":card["effective"],"validTo":None,
                "rates":[{"bandCategory":"STANDING_CHARGE","formattedRateIncludingTax":"$3.00"}],
                "timeOfUseSchemes":[{"timeslots":[{"weekdays":wd,"weekends":we,"activeFrom":a,"activeTo":z,"timeslot":s,"season":{"name":"All year"},"saturdays":False,"sundays":False} for wd,we,a,z,s in SCHEDULE]}]}}
        h={"propertyMatchedByICP":True,"agreements":[point]}
        self.assertTrue(active_matches(h,household,card))
        self.assertFalse(active_matches(h,{**household,"ICP":"OTHER"},card))
        point["networkHistory"]["edges"][0]["node"]["distributor"]["code"]="OTHER"
        self.assertFalse(active_matches(h,household,card))

if __name__=="__main__":unittest.main()
