"""Fail closed on unexpected schema, private identifiers or free-text fields."""
import re
import sqlite3
import sys
from pathlib import Path
import json
from contextlib import closing
if not __debug__:
    raise RuntimeError("privacy validation requires assertions")

TABLES = {"providers": ("retailer", "status", "source_date", "rate_rows"), "tariff_rates": ("retailer", "plan_key", "tariff_key", "network", "valid_from", "valid_until", "close_date", "low_fixed_charge", "kind", "unit", "flow", "rate", "nsp", "price_category", "loss_category", "register", "schedule_key", "conditions_present", "source_date"), "schedules": ("schedule_key", "dst", "start_minute", "end_minute", "days", "months"), "metadata": ("key", "value")}

# Closed vocabularies are reviewed source code, not data learned from replies.
import datetime as dt
import math
import hashlib

ROOT = Path(__file__).parent
CODES = json.loads((ROOT / "public-codes.json").read_text())
LABELS = {tuple(x) for x in json.loads((ROOT / "public-labels.json").read_text())}
CONTACTS = {c["retailer"] for c in json.loads((ROOT / "tariff-contacts.json").read_text())}
PROVIDER_STATUSES = {"awaiting-valid-data","revision-needs-review","validated-components","no-publishable-vector-components","retained-last-validated"}
METADATA = {
 "network": {"VECT","VECT,UNET"},
 "scope": {"generally available residential tariff components; not a household quote"},
 "gst_basis": {"as supplied; not assumed inclusive"},
 "schema_version": {"1","2"},
 "plan_keys": {"snapshot-local ordinal keys; source identifiers and free text omitted", "hashed source product identifiers; free text deliberately omitted"},
}
def date(value):
    assert isinstance(value,str)
    if value:
        parsed = dt.date.fromisoformat(value)
        assert parsed.isoformat() == value and 2000 <= parsed.year <= 2100

def hash_key(value):
    assert isinstance(value,str) and re.fullmatch(r"[a-f0-9]{64}", value)

def tokens(value, choices, canonical=False):
    assert isinstance(value,str) and value == " ".join(value.split())
    parts = value.split()
    assert len(parts) <= 100 and all(x in choices for x in parts)
    if canonical:
        assert parts == sorted(set(parts))

def number(value, limit):
    assert type(value) in (int,float) and math.isfinite(value) and abs(value) <= limit
    assert abs(value*100000000-round(value*100000000)) < 0.01

def rate_row(row):
    retailer,p,t,network,start,end,close,low,kind,unit,flow,rate,nsp,cat,loss,reg,schedules,conditions,source = row
    assert retailer in CONTACTS and network in ("VECT","UNET")
    assert isinstance(p,str) and re.fullmatch(r"p[0-9]{1,5}-[0-9]{1,5}",p)
    assert isinstance(t,str) and re.fullmatch(r"t[0-9]{1,5}-[0-9]{1,5}-[0-9]{1,5}",t)
    for v in (start,end,close,source): date(v)
    assert low in ("","0","1","Y","N","Yes","No","TRUE","FALSE")
    assert kind in ("F","V") and unit in ("Day","kWh","kW","kVA","kVAr","QTYDAYS","CENTSDAYS","WDAYS","kVAkm") and flow in ("I","X","B","")
    number(rate,1000)
    for v,k in ((nsp,"nsp"),(cat,"price_category"),(loss,"loss_category"),(reg,"register")):
        tokens(v,CODES[k],True)
    assert all(x.endswith(network) for x in nsp.split())
    prefix = "A" if network=="VECT" else "W"
    assert all(x.startswith(prefix) for x in cat.split())
    assert all(x.startswith("VEC"+prefix) for x in loss.split())
    assert isinstance(schedules,str) and schedules == " ".join(schedules.split())
    for key in schedules.split(): hash_key(key)
    assert type(conditions) is int and conditions in (0,1)

def schedule_row(row):
    key,dst,start,end,days,months = row
    hash_key(key)
    assert dst in ("","0","1","2")
    assert type(start) is int and type(end) is int and 0 <= start <= 1440 and 0 <= end <= 1440
    tokens(days,("MON","TUE","WED","THU","FRI","SAT","SUN","ANY"))
    tokens(months,("JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC","ANY"))
    assert key == hashlib.sha256(f"{dst}|{start}|{end}|{days}|{months}".encode()).hexdigest()

def website_fact(sid,row):
    plan,component,unit,amount,gst,start,end,days = row
    assert (sid,plan,component,unit) in LABELS
    assert gst in ("unknown","inclusive","exclusive")
    if amount is not None: number(amount,1000000)
    assert isinstance(days,str) and re.fullmatch(r"[0-6]{0,7}",days)
    assert (start is None and end is None and not days) or (type(start) is int and type(end) is int and 0 <= start < end <= 1440 and days == "".join(sorted(set(days))) and days)

def verify(path, allow_legacy_contacts=False):
    from merge_catalogue import EXTRA, SOURCES, digest, STATUSES
    with closing(sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True)) as db:
        assert db.execute("pragma integrity_check").fetchone() == ("ok",)
        tables = {r[0] for r in db.execute("select name from sqlite_schema where type='table'")}
        schema = TABLES if tables == set(TABLES) else TABLES | EXTRA
        assert tables == set(schema)
        assert not db.execute("select 1 from sqlite_schema where type in ('trigger','view') limit 1").fetchone()
        assert {r[0] for r in db.execute("select name from sqlite_schema where type='index' and sql is not null")} <= {"rates_retailer","website_rates_source","revision_source"}
        for name, columns in schema.items():
            assert tuple(r[1] for r in db.execute(f"pragma table_info({name})")) == columns
        actual_contacts = {r[0] for r in db.execute("select retailer from providers")}
        assert actual_contacts == CONTACTS or (allow_legacy_contacts and actual_contacts == CONTACTS - {"Orange Services"})
        assert db.execute("select count(*) from providers").fetchone()[0] == len(actual_contacts)
        for retailer,status,source,n in db.execute("select * from providers"):
            assert retailer in CONTACTS and status in PROVIDER_STATUSES
            date(source)
            assert type(n) is int and 0 <= n <= 1000000
        for k,v in db.execute("select * from metadata"):
            assert k in METADATA and v in METADATA[k]
        for row in db.execute("select * from tariff_rates"): rate_row(row)
        for row in db.execute("select * from schedules"): schedule_row(row)
        for retailer,n in db.execute("select retailer,rate_rows from providers"):
            assert n == db.execute("select count(*) from tariff_rates where retailer=?",(retailer,)).fetchone()[0]
        for (keys,) in db.execute("select schedule_key from tariff_rates"):
            for key in keys.split(): assert db.execute("select 1 from schedules where schedule_key=?",(key,)).fetchone()
        if tables == set(TABLES) | set(EXTRA):
            for sid, retailer, url, scope, status, checked, last in db.execute("select * from website_sources"):
                assert sid in SOURCES and (retailer,url,scope) == tuple(SOURCES[sid][k] for k in ("retailer","url","scope")) and status in STATUSES
                date(checked); date(last)
            assert not db.execute("select 1 from website_rates where source_id not in (select source_id from website_sources) limit 1").fetchone()
            for sid,*row in db.execute("select * from website_rates"): website_fact(sid,row)
            assert not db.execute("select 1 from website_rates group by source_id,plan,component,unit,start,end,days having count(*)>1 limit 1").fetchone()
            assert not db.execute("select 1 from website_sources where last_verified > checked_on limit 1").fetchone()
            assert not db.execute("select 1 from revisions where first_seen > last_seen limit 1").fetchone()

            for rid,channel,source,h,first,last in db.execute("select * from revisions"):
                assert type(rid) is int and rid>0
                assert (channel == "email" and source in CONTACTS) or (channel == "website" and source in SOURCES)
                hash_key(h); date(first); date(last)
                hashes=[x[0] for x in db.execute("select row_hash from revision_rows where revision_id=? order by row_hash",(rid,))]
                # The revision signature is ordered by the canonical facts, not their hashes.
                ordered=[x[0] for x in db.execute("select f.row_hash from historical_facts f join revision_rows rr on f.row_hash=rr.row_hash where rr.revision_id=? order by f.payload",(rid,))]
                assert hashes and h == digest("|".join(ordered))
            assert not db.execute("select 1 from revision_rows where row_hash not in (select row_hash from historical_facts) or revision_id not in (select id from revisions) limit 1").fetchone()
            assert not db.execute("select 1 from historical_facts where row_hash not in (select row_hash from revision_rows) limit 1").fetchone()
            for channel,source,h,payload in db.execute("select r.channel,r.source_id,f.row_hash,f.payload from revisions r join revision_rows rr on r.id=rr.revision_id join historical_facts f on f.row_hash=rr.row_hash"):
                assert h == digest(payload)
                row=json.loads(payload)
                assert payload == json.dumps(row,separators=(",",":"),ensure_ascii=True)
                assert isinstance(row,list)
                if channel=="website":
                    website_fact(source,row)
                elif row[0]=="rate":
                    rate_row(row[1:]); assert row[1]==source
                elif row[0]=="schedule":
                    schedule_row(row[1:])
                else: raise AssertionError("unknown historical type")
        print("Public SQLite schema and closed-vocabulary checks passed; tariff rows:", db.execute("select count(*) from tariff_rates").fetchone()[0])

if __name__ == "__main__":
    try:
        verify(sys.argv[1])
    except Exception:
        print("Public database verification failed; output withheld.")
        raise SystemExit(1) from None
