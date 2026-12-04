"""Dedicated mailbox only. Never emit raw mail or credentials in CI."""
import datetime as dt
import email
from email import policy
from email.message import EmailMessage
import hashlib
import imaplib
import json
import os
from pathlib import Path
import re
import smtplib
import ssl
import subprocess
import tempfile
import zipfile
import io

ROOT = Path(__file__).resolve().parents[1]
CONTACTS = json.loads((ROOT / "automation/tariff-contacts.json").read_text())
SUBJECT = "EIEP14A request for generally available residential tariffs - Vector Auckland"
BODY = "Please provide current generally available residential electricity tariff plans and product codes for the Vector Auckland network under clause 11.32G, in EIEP14A CSV or JSON format. Please include rates, fees, schedules, eligibility and GST basis. This is a general market data request, not a request for any individual account, ICP, consumption data or switching. We intend to publish a catalogue of generally available tariff facts for public comparison. Please flag any restrictions on reuse. Thank you."
MAX = 32 * 1024 * 1024
STATE = "PowerSlopRequests"


def ok(result):
    if result[0] != "OK":
        raise RuntimeError("mail operation failed")
    return result[1]


def domain(address):
    return address.rsplit("@", 1)[-1].lower()


def trusted_reply(msg, mailbox, host, expected):
    # Only accept the receiving server's authentication result, not a sender-supplied result.
    if len(msg.get_all("From", [])) != 1 or len(msg.get_all("To", [])) != 1:
        return False
    senders = msg["From"].addresses
    if len(senders) != 1 or domain(senders[0].addr_spec) != expected:
        return False
    if not any(a.addr_spec.lower() == mailbox.lower() for a in msg["To"].addresses):
        return False
    subject = str(msg.get("Subject", "")).lower()
    if not re.search(r"\beiep14a\b", subject) or re.search(r"\beiep(?:13[a-z]|14[b-c])\b", subject):
        return False
    auth = msg.get_all("Authentication-Results", [])
    if not auth:
        return False
    result = str(auth[0]).lower()
    if result.split(";", 1)[0].strip() != domain(mailbox):
        return False
    return bool(re.search(r"\bdmarc=pass\b[^;]*\bheader\.from=" + re.escape(expected) + r"(?=[\s;]|$)", result) or re.search(r"\bdkim=pass\b[^;]*\bheader\.d=" + re.escape(expected) + r"(?=[\s;]|$)", result))


def payloads(msg):
    for part in msg.iter_attachments():
        name = (part.get_filename() or "").lower()
        data = part.get_payload(decode=True)
        if not isinstance(data, bytes) or len(data) > MAX:
            continue
        if name.endswith((".csv", ".txt", ".json")):
            yield data
        elif name.endswith(".zip"):
            try:
                with zipfile.ZipFile(io.BytesIO(data)) as z:
                    items = z.infolist()
                    if len(items) > 100 or sum(x.file_size for x in items) > MAX:
                        continue
                    for item in items:
                        if not item.is_dir() and item.filename.lower().endswith((".csv", ".txt", ".json")):
                            yield z.read(item)
            except (ValueError, RuntimeError, zipfile.BadZipFile, NotImplementedError):
                continue


def marker_state(imap):
    if imap.select(STATE, readonly=True)[0] != "OK":
        ok(imap.create(STATE))
        ok(imap.select(STATE, readonly=True))
    state = {}
    for uid in ok(imap.uid("search", None, "ALL"))[0].split():
        parts = ok(imap.uid("fetch", uid, "(BODY.PEEK[])"))
        raw = next(x[1] for x in parts if isinstance(x, tuple))
        obj = json.loads(email.message_from_bytes(raw, policy=policy.default).get_content())
        state[obj["retailer"]] = max(state.get(obj["retailer"], ""), obj["date"])
    return state


def send_due(imap, mailbox, password, host, state):
    today = dt.datetime.now(dt.timezone.utc).date()
    due = [c for c in CONTACTS if not (last := max(c["initialRequestDate"], state.get(c["retailer"], ""))) or (today - dt.date.fromisoformat(last)).days >= 90]
    if not due or os.environ.get("TARIFF_SEND_ENABLED") != "true":
        return 0
    sent = 0
    with smtplib.SMTP_SSL(host, 465, context=ssl.create_default_context(), timeout=30) as smtp:
        smtp.login(mailbox, password)
        for contact in due:
            msg = EmailMessage()
            msg["From"], msg["To"], msg["Subject"] = mailbox, contact["email"], SUBJECT
            msg.set_content(BODY)
            marker = EmailMessage()
            marker["Subject"] = "PowerSlop reservation"
            marker.set_content(json.dumps({"retailer": contact["retailer"], "date": today.isoformat()}))
            # Reserve before sending: an uncertain submission is never automatically repeated within the cooldown.
            ok(imap.append(STATE, None, None, marker.as_bytes()))
            smtp.send_message(msg, from_addr=mailbox, to_addrs=[contact["email"]])
            sent += 1
    return sent


def collect(imap, mailbox, host, folder):
    ok(imap.select("INBOX", readonly=True))
    # Search only the dedicated address and relevant subject; inspect headers before reading attachments.
    if not re.fullmatch(r"[A-Za-z0-9._+%-]+@[A-Za-z0-9.-]+", mailbox):
        raise RuntimeError("invalid mailbox")
    uids = ok(imap.uid("search", None, "TO", '"' + mailbox + '"', "SUBJECT", '"EIEP14A"'))[0].split()
    allowed = {domain(c["email"]): str(i) for i, c in enumerate(CONTACTS)}
    n = 0
    for uid in uids:
        parts = ok(imap.uid("fetch", uid, "(RFC822.SIZE BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT AUTHENTICATION-RESULTS)])"))
        raw = next((x[1] for x in parts if isinstance(x, tuple)), b"")
        size = next((re.search(rb"RFC822.SIZE (\d+)", x[0]) for x in parts if isinstance(x, tuple)), None)
        if not size or int(size.group(1)) > MAX * 2:
            continue
        header = email.message_from_bytes(raw, policy=policy.default)
        sender = header.get("From")
        if not sender or len(sender.addresses) != 1:
            continue
        d = domain(sender.addresses[0].addr_spec)
        if d not in allowed or not trusted_reply(header, mailbox, host, d):
            continue
        parts = ok(imap.uid("fetch", uid, "(BODY.PEEK[])"))
        raw = next(x[1] for x in parts if isinstance(x, tuple))
        msg = email.message_from_bytes(raw, policy=policy.default)
        if not trusted_reply(msg, mailbox, host, d):
            continue
        for data in payloads(msg):
            if not (data.lstrip().startswith(b"HDR,PRCSCHD,") or data.lstrip().startswith(b"{")):
                continue
            name = allowed[d] + "-" + hashlib.sha256(data).hexdigest() + ".eiep"
            (folder / name).write_bytes(data)
            n += 1
    return n


def main():
    mailbox, password, host = (os.environ.pop(x) for x in ("TARIFF_MAIL_ADDRESS", "TARIFF_MAIL_PASSWORD", "TARIFF_MAIL_HOST"))
    with tempfile.TemporaryDirectory() as directory:
        folder = Path(directory)
        with imaplib.IMAP4_SSL(host, 993, ssl_context=ssl.create_default_context(), timeout=30) as imap:
            ok(imap.login(mailbox, password))
            state = marker_state(imap)
            sent = send_due(imap, mailbox, password, host, state)
            count = collect(imap, mailbox, host, folder)
        result = subprocess.run([str(ROOT / "bin/powerslop"), "public-catalogue", str(folder), str(ROOT / "automation/tariff-contacts.json"), str(ROOT / "public-tariffs.sqlite")], capture_output=True, timeout=180)
        if result.returncode:
            raise RuntimeError("public catalogue build failed")
        # The output is the only file eligible for upload. Verify it in this
        # secret-bearing process without sending credentials to another program.
        from verify_public import verify
        output = ROOT / "public-tariffs.sqlite"
        verify(output)
        published = output.read_bytes().lower()
        for private in (mailbox, password):
            if private and private.encode().lower() in published:
                output.unlink(missing_ok=True)
                raise RuntimeError("private material in public output")
        print(f"Requests submitted: {sent}; candidate attachments: {count}")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        # No exception strings or tracebacks: mail servers and parsing errors can contain private data.
        print("Dedicated tariff mailbox workflow failed; no private diagnostics published.")
        raise SystemExit(1) from None
