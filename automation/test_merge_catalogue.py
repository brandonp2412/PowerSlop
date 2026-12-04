import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from merge_catalogue import SOURCES, merge, normalized_scrape
from verify_public import TABLES, verify

class CatalogueHistoryTests(unittest.TestCase):
    def test_merge_retains_and_deduplicates(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            email = root / "email.sqlite"
            contacts = json.loads((Path(__file__).parent / "tariff-contacts.json").read_text())
            with sqlite3.connect(email) as db:
                for table, columns in TABLES.items():
                    db.execute(f"create table {table} ({','.join(columns)})")
                db.executemany("insert into providers values(?,?,?,?)", [(c['retailer'],'awaiting-valid-data','',0) for c in contacts])
            scrape = root / 'web.json'
            fact = dict(plan='standard anytime',component='Daily charge',unit='day',amount=2.5,gst='exclusive',start=None,end=None,days='')
            def write(amount):
                fact['amount'] = amount
                scrape.write_text(json.dumps([dict(id=s,status='verified-components' if s=='telnet' and amount is not None else 'source-unavailable-or-changed',facts=[fact] if s=='telnet' and amount is not None else []) for s in SOURCES]))
            prev = root / 'missing.sqlite'
            for i, amount in enumerate([2.5,2.5,2.6,None,2.5]):
                write(amount)
                out = root / f'{i}.sqlite'
                merge(email,scrape,prev,out)
                verify(out)
                with sqlite3.connect(out) as db:
                    self.assertEqual(db.execute('select count(*) from revisions').fetchone()[0], [1,1,2,2,3][i])
                    self.assertEqual(db.execute('select count(*) from historical_facts').fetchone()[0], [1,1,2,2,2][i])
                    self.assertEqual(db.execute('select amount from website_rates').fetchone()[0], [2.5,2.5,2.6,2.6,2.5][i])
                prev = out
            write(3)
            rows=json.loads(scrape.read_text()); rows[0]['facts'][0]['plan']='person@example.test'; scrape.write_text(json.dumps(rows))
            self.assertFalse(next(r for r in normalized_scrape(scrape) if r["id"]=="telnet")["facts"])

    def test_unknown_website_labels_quarantined_and_history_rejected(self):
        from merge_catalogue import digest
        from verify_public import rate_row, website_fact
        base=("standard anytime","Daily charge","day",2.5,"exclusive",None,None,"")
        website_fact("telnet",base)
        for bad in ("UNAPPROVED TOKEN","UNKNOWN-REF","Unreviewed plan"):
            with self.assertRaises(AssertionError):
                website_fact("telnet",(bad,*base[1:]))
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/"web.json"
            rows=[dict(id=s,status="source-unavailable-or-changed",facts=[]) for s in SOURCES]
            row=next(r for r in rows if r["id"]=="telnet")
            row["status"]="verified-components"
            row["facts"]=[dict(zip(("plan","component","unit","amount","gst","start","end","days"),("UNAPPROVED TOKEN",*base[1:])))]
            path.write_text(json.dumps(rows))
            clean=normalized_scrape(path)
            self.assertFalse(next(r for r in clean if r["id"]=="telnet")["facts"])
        from verify_public import CONTACTS
        rate=[sorted(CONTACTS)[0],"p0-0","t0-0-0","VECT","2026-01-01","","","N","V","kWh","X",0.2,"","ARHSU","VECA1","UN-24","",0,"2026-01-01"]
        rate_row(rate)
        for idx,bad in [(1,"a"*64),(13,"UNAPPROVED TOKEN"),(14,"UNKNOWN"),(15,"XX-99")]:
            row=rate.copy();row[idx]=bad
            with self.assertRaises(AssertionError):
                rate_row(row)

    def test_source_is_atomic_and_duplicates_quarantined(self):
        fact = dict(plan="standard anytime",component="Daily charge",unit="day",amount=2.5,gst="exclusive",start=None,end=None,days="")
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/"scrape.json"
            rows=[dict(id=s,status="source-unavailable-or-changed",facts=[]) for s in SOURCES]
            telnet=next(r for r in rows if r["id"]=="telnet")
            telnet["status"]="verified-components"
            for bad in (dict(fact,plan="unknown customer label"),dict(fact,amount=3.0),dict(fact,amount=float("inf"))):
                telnet["facts"]=[fact,bad]
                path.write_text(json.dumps(rows))
                observed=next(r for r in normalized_scrape(path) if r["id"]=="telnet")
                self.assertEqual(observed["facts"],[])
                self.assertEqual(observed["status"],"source-unavailable-or-changed")
