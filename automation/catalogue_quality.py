"""Public catalogue quality metrics; no access to household files."""
import collections
import datetime as dt
import json
import sqlite3
from pathlib import Path

ROOT = Path(__file__).parent
# A daily charge and an import usage charge from the same plan is useful
# evidence, not proof that all charges and eligibility have been captured.
IMPORT_SCOPES = {
    "regional-list-rate", "regional-example", "regional-existing-customer",
    "regional-monthly-ratecard", "public-example", "sampled-connection-rate",
    "comparison-source-sample", "conditional-bundle",
}
EXCLUDED_USAGE = ("export", "buyback", "solar buy", "levy", "fee", "donation",
                  "transmission", "metering", "admin", "allocation", "credit")

def quality(db, today=None):
    today = today or dt.date.today()
    registry = json.loads((ROOT / "retailers.json").read_text())
    aliases = registry["aliases"]
    names = registry["traders"]
    def canonical(name):
        return aliases.get(name,name)
    groups = collections.defaultdict(list)
    evidence = set()
    sources = {}
    for sid, retailer, scope, status, checked, verified in db.execute(
        "select source_id,retailer,scope,status,checked_on,last_verified from website_sources"
    ):
        sources[sid] = (canonical(retailer),scope,status,checked,verified)
    for sid,plan,component,unit,amount,gst,*_ in db.execute("select * from website_rates"):
        retailer,scope,*_ = sources[sid]
        evidence.add(retailer)
        if amount is not None and scope in IMPORT_SCOPES:
            groups[(sid,plan)].append((component.lower(),unit,amount,gst))
    import_pairs = set()
    for (sid,plan),facts in groups.items():
        daily = any(unit=="day" and "daily" in comp and not any(w in comp for w in EXCLUDED_USAGE)
                    for comp,unit,amount,gst in facts)
        usage = any(unit=="kWh" and not any(w in comp.replace("including levy","") for w in EXCLUDED_USAGE)
                    for comp,unit,amount,gst in facts)
        if daily and usage:
            import_pairs.add(sources[sid][0])
    for retailer, n in db.execute("select retailer,count(*) from tariff_rates group by retailer"):
        if n:
            evidence.add(canonical(retailer))
    for retailer,plan,network,has_fixed,has_usage in db.execute(
        "select retailer,plan_key,network,max(kind='F' and unit='Day' and flow in ('I','B','')),"
        "max(kind='V' and unit='kWh' and flow='I') from tariff_rates group by 1,2,3"
    ):
        if has_fixed and has_usage:
            import_pairs.add(canonical(retailer))
    counts = {k:0 for k in ("fresh","retained","older","missing")}
    for retailer,scope,status,checked,verified in sources.values():
        if not verified: counts["missing"] += 1
        elif status=="source-unavailable-or-changed": counts["retained"] += 1
        elif (today-dt.date.fromisoformat(verified)).days>30: counts["older"] += 1
        else: counts["fresh"] += 1
    return {
        "retailerCount":len(names),
        "withEvidence":sum(n in evidence for n in names),
        "withImportPricePairs":sum(n in import_pairs for n in names),
        "otherEvidenceOnly":[n for n in names if n in evidence and n not in import_pairs],
        "noEvidence":[n for n in names if n not in evidence],
        "sourceFreshness":counts,
        "websiteComponents":db.execute("select count(*) from website_rates").fetchone()[0],
        "emailComponents":db.execute("select count(*) from tariff_rates").fetchone()[0],
    }

if __name__=="__main__":
    import sys
    with sqlite3.connect(sys.argv[1]) as db:
        print(json.dumps(quality(db),indent=2))
