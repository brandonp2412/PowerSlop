"""Opt-in, one-shot credit-check consent for a pending supplier application."""
import argparse
import datetime as dt
import email
import email.policy
import email.utils
import fcntl
import json
import os
import re
import subprocess
from email.message import EmailMessage
from pathlib import Path

from automation_policy import load_policy
from credentials import mail_transport

UTC = dt.UTC
ROOT = Path(os.environ.get("POWERSLOP_HOME", Path.home() / "powerslop"))

def instant(s):
    value = dt.datetime.fromisoformat(s)
    if value.tzinfo is None:
        raise ValueError("Timestamp must include timezone")
    return value.astimezone(UTC)

def address(s):
    return email.utils.parseaddr(s)[1].lower()

def match(m, cfg, now):
    if not cfg.get("consentEnabled") or not cfg.get("applicationId"):
        return False
    start, end = instant(cfg["applicationSubmittedAt"]), instant(cfg["consentExpiresAt"])
    if not start <= now <= end or end-start > dt.timedelta(days=30):
        return False
    if address(m.get("From", "")) != cfg["sender"].lower():
        return False
    if m.get("Reply-To") and address(m["Reply-To"]) != cfg["sender"].lower():
        return False
    recipients = {a.lower() for _, a in email.utils.getaddresses(m.get_all("To", []))}
    if cfg["account"].lower() not in recipients:
        return False
    if str(m.get("Subject", "")) != cfg["subject"]:
        return False
    mid = str(m.get("Message-ID", ""))
    if not re.fullmatch(r"<[^<>\s]+@[^<>\s]+>", mid):
        return False
    if cfg.get("messageId") and mid != cfg["messageId"]:
        return False
    try:
        received = email.utils.parsedate_to_datetime(m["Date"]).astimezone(UTC)
    except (ValueError, TypeError, AttributeError):
        return False
    if not start <= received <= now:
        return False
    # Trust only the first Authentication-Results header added by the
    # configured receiving MTA. It must strip forged headers for its own authserv-id.
    auth = m.get_all("Authentication-Results", [])
    if not auth:
        return False
    a = str(auth[0]).replace(chr(92)+"t", " ").replace(chr(9), " ")
    if a.split(";", 1)[0].strip().lower() != cfg["trustedAuthserv"].lower():
        return False
    a = re.sub(r"\([^()]*\)", "", a)
    signer = re.escape(cfg["dkimDomain"])
    if not re.search(r"(?:^|[;\s])dkim=pass\b[^;]*\bheader\.d="+signer+r"(?=\s|;|$)", a, re.IGNORECASE):
        return False
    body = m.get_body(preferencelist=("plain",))
    if body is None:
        return False
    value = body.get_content().lower()
    return all(x in value for x in ("credit check", "centrix", "yes", "no", "consent"))

def compose(m, cfg):
    reply = EmailMessage()
    reply["From"] = cfg["account"]
    reply["To"] = cfg["sender"]
    reply["Subject"] = "Re: " + cfg["subject"]
    reply["In-Reply-To"] = m["Message-ID"]
    reply["References"] = m["Message-ID"]
    reply["Message-ID"] = email.utils.make_msgid(domain=cfg["account"].split("@")[1])
    reply["Date"] = email.utils.formatdate(localtime=True)
    reply.set_content("YES\n")
    return reply

def candidates(cfg):
    query = 'from:'+cfg["sender"]+' and subject:"Credit Check Consent"'
    cmd = ["notmuch", "--config="+str(Path.home()/".config/notmuch-config"), "search", "--output=files", query]
    mailroot = Path(cfg["maildir"]).resolve()
    seen = set()
    for line in subprocess.check_output(cmd, text=True).splitlines():
        path = Path(line).resolve()
        if not path.is_relative_to(mailroot) or path.stat().st_size > 2_000_000:
            continue
        m = email.message_from_bytes(path.read_bytes(), policy=email.policy.default)
        if m.get("Message-ID") in seen:
            continue
        seen.add(m.get("Message-ID"))
        if match(m,cfg,dt.datetime.now(UTC)):
            yield m

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--manual", action="store_true")
    mode.add_argument("--automatic", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    if not load_policy(ROOT)["allowCreditCheck"]:
        print("Credit-check automation disabled by policy"); return
    cfg = json.loads((ROOT/"data/credit-consent.json").read_text())
    if not cfg.get("consentEnabled"):
        print("Consent disabled"); return
    if args.automatic and not cfg.get("autoReplyEnabled"):
        print("Automatic consent disabled"); return
    if args.manual and not cfg.get("messageId"):
        raise SystemExit("Manual mode requires the exact message ID")
    messages = list(candidates(cfg))
    if len(messages) != 1:
        raise SystemExit(f"Expected exactly one verified request; found {len(messages)}")
    reply = compose(messages[0],cfg)
    journal = ROOT/"data/credit-consent-journal.json"
    lock = ROOT/"data/credit-consent.lock"
    os.umask(0o077)
    with lock.open("a") as handle:
        fcntl.flock(handle,fcntl.LOCK_EX)
        records = json.loads(journal.read_text()) if journal.exists() else {}
        key = cfg["applicationId"]
        if key in records:
            print("Application already attempted; do not resend"); return
        print(f"To: {reply['To']}\nSubject: {reply['Subject']}\nBody: YES")
        if args.dry_run:
            print("DRY RUN: no email sent"); return
        # Write the journal before sending. If the send fails or its outcome is unclear, check it manually.
        def persist():
            temp = journal.with_suffix(".tmp")
            with temp.open("w") as f:
                json.dump(records,f,indent=2); f.flush(); os.fsync(f.fileno())
            os.replace(temp,journal)
            fd=os.open(journal.parent,os.O_DIRECTORY)
            try: os.fsync(fd)
            finally: os.close(fd)
        mail_transport(ROOT, cfg["smtpAccount"], check=True)
        records[key] = {"state":"attempting","requestId":str(messages[0]["Message-ID"]),"replyId":str(reply["Message-ID"])}
        persist()
        mail_transport(ROOT, cfg["smtpAccount"], cfg["sender"], reply.as_bytes(policy=email.policy.SMTP))
        records[key]["state"]="smtp-accepted"
        persist()
        print("SMTP accepted the single reply")
if __name__ == "__main__":
    main()
