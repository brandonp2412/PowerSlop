# Export only the validated public release; no household files are read.
import json
import sqlite3
import sys
from pathlib import Path
from contextlib import closing

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "automation"))
from verify_public import verify
from catalogue_quality import quality

def export(database, output):
    verify(database, allow_legacy_contacts=True)
    registry = json.loads((ROOT / "automation/retailers.json").read_text())
    manifest = json.loads((ROOT / "automation/scraper-sources.json").read_text())
    with closing(sqlite3.connect(Path(database).resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        def rows(query):
            return [dict(row) for row in db.execute(query)]
        data = {
            "registry": registry,
            "quality": quality(db),
            "manifest": manifest,
            "providers": rows("select retailer,status,source_date,rate_rows from providers"),
            "sources": rows("select source_id,retailer,url,scope,status,checked_on,last_verified from website_sources"),
            "websiteRates": rows("select source_id,plan,component,unit,amount,gst,start,end,days from website_rates"),
            "emailRates": rows("select retailer,plan_key,tariff_key,network,valid_from,valid_until,close_date,low_fixed_charge,kind,unit,flow,rate,nsp,price_category,loss_category,register,schedule_key,conditions_present,source_date from tariff_rates"),
            "schedules": rows("select schedule_key,dst,start_minute,end_minute,days,months from schedules"),
            "revisions": rows("select channel,source_id,first_seen,last_seen from revisions"),
        }
    Path(output).write_text(json.dumps(data, ensure_ascii=True, separators=(",", ":"), allow_nan=False) + "\n")

if __name__ == "__main__":
    export(sys.argv[1], sys.argv[2])
