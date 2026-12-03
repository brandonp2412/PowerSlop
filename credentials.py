"""Local-only credential and mail transport settings. Never log resolved values."""
import argparse
import json
import os
import re
import smtplib
import ssl
import subprocess
import sys
from email import policy
from email.parser import BytesParser
from pathlib import Path


class CredentialError(Exception):
    pass

def private_json(path):
    path = Path(path)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, "r") as stream:
        import stat
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077:
            raise CredentialError("Credential settings require a private regular file")
        return json.load(stream)

def settings(root):
    try:
        value = private_json(Path(root) / "data/credentials.json")
    except FileNotFoundError:
        return {"secrets": {}, "smtpProfiles": {}}
    if not isinstance(value, dict) or set(value) - {"secrets", "smtpProfiles"}:
        raise CredentialError("Invalid credential settings")
    for key in ("secrets", "smtpProfiles"):
        if not isinstance(value.get(key, {}), dict):
            raise CredentialError("Invalid credential settings")
    return value

def command(argv):
    try:
        result = subprocess.run(argv, stdin=subprocess.DEVNULL, capture_output=True,
                                text=True, timeout=20, check=True)
        return result.stdout.rstrip("\r\n")
    except (OSError, subprocess.SubprocessError):
        raise CredentialError("Credential manager unavailable or locked") from None

def resolve_secret(spec, run=command):
    if not isinstance(spec, dict):
        raise CredentialError("Invalid secret reference")
    provider = spec.get("provider")
    if provider == "env":
        name = spec.get("name", "")
        if set(spec) != {"provider", "name"} or not isinstance(name,str) or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", name):
            raise CredentialError("Invalid environment reference")
        value = os.environ.get(name, "")
    elif provider in ("aliasvault", "bitwarden", "rbw", "1password"):
        item, field = spec.get("item"), spec.get("field")
        if set(spec) != {"provider", "item", "field"} or not isinstance(item, str) or not item or item.startswith("-") or any(c in item for c in "\r\n\x00") or field not in ("password", "username", "notes"):
            raise CredentialError("Invalid password manager item reference")
        if provider == "aliasvault":
            value = run(["avc", "get", "--field", field, item])
        elif provider == "bitwarden":
            value = run(["bw", "get", field, item])
        elif provider == "rbw":
            if field != "password":
                raise CredentialError("rbw supports password references only")
            value = run(["rbw", "get", item])
        else:
            # 1Password field names for a Login; use an explicit op item reference.
            value = run(["op", "item", "get", item, "--fields", "label="+field, "--reveal"])
    else:
        raise CredentialError("Unsupported credential provider")
    if not isinstance(value, str) or not value.strip() or "\x00" in value:
        raise CredentialError("Credential missing or empty")
    return value

def resolve(value, config, run=command):
    if isinstance(value, dict):
        if "secretRef" in value:
            if set(value) != {"secretRef"} or not isinstance(value["secretRef"], str):
                raise CredentialError("Invalid secret reference")
            spec = config.get("secrets", {}).get(value["secretRef"])
            if spec is None:
                raise CredentialError("Unknown named credential")
            return resolve_secret(spec, run)
        return {k: resolve(v, config, run) for k,v in value.items()}
    if isinstance(value,list):
        return [resolve(v,config,run) for v in value]
    return value

def profile(root, account):
    config = settings(root)
    profiles = config.get("smtpProfiles", {})
    if account not in profiles:
        return None
    raw = profiles[account]
    if not isinstance(raw,dict) or set(raw) != {"host","port","security","username","from","password"}:
        raise CredentialError("Invalid SMTP profile")
    p = resolve(raw,config)
    if not isinstance(p["host"],str) or not re.fullmatch(r"[A-Za-z0-9.-]+",p["host"]) or type(p["port"]) is not int or not 1<=p["port"]<=65535 or p["security"] not in ("implicit-tls","starttls"):
        raise CredentialError("Invalid SMTP server or TLS settings")
    for field in ("username","from","password"):
        if not isinstance(p[field],str) or not p[field] or any(c in p[field] for c in "\r\n\x00"):
            raise CredentialError("Invalid SMTP credentials or sender")
    if not re.fullmatch(r"[^\s@<>]+@[^\s@<>]+",p["from"]):
        raise CredentialError("Invalid SMTP sender")
    return p

def mail_transport(root, account, recipient=None, message=None, check=False):
    if not isinstance(account,str) or not account or any(c in account for c in "\r\n\x00"):
        raise CredentialError("Invalid SMTP profile name")
    p = profile(root, account)
    if p is None:
        argv = ["msmtp", "--account="+account, "--tls=on", "--tls-certcheck=on"]
        if check:
            argv += ["--pretend", "--", "nobody@example.invalid"]
            message = b"From: nobody@example.invalid\r\nTo: nobody@example.invalid\r\nSubject: Configuration check\r\n\r\nTest\r\n"
        else:
            argv += ["--",recipient]
        try:
            subprocess.run(argv,input=message,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=40,check=True)
        except (OSError,subprocess.SubprocessError):
            raise CredentialError("SMTP configuration check failed" if check else "SMTP submission outcome uncertain") from None
        return
    if check:
        return # offline configuration and credential availability only
    parsed = BytesParser(policy=policy.default).parsebytes(message)
    if len(parsed.get_all("From",[])) != 1 or str(parsed["From"]) != p["from"] or len(parsed.get_all("To",[])) != 1 or str(parsed["To"]) != recipient:
        raise CredentialError("SMTP sender or recipient mismatch")
    context = ssl.create_default_context()
    try:
        if p["security"] == "implicit-tls":
            client = smtplib.SMTP_SSL(p["host"],p["port"],timeout=30,context=context)
        else:
            client = smtplib.SMTP(p["host"],p["port"],timeout=30)
        with client:
            if p["security"] == "starttls":
                client.ehlo()
                client.starttls(context=context)
                client.ehlo()
            client.login(p["username"],p["password"])
            client.sendmail(p["from"],[recipient],message)
    except (OSError,smtplib.SMTPException):
        raise CredentialError("SMTP submission outcome uncertain") from None

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action",choices=["resolve","check-smtp","send"])
    parser.add_argument("--root",required=True)
    parser.add_argument("--account")
    parser.add_argument("--recipient")
    args = parser.parse_args()
    try:
        if args.action == "resolve":
            if sys.stdout.isatty():
                raise CredentialError("Refusing to print secrets to a terminal")
            json.dump(resolve(json.load(sys.stdin),settings(args.root)),sys.stdout)
        elif args.action == "check-smtp":
            mail_transport(args.root,args.account,check=True)
        else:
            if not args.recipient or not re.fullmatch(r"[^\s@<>]+@[^\s@<>]+",args.recipient):
                raise CredentialError("Invalid SMTP recipient")
            mail_transport(args.root,args.account,args.recipient,sys.stdin.buffer.read())
    except (CredentialError, OSError, ValueError, TypeError):
        print("Credential or mail transport operation failed; check private settings and unlocked manager",file=sys.stderr)
        return 1
    return 0

if __name__ == "__main__":
    sys.exit(main())
