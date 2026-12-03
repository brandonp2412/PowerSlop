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
        assert {r[0] for r in db.execute("select name from sqlite_schema where type='table'")} == set(TABLES)
        for name, columns in TABLES.items():
            assert tuple(r[1] for r in db.execute(f"pragma table_info({name})")) == columns
        assert {r[0] for r in db.execute("select retailer from providers")} == contacts
        assert not db.execute("select 1 from tariff_rates where network != 'VECT' or retailer not in (select retailer from providers) limit 1").fetchone()
        for table in TABLES:
            for row in db.execute(f"select * from {table}"):
                for item in row:
                    if isinstance(item, str):
                        assert "@" not in item and not re.search(r"(?i)\b[0-9]{10}[A-Z0-9]{5}\b", item)
        for p,t,s in db.execute("select plan_key,tariff_key,schedule_key from tariff_rates"):
            assert all(re.fullmatch(r"[a-f0-9]{64}", x) for x in [p,t,*s.split()])
        print("Public SQLite schema and identifier checks passed; tariff rows:", db.execute("select count(*) from tariff_rates").fetchone()[0])

if __name__ == "__main__":
    try:
        verify(sys.argv[1])
    except Exception:
        print("Public database verification failed; output withheld.")
        raise SystemExit(1) from None
