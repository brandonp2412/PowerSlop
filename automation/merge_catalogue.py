"""Merge independent public snapshots into one durable, versioned SQLite catalogue."""
import datetime as dt
import hashlib
import json
import math
import re
import sqlite3
import sys
from pathlib import Path
from verify_public import verify, TABLES

SOURCES = {x["id"]: x for x in json.loads((Path(__file__).parent / "scraper-sources.json").read_text())}
FACTS = ("plan", "component", "unit", "amount", "gst", "start", "end", "days")
STATUSES = {"verified-components", "no-numeric-components", "source-unavailable-or-changed"}
EXTRA = {
    "website_sources": ("source_id", "retailer", "url", "scope", "status", "checked_on", "last_verified"),
    "website_rates": ("source_id", *FACTS),
    "revisions": ("id", "channel", "source_id", "digest", "first_seen", "last_seen"),
    "revision_rows": ("revision_id", "row_hash"),
    "historical_facts": ("row_hash", "payload"),
}


def normalized_scrape(path):
    registry = json.loads((Path(__file__).parent / "retailers.json").read_text())
    assert set(registry["traders"]) == {registry["aliases"].get(x["retailer"], x["retailer"]) for x in SOURCES.values()}
    rows = json.loads(Path(path).read_text())
    assert isinstance(rows, list) and len(rows) == len(SOURCES)
    assert {r["id"] for r in rows} == set(SOURCES)
    for r in rows:
        assert set(r) == {"id", "status", "facts"} and r["status"] in STATUSES
        assert isinstance(r["facts"], list) and len(r["facts"]) <= 200
        assert bool(r["facts"]) == (r["status"] == "verified-components")
        for f in r["facts"]:
            assert set(f) == set(FACTS)
            for key in ("plan", "component", "unit"):
                assert isinstance(f[key], str) and re.fullmatch(r"[A-Za-z0-9 ()/.,+_%–—-]{1,100}", f[key])
            assert f["gst"] in ("unknown", "inclusive", "exclusive")
            assert f["amount"] is None or (type(f["amount"]) in (int, float) and math.isfinite(f["amount"]) and abs(f["amount"]) <= 1000000)
            assert isinstance(f["days"], str) and re.fullmatch(r"[0-6]{0,7}", f["days"])
            assert (f["start"] is None and f["end"] is None and not f["days"]) or (type(f["start"]) is int and type(f["end"]) is int and 0 <= f["start"] < f["end"] <= 1440 and f["days"])
    return rows


def digest(x):
    return hashlib.sha256(x.encode()).hexdigest()


def revision(db, channel, source, rows, today):
    payloads = sorted({json.dumps(row, separators=(",", ":"), ensure_ascii=True) for row in rows})
    if not payloads:
        return
    hashes = [digest(x) for x in payloads]
    signature = digest("|".join(hashes))
    last = db.execute("select id,digest from revisions where channel=? and source_id=? order by id desc limit 1", (channel, source)).fetchone()
    if last and last[1] == signature:
        db.execute("update revisions set last_seen=? where id=?", (today, last[0]))
        return
    rid = db.execute("insert into revisions(channel,source_id,digest,first_seen,last_seen) values(?,?,?,?,?)", (channel, source, signature, today, today)).lastrowid
    db.executemany("insert or ignore into historical_facts values(?,?)", zip(hashes, payloads))
    db.executemany("insert into revision_rows values(?,?)", ((rid, h) for h in hashes))


def merge(email_path, scrape_path, previous, output):
    verify(email_path)
    rows = normalized_scrape(scrape_path)
    today = dt.datetime.now(dt.timezone.utc).date().isoformat()
    assert not Path(output).exists()
    if Path(previous).exists():
        verify(previous)
    with sqlite3.connect(output) as db, sqlite3.connect(Path(email_path).resolve().as_uri()+"?mode=ro", uri=True) as fresh:
        baseline = previous if Path(previous).exists() else email_path
        with sqlite3.connect(Path(baseline).resolve().as_uri()+"?mode=ro", uri=True) as old:
            old.backup(db)
        db.executescript("""
          CREATE TABLE IF NOT EXISTS website_sources(source_id TEXT PRIMARY KEY,retailer TEXT,url TEXT,scope TEXT,status TEXT,checked_on TEXT,last_verified TEXT);
          CREATE TABLE IF NOT EXISTS website_rates(source_id TEXT,plan TEXT,component TEXT,unit TEXT,amount REAL,gst TEXT,start INTEGER,end INTEGER,days TEXT);
          CREATE INDEX IF NOT EXISTS website_rates_source ON website_rates(source_id,plan);
          CREATE TABLE IF NOT EXISTS revisions(id INTEGER PRIMARY KEY,channel TEXT,source_id TEXT,digest TEXT,first_seen TEXT,last_seen TEXT);
          CREATE INDEX IF NOT EXISTS revision_source ON revisions(channel,source_id,id);
          CREATE TABLE IF NOT EXISTS historical_facts(row_hash TEXT PRIMARY KEY,payload TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS revision_rows(revision_id INTEGER,row_hash TEXT,PRIMARY KEY(revision_id,row_hash));
        """)
        for retailer,status,source_date,count in fresh.execute("select * from providers"):
            old = db.execute("select source_date,rate_rows from providers where retailer=?", (retailer,)).fetchone()
            if status == "validated-components" and count and (not old or not old[1] or source_date >= old[0]):
                rates = fresh.execute("select * from tariff_rates where retailer=?", (retailer,)).fetchall()
                assert count == len(rates)
                db.execute("delete from tariff_rates where retailer=?", (retailer,))
                db.executemany("insert into tariff_rates values("+",".join("?" for _ in TABLES["tariff_rates"])+")", rates)
                db.execute("insert or replace into providers values(?,?,?,?)", (retailer,status,source_date,count))
                # Include the schedule definitions in history; no raw source documents.
                schedule_ids = {s for r in rates for s in r[16].split()}
                schedules = []
                for sid in sorted(schedule_ids):
                    s = fresh.execute("select * from schedules where schedule_key=?", (sid,)).fetchone()
                    assert s is not None
                    schedules.append(s)
                revision(db, "email", retailer, [["rate", *r] for r in rates] + [["schedule", *s] for s in schedules], today)
            elif not old or not old[1]:
                db.execute("insert or replace into providers values(?,?,?,?)", (retailer,status,source_date,count))
            else:
                # A missing or failed current fetch does not erase historical or last valid data.
                db.execute("update providers set status=? where retailer=?", ("retained-last-validated", retailer))
        db.executemany("insert or ignore into schedules values(?,?,?,?,?,?)", fresh.execute("select * from schedules"))
        for r in rows:
            source = SOURCES[r["id"]]
            last = db.execute("select last_verified from website_sources where source_id=?", (r["id"],)).fetchone()
            valid = today if r["facts"] else (last[0] if last else "")
            db.execute("insert or replace into website_sources values(?,?,?,?,?,?,?)", (r["id"],source["retailer"],source["url"],source["scope"],r["status"],today,valid))
            if r["facts"]:
                facts = [tuple(f[k] for k in FACTS) for f in r["facts"]]
                db.execute("delete from website_rates where source_id=?", (r["id"],))
                db.executemany("insert into website_rates values(?,?,?,?,?,?,?,?,?)", ((r["id"],*f) for f in facts))
                revision(db, "website", r["id"], facts, today)
        db.execute("insert or replace into metadata values('schema_version','2')")
    verify(output)
    with sqlite3.connect(output) as db:
        print("Merged catalogue:", db.execute("select count(*) from tariff_rates").fetchone()[0], "email rates,", db.execute("select count(*) from website_rates").fetchone()[0], "website components,", db.execute("select count(*) from revisions").fetchone()[0], "historical revisions")

if __name__ == "__main__":
    try:
        if sys.argv[1] == "--verify-scrape":
            normalized_scrape(sys.argv[2]); print("Scraped public component schema verified")
        else:
            merge(*sys.argv[1:])
    except Exception:
        print("Public catalogue merge or verification failed; no dataset published.")
        raise SystemExit(1) from None
