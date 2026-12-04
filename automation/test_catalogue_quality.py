import sqlite3
import unittest
from catalogue_quality import quality

class QualityTests(unittest.TestCase):
    def test_import_pair_and_ancillary_evidence_are_different(self):
        with sqlite3.connect(":memory:") as db:
            db.executescript("create table website_sources(source_id,retailer,scope,status,checked_on,last_verified); create table website_rates(source_id,plan,component,unit,amount,gst,start,end,days); create table tariff_rates(retailer,plan_key,network,kind,unit,flow);")
            db.executemany("insert into website_sources values(?,?,?,?,?,?)", [
                ("a","Hanergy","regional-list-rate","verified-components","2026-12-04","2026-12-04"),
                ("b","Power Edge","ancillary-fees","verified-components","2026-12-04","2026-12-04"),
                ("c","Toast Electric","other-networks","verified-components","2026-12-04","2026-12-04"),
            ])
            for sid,comp,unit in [("a","Daily charge","day"),("a","Anytime including levy","kWh"),("b","Export credit","kWh"),("c","Daily charge","day"),("c","Anytime usage","kWh")]:
                db.execute("insert into website_rates values(?,?,?,?,?,?,?,?,?)",(sid,"plan",comp,unit,0.2,"inclusive",None,None,""))
            result=quality(db)
            self.assertEqual(result["withEvidence"],3)
            self.assertEqual(result["withImportPricePairs"],1)
            self.assertIn("Power Edge",result["otherEvidenceOnly"])
            self.assertIn("Toast Electric",result["otherEvidenceOnly"])
