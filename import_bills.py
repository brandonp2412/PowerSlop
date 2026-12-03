"""Import new-format Powershop account review PDFs locally. No secrets printed."""
import email
import email.policy
import hashlib
import io
import json
import logging
import pathlib
import re
import subprocess
import sys
from datetime import datetime

from pypdf import PdfReader

logging.getLogger("pypdf").setLevel(logging.ERROR)
HOME = pathlib.Path.home()
def parse(data):
    text = "\n".join(p.extract_text() or "" for p in PdfReader(io.BytesIO(data)).pages)
    m = re.search(r"Electricity charges\s+(\d{1,2} \w{3} \d{4}) to (\d{1,2} \w{3} \d{4})", text)
    legacy = not m
    if legacy:
        m = re.search(r"Usage and Charges\s+\(for the period (\d{1,2} \w+ \d{4}) - (\d{1,2} \w+ \d{4})\)", text)
    if not m:
        raise ValueError("unsupported bill format")
    start, end = [datetime.strptime(s, "%d %B %Y" if legacy else "%d %b %Y").date().isoformat() for s in m.groups()]
    icp = re.search(r"\bICP\s+([A-Z0-9]{15})\b", text)
    plan = re.search(r"Quantity\s+Total\s+([^\n]+)", text)
    if legacy:
        plan = re.search(r"Usage and Charges[^\n]+\n[^\n]*Quantity Total\s+([^\n]+)", text) or re.search(r"Quantity Total\s+([^\n]+)", text)
    gross = re.search(r"Property charges for this period\s+([\d,.]+)\s+kWh\s+\$([\d,.]+)", text)
    totals = re.search(r"Powerpacks\s+Powerpacks used[\s\S]*?Totals\s+\$([\d,.]+)\s+\$([\d,.]+)", text)
    if not all((icp, plan, gross, totals)):
        raise ValueError("missing required charge fields")
    num = lambda s: float(s.replace(",", ""))
    if abs(num(gross[2]) - num(totals[2])) > .01:
        raise ValueError("pack value does not reconcile with gross")
    return {"Hash": hashlib.sha256(data).hexdigest(), "Start": start, "End": end, "ICP": icp[1], "Plan": plan[1], "KWh": num(gross[1]), "Gross": num(gross[2]), "Paid": num(totals[1])}

def main():
    files = subprocess.check_output(["notmuch", "--config="+str(HOME/".config/notmuch-config"), "search", "--output=files", 'from:powershop and subject:"Account Review"'], text=True).splitlines()
    bills = []
    for filename in files:
        m = email.message_from_bytes(pathlib.Path(filename).read_bytes(), policy=email.policy.default)
        for a in m.iter_attachments():
            if a.get_content_type() == "application/pdf":
                try:
                    bills.append(parse(a.get_payload(decode=True)))
                except (ValueError, TypeError, AttributeError) as exc:
                    print(f"Skipped account review dated {m['Date']}: {exc}", file=sys.stderr)
    print(json.dumps(bills))
if __name__ == "__main__":
    main()
