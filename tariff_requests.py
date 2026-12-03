"""Generate property-specific tariff request drafts; never sends mail."""
import argparse
import json
import os
from pathlib import Path
import re

ROOT=Path(os.environ.get("POWERSLOP_HOME",Path.home()/"powerslop"))
def household(root=ROOT):
    h=json.loads((root/"data/household.json").read_text())
    icp=os.environ.get("POWERSLOP_ICP",h.get("ICP","")).strip().upper()
    if not re.fullmatch(r"[A-Z0-9]{15}",icp):
        raise ValueError("Configure a valid 15-character ICP")
    return icp
def add_icp(body,icp):
    if re.search(r"\b"+re.escape(icp)+r"\b",body,re.I):
        return body
    return f"Supply ICP: {icp}.\n\n"+body
def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--retailer")
    parser.add_argument("--to",help="Verified recipient for an additional retailer")
    args=parser.parse_args()
    icp=household()
    drafts=json.loads((ROOT/"data/tariff-request-queue.json").read_text())
    if args.to:
        if not args.retailer or not re.fullmatch(r"[^\s@]+@[^\s@]+",args.to):
            parser.error("--to needs a retailer and verified email address")
        drafts=[{"retailer":args.retailer,"to":args.to,"subject":"EIEP14A residential tariff information request","body":"Kia ora,\n\nPlease provide current generally available residential electricity tariffs applicable to the configured ICP, in EIEP14A CSV or JSON format, including product codes, daily and unit rates, time bands, GST, fees, discounts and eligibility. This is an information request only, not a switch request.\n\nThanks"}]
    for d in drafts:
        if args.retailer and d["retailer"].casefold()!=args.retailer.casefold():continue
        print(json.dumps({**d,"body":add_icp(d["body"],icp)},ensure_ascii=False))
if __name__=="__main__":main()
