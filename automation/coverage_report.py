"""Report retailer coverage independently of raw row count."""
import json
import sqlite3
import sys
from pathlib import Path
from catalogue_quality import quality


def report(path):
    registry = json.loads((Path(__file__).parent / "retailers.json").read_text())
    names = registry["traders"]
    aliases = registry["aliases"]
    with sqlite3.connect(path) as db:
        rows = db.execute("select retailer,scope,status,last_verified from website_sources").fetchall()
        email = dict(db.execute("select retailer,rate_rows from providers"))
        metrics = quality(db)
    mapped = {name: [] for name in names}
    for name, scope, status, last in rows:
        key = aliases.get(name, name)
        if key in mapped:
            mapped[key].append((scope,status,last))
    assert all(mapped.values()), "retailer missing from source manifest"
    lines = ["## Auckland retailer coverage", "", f"Registry: {registry['period']} ({len(names)} traders). A component is not a complete tariff.", "", "| Retailer | Coverage | Sources checked |", "|---|---|---:|"]
    counts = {}
    for name, entries in mapped.items():
        usable = [scope for scope,status,last in entries if last]
        if email.get(name,0):
            result = "Validated email components"
        elif any(s in {"regional-list-rate", "regional-example"} for s in usable):
            result = "Regional price components"
        elif any(s in {"sampled-connection-rate","comparison-source-sample"} for s in usable):
            result = "Sampled connection evidence (not a universal quote)"
        elif usable:
            result = "Partial / conditional / other-region evidence"
        elif any(last for _,_,last in entries):
            result = "Last verified evidence retained"
        elif all(status == "source-unavailable-or-changed" for _,status,_ in entries):
            result = "Fetch or parser failed"
        else:
            result = "No numeric extraction"
        counts[result] = counts.get(result, 0) + 1
        lines.append(f"| {name} | {result} | {len(entries)} |")
    print("\n".join(lines))
    print("\nImport-price pairs (not complete quotes):",metrics["withImportPricePairs"],"/",metrics["retailerCount"])
    print("Other evidence only:",", ".join(metrics["otherEvidenceOnly"]) or "none")
    print("No evidence:",", ".join(metrics["noEvidence"]) or "none")
    print("Source freshness:", "; ".join(f"{k}: {v}" for k,v in metrics["sourceFreshness"].items()))
    print("\nCoverage counts: " + "; ".join(f"{k}: {v}" for k,v in sorted(counts.items())))

if __name__ == '__main__':
    report(sys.argv[1])
