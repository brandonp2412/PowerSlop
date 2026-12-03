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
            with self.assertRaises(AssertionError): normalized_scrape(scrape)
