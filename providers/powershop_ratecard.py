"""Parse the retailer's published PDF, and reconcile it against existing read-only evidence.
No account credentials, property details or identifiers are transmitted by this module.
"""
import csv
import datetime as dt
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sys
from collections import defaultdict
from decimal import Decimal
from zoneinfo import ZoneInfo

NZ = ZoneInfo("Pacific/Auckland")
D = Decimal
SECTIONS = ("Low User, Special Rates", "Low User, Standard Power Rates",
            "Standard User, Special Rates", "Standard User, Standard Power Rates")
BANDS = ("Peak", "Off Peak", "Anytime")
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec"
SCHEDULE = {(True, False, "00:00:00", "07:00:00", "WDDOPK16"),
            (True, False, "07:00:00", "11:00:00", "WDDPK8"),
            (True, False, "11:00:00", "17:00:00", "WDDOPK16"),
            (True, False, "17:00:00", "21:00:00", "WDDPK8"),
            (True, False, "21:00:00", "00:00:00", "WDDOPK16"),
            (False, True, "00:00:00", "00:00:00", "WE24")}


def parse_card(text):
    if not re.search(r"(?im)^\s*Auckland North And West\s+\d+ [A-Za-z]+ \d{4}\s*$", text):
        raise ValueError("Unexpected ratecard region")
    match = re.search(r"(?im)^\s*Auckland North And West\s+(\d+ [A-Za-z]+ \d{4})\s*$", text)
    effective = dt.datetime.strptime(match[1], "%d %B %Y").date()
    if "Rates include government levies and GST." not in text or "Powershop Classic" not in text or "Get Shifty" not in text:
        raise ValueError("Missing tax or plan evidence")
    if not re.search(r"(?is)Special rates are the rates you effectively pay if you buy your monthly Staying Power and all the monthly Specials", text):
        raise ValueError("Special rate conditions changed")
    loyalty = re.search(r"standard (\d+)% Staying Power discount", text)
    if not loyalty:
        raise ValueError("Missing Special Rates loyalty assumption")
    starts = list(re.finditer(r"(?m)^\s*(Low User|Standard User)\*?, (Special Rates|Standard Power Rates)\**[ \t]*$", text))
    if [f"{m[1]}, {m[2]}" for m in starts] != list(SECTIONS):
        raise ValueError("Missing or reordered rate sections")
    plans = {}
    for i, start in enumerate(starts):
        part = text[start.end():starts[i+1].start() if i+1<len(starts) else len(text)]
        daily = re.findall(r"(?m)^\s*Daily charge \(cents per day\)\s+(\d+\.\d{2})[ \t]*$", part)
        if len(daily)!=1 or not re.search(r"(?m)Rate \(cents per kWh\)\s+" + r"\s+".join(MONTHS.split()), part):
            raise ValueError("Missing daily rate or monthly columns")
        rows={}
        for connection in ("Uncontrolled", "Controlled"):
            for band in BANDS:
                found=re.findall(r"(?m)^\s*"+connection+r" connections - "+band+r"[ \t]+((?:\d+\.\d{2}[ \t]+){12}\d+\.\d{2})[ \t]*$",part)
                if len(found)!=1:
                    raise ValueError("Missing or ambiguous rate row")
                nums=[D(x)/100 for x in found[0].split()]
                if len(nums)!=13 or any(x<0 for x in nums):
                    raise ValueError("Invalid rate row")
                rows[(connection,band)]=nums[:12]
        if any(rows["Controlled",b]!=rows["Uncontrolled",b] for b in BANDS):
            raise ValueError("Register-specific pricing needs register-level data")
        plans[SECTIONS[i]]={"daily":float(D(daily[0])/100),"rates":{b:[float(x) for x in rows["Controlled",b]] for b in BANDS}}
    return {"effective":effective.isoformat(),"region":"Auckland North and West",
            "GSTInclusive":True,"leviesIncluded":True,"specialDiscountAssumption":int(loyalty[1]),"plans":plans}


def parse_pdf(data):
    from pypdf import PdfReader
    if not data.startswith(b"%PDF-") or len(data)>5_000_000:
        raise ValueError("Unexpected PDF")
    reader=PdfReader(io.BytesIO(data))
    if len(reader.pages)!=1:
        raise ValueError("Unexpected ratecard page count")
    return parse_card(reader.pages[0].extract_text(extraction_mode="layout"))


def active_matches(history, household, card):
    if not history.get("propertyMatchedByICP") or household.get("CurrentRetailer","").lower()!="powershop":
        return False
    points=history.get("agreements",[])
    if len(points)!=1 or points[0].get("marketIdentifier")!=household.get("ICP"):
        return False
    point=points[0]
    if [x["node"]["distributor"]["code"] for x in point["networkHistory"]["edges"]]!=["UNET"]:
        return False
    a=point.get("activeAgreement",{})
    if a.get("displayName")!="Get Shifty Standard" or a.get("validFrom")!=card["effective"] or a.get("validTo"):
        return False
    standing=[r for r in a["rates"] if r["bandCategory"]=="STANDING_CHARGE"]
    plan=card["plans"]["Standard User, Standard Power Rates"]
    if len(standing)!=1 or D(standing[0]["formattedRateIncludingTax"].lstrip("$"))!=D(str(plan["daily"])):
        return False
    schemes=a.get("timeOfUseSchemes",[])
    if len(schemes)!=1:
        return False
    slots=schemes[0]["timeslots"]
    if len(slots)!=len(SCHEDULE) or any(x["season"]["name"]!="All year" or x["saturdays"] or x["sundays"] for x in slots):
        return False
    return {(x["weekdays"],x["weekends"],x["activeFrom"],x["activeTo"],x["timeslot"]) for x in slots}==SCHEDULE


def date_range(a,z):
    for i in range((z-a).days):
        yield a+dt.timedelta(days=i)


def read_intervals(path):
    result={}
    with path.open(newline="") as stream:
        rows=csv.DictReader(stream)
        if rows.fieldnames!=["timestamp","kwh"]:
            raise ValueError("Unexpected meter CSV columns")
        for r in rows:
            t=dt.datetime.fromisoformat(r["timestamp"])
            k=D(r["kwh"])
            if t.tzinfo is None or t.utcoffset() is None or not k.is_finite() or k<0:
                raise ValueError("Invalid meter reading")
            t=t.astimezone(dt.timezone.utc)
            if t.minute not in (0,30) or t.second or t.microsecond or t in result:
                raise ValueError("Invalid or duplicate half-hour")
            result[t]=k
    return result


def complete_days(intervals):
    grouped=defaultdict(list)
    for t,k in sorted(intervals.items()):
        grouped[t.astimezone(NZ).date()].append((t,k))
    complete={}
    for d,rows in grouped.items():
        a=dt.datetime.combine(d,dt.time(),NZ).astimezone(dt.timezone.utc)
        z=dt.datetime.combine(d+dt.timedelta(days=1),dt.time(),NZ).astimezone(dt.timezone.utc)
        expected=[a+dt.timedelta(minutes=30*i) for i in range(int((z-a).total_seconds()/1800))]
        if [t for t,k in rows]==expected:
            complete[d]=rows
    return complete


def energy_cost(plan,rows):
    total=D(0)
    for ts,kwh in rows:
        t=ts.astimezone(NZ)
        band="Peak" if t.weekday()<5 and (7<=t.hour<11 or 17<=t.hour<21) else "Off Peak"
        total+=kwh*D(str(plan["rates"][band][t.month-1]))
    return total


def reconcile(card, history, household, intervals):
    if not active_matches(history,household,card):
        raise ValueError("Ratecard does not match authenticated active plan/network/schedule")
    plan=card["plans"]["Standard User, Standard Power Rates"]
    special=card["plans"]["Standard User, Special Rates"]
    days=complete_days(intervals)
    effective=dt.date.fromisoformat(card["effective"])
    matched=0; withheld=0; discrepancies=0; billed=D(0); repriced=D(0); maxdelta=D(0); used=set()
    for b in history["bills"]:
        for edge in b.get("transactions",{}).get("edges",[]):
            n=edge["node"];c=n.get("consumption")
            if not c or c["unit"].lower()!="kwh":
                continue
            a=dt.date.fromisoformat(c["startDate"]);z=dt.date.fromisoformat(c["endDate"])+dt.timedelta(days=1)
            if a<effective:
                continue
            period=list(date_range(a,z))
            if not period or any(d not in days for d in period):
                withheld+=1;continue
            if used.intersection(period):
                raise ValueError("Overlapping invoice segments")
            used.update(period)
            rows=[row for d in period for row in days[d]]
            actual=D(c["quantity"])
            if not actual.is_finite() or abs(sum((k for _,k in rows),D(0))-actual)>D(".02"):
                discrepancies+=1;continue
            gross=n["amounts"]["grossDetails"]["amountAsISO20022"]
            if gross["currency"]!="NZD" or type(c["usageCost"]) is not int or type(c["supplyCharge"]) is not int:
                raise ValueError("Invalid invoice charge")
            usage=energy_cost(plan,rows);fixed=D(str(plan["daily"]))*len(period)
            du=abs(usage-D(c["usageCost"])/100);df=abs(fixed-D(c["supplyCharge"])/100)
            maxdelta=max(maxdelta,du)
            billed+=D(c["usageCost"]+c["supplyCharge"])/100
            repriced+=usage+fixed
            if du<=D(".005") and df<=D(".005"):
                matched+=1
            else:
                discrepancies+=1
    if not matched or discrepancies:
        raise ValueError("Invoice replay failed; no household model")
    if not days:
        raise ValueError("No complete days")
    first=min(days);last=max(days);observed_days=list(date_range(first,last+dt.timedelta(days=1)))
    if len(observed_days)!=len(days):
        raise ValueError("Missing internal days")
    all_rows=[row for d in observed_days for row in days[d]]
    kwh=sum((k for _,k in all_rows),D(0))
    standard=energy_cost(plan,all_rows)+D(str(plan["daily"]))*len(days)
    discounted=energy_cost(special,all_rows)+D(str(special["daily"]))*len(days)
    return {"invoiceMatched":matched,"invoiceWithheld":withheld,"invoiceDiscrepancies":discrepancies,
            "billedGrossNZD":float(billed),"repricedGrossNZD":float(repriced),"maxUsageDeltaNZD":float(maxdelta),
            "observedStart":first.isoformat(),"observedEnd":last.isoformat(),"observedDays":len(days),
            "observedKWh":float(kwh),"standardNZD":float(standard),"conditionalSpecialNZD":float(discounted)}


def main():
    pdf=Path(sys.argv[1]).read_bytes()
    card=parse_pdf(pdf)
    root=Path(__file__).resolve().parent.parent
    private=Path(os.environ.get("POWERSLOP_PRIVATE_DATA_DIR",Path.home()/"slop/powerslop/meter-data"))
    h=json.loads((private/"powershop-account-history.json").read_text())
    m=json.loads((private/"powershop-meter-manifest.json").read_text())
    household=json.loads((root/"data/household.json").read_text())
    if os.environ.get("POWERSLOP_ICP"):
        household["ICP"]=os.environ["POWERSLOP_ICP"]
    refreshed=dt.datetime.fromisoformat(h["refreshedAt"].replace("Z","+00:00"))
    age=dt.datetime.now(dt.timezone.utc)-refreshed
    if h["refreshedAt"]!=m["refreshedAt"] or not m["icpMatched"] or not dt.timedelta(0)<=age<=dt.timedelta(days=7):
        raise ValueError("Meter/account evidence mismatch")
    intervals=read_intervals(private/"powershop-half-hour.csv")
    if len(intervals)!=m["intervals"]:
        raise ValueError("Meter CSV does not match manifest")
    card["audit"]=reconcile(card,h,household,intervals)
    card["accountVerifiedAt"]=h["refreshedAt"]
    card["source"]=sys.argv[2]
    card["verifiedOn"]=dt.datetime.now(NZ).date().isoformat()
    card["sha256"]=hashlib.sha256(pdf).hexdigest()
    card["ICPHash"]=hashlib.sha256(household["ICP"].encode()).hexdigest()
    print(json.dumps(card,allow_nan=False))


if __name__=="__main__":
    main()
