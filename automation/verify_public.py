"""Fail closed on unexpected schema, private identifiers or free-text fields."""
import re
import sqlite3
import sys
from pathlib import Path
import json

TABLES = {"providers": ("retailer", "status", "source_date", "rate_rows"), "tariff_rates": ("retailer", "plan_key", "tariff_key", "network", "valid_from", "valid_until", "close_date", "low_fixed_charge", "kind", "unit", "flow", "rate", "nsp", "price_category", "loss_category", "register", "schedule_key", "conditions_present", "source_date"), "schedules": ("schedule_key", "dst", "start_minute", "end_minute", "days", "months"), "metadata": ("key", "value")}

def verify(path):
    contacts = {c["retailer"] for c in json.loads((Path(__file__).parent / "tariff-contacts.json").read_text())}
    with sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True) as db:
        assert db.execute("pragma integrity_check").fetchone() == ("ok",)
        tables = {r[0] for r in db.execute("select name from sqlite_schema where type='table'")}
        from merge_catalogue import EXTRA, SOURCES, FACTS, digest, STATUSES
        schema = TABLES if tables == set(TABLES) else TABLES | EXTRA
        assert tables == set(schema)
        assert not db.execute("select 1 from sqlite_schema where type in ('trigger','view') limit 1").fetchone()
        for name, columns in schema.items():
            assert tuple(r[1] for r in db.execute(f"pragma table_info({name})")) == columns
        assert {r[0] for r in db.execute("select retailer from providers")} == contacts
        assert not db.execute("select 1 from tariff_rates where network != 'VECT' or retailer not in (select retailer from providers) limit 1").fetchone()
        for table in schema:
            for row in db.execute(f"select * from {table}"):
                for item in row:
                    if isinstance(item, str):
                        assert "@" not in item and not re.search(r"(?i)\b[0-9]{10}[A-Z0-9]{5}\b", item)
        for p,t,s in db.execute("select plan_key,tariff_key,schedule_key from tariff_rates"):
            assert all(re.fullmatch(r"[a-f0-9]{64}", x) for x in [p,t,*s.split()])
        if tables == set(TABLES) | set(EXTRA):
            for sid, retailer, url, scope, status, _, _ in db.execute("select * from website_sources"):
                assert sid in SOURCES and (retailer,url,scope) == tuple(SOURCES[sid][k] for k in ("retailer","url","scope")) and status in STATUSES
            assert not db.execute("select 1 from website_rates where source_id not in (select source_id from website_sources) limit 1").fetchone()
            for h,payload in db.execute("select * from historical_facts"):
                assert h == digest(payload) and isinstance(json.loads(payload), list)
            assert not db.execute("select 1 from revision_rows where row_hash not in (select row_hash from historical_facts) or revision_id not in (select id from revisions) limit 1").fetchone()
        print("Public SQLite schema and identifier checks passed; tariff rows:", db.execute("select count(*) from tariff_rates").fetchone()[0])

if __name__ == "__main__":
    try:
        verify(sys.argv[1])
    except Exception:
        print("Public database verification failed; output withheld.")
        raise SystemExit(1) from None
