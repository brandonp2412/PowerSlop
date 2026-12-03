"""Poll for authenticated Local Energy onboarding messages and store state privately."""
import argparse
import datetime as dt
import email
import email.policy
import email.utils
import json
import os
import re
import subprocess
import unicodedata
from pathlib import Path

from automation_policy import load_policy
from credentials import resolve, settings
from credit_consent import address, instant


def normal(value):
    return ' '.join(re.findall(r'\w+', unicodedata.normalize('NFKC', value).casefold()))

def trusted(message, cfg):
    auth = message.get_all('Authentication-Results', [])
    if not auth:
        return False
    a = str(auth[0]).replace(chr(92)+'t', ' ').replace(chr(9), ' ')
    if a.split(';',1)[0].strip().lower() != cfg['trustedAuthserv'].lower():
        return False
    a = re.sub(r'\([^()]*\)', '', a)
    sender = address(message.get('From', ''))
    signer = cfg.get('creditDkimDomain', '') if sender == 'admin1@local.energy' else cfg['dkimDomain']
    if not signer:
        return False
    domain = re.escape(signer)
    return bool(re.search(r'(?:^|[;\s])dkim=pass\b[^;]*\bheader\.d='+domain+r'(?=\s|;|$)', a, re.IGNORECASE))

def classify(message, cfg, now):
    if not trusted(message, cfg):
        return None
    recipients = {a.lower() for _, a in email.utils.getaddresses(message.get_all('To', []))}
    if cfg['account'].lower() not in recipients:
        return None
    try:
        date = email.utils.parsedate_to_datetime(message['Date']).astimezone(dt.UTC)
    except (ValueError, TypeError, AttributeError):
        return None
    if not instant(cfg['applicationSubmittedAt']) <= date <= now:
        return None
    sender = address(message.get('From', ''))
    subject = str(message.get('Subject',''))
    if message.get('Reply-To') and address(message['Reply-To']) != sender:
        return None
    part = message.get_body(preferencelist=('plain',))
    if part is None:
        return None
    body = part.get_content()
    if cfg.get('fullName') and normal(cfg['fullName']) not in normal(body):
        return None
    if (
        sender == 'admin1@local.energy'
        and subject == 'Credit Check Consent – Local Energy Application'
        and all(x in body.casefold() for x in ('credit check', 'centrix', 'yes', 'no', 'consent'))
    ):
        return {'state':'credit-consent-requested'}
    if (
        sender == 'hello@local.energy'
        and subject == 'Welcome to Local Energy'
        and 'received your application' in body.casefold()
    ):
        return {'state':'application-received'}
    if sender == 'admin@local.energy' and subject == 'Welcome to Local Energy – Your Electricity Supply Has Been Switched':
        if 'successfully switched' not in body.casefold():
            return None
        account = re.search(r'Account number:\s*\*?/?\s*([A-Z0-9-]+)', body, re.IGNORECASE)
        date_match = re.search(r'Switch date:\s*\*?/?\s*(\d{4}-\d{2}-\d{2})', body, re.IGNORECASE)
        install = re.search(r'Install address:\s*\*?/?\s*([^\n]+)', body, re.IGNORECASE)
        plan = re.search(r'Local Energy plan:\s*\*?/?\s*([^\n]+)', body, re.IGNORECASE)
        if not all((account,date_match,install,plan)):
            return None
        if normal(cfg['installAddress']) != normal(install[1].rstrip(' */')):
            return None
        try:
            effective = dt.date.fromisoformat(date_match[1])
        except ValueError:
            return None
        return {'state':'supply-switched','accountNumber':account[1], 'effectiveDate':effective.isoformat(), 'plan':plan[1].rstrip(' */'), 'paymentSetup':'separate-unverified', 'portal':'not-available-at-discovery'}
    return None

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--poll', action='store_true', required=True)
    parser.parse_args()
    root = Path(os.environ.get('POWERSLOP_HOME', Path(__file__).resolve().parent))
    config = root/'data/onboarding-mail.json'
    if config.stat().st_mode & 0o077:
        raise SystemExit('Private configuration must have mode 0600')
    cfg = json.loads(config.read_text())
    if not re.fullmatch(r'[a-zA-Z0-9_-]{1,100}',cfg['applicationId']):
        raise SystemExit('Invalid application ID')
    journal = root/'data/onboarding-journal'/(cfg['applicationId']+'.json')
    submitted = json.loads(journal.read_text())
    if submitted['providerId'] != 'local-energy':
        raise SystemExit('Provider mismatch')
    cfg['applicationSubmittedAt'] = submitted['attemptedAt']
    application = root/'data/onboarding.json'
    if application.stat().st_mode & 0o077:
        raise SystemExit('Private application configuration must have mode 0600')
    approved = json.loads(application.read_text())
    approved['customer'] = resolve(approved['customer'], settings(root))
    auth = approved['authorization']
    if auth.get('applicationId') != cfg['applicationId'] or approved['providerId'] != 'local-energy' or approved['customer']['email'].lower() != cfg['account'].lower():
        raise SystemExit('Application and mailbox configuration mismatch')
    cfg['fullName'] = approved['customer']['fullName']
    maildir = Path(cfg['maildir']).resolve()
    query = 'from:local.energy and (subject:"Welcome to Local Energy" or subject:"Credit Check Consent")'
    cmd = ['notmuch','--config='+cfg['notmuchConfig'],'search','--output=files',query]
    candidates = []
    for item in subprocess.check_output(cmd,text=True).splitlines():
        path = Path(item).resolve()
        if not path.is_relative_to(maildir) or path.stat().st_size > 2_000_000:
            continue
        msg = email.message_from_bytes(path.read_bytes(),policy=email.policy.default)
        result = classify(msg,cfg,dt.datetime.now(dt.UTC))
        if result:
            candidates.append(result)
    rank = {'application-received':1,'credit-consent-requested':2,'supply-switched':3}
    dest = root/'data/onboarding-journal'/(cfg['applicationId']+'.mail.json')
    if dest.exists():
        candidates.append(json.loads(dest.read_text()))
    if candidates:
        result = max(candidates,key=lambda x:rank[x['state']])
        os.umask(0o077)
        temp = dest.with_suffix('.tmp')
        temp.write_text(json.dumps(result))
        os.replace(temp,dest)
        print(result['state'])
        if result['state'] == 'supply-switched' and load_policy(root)['allowDirectDebit'] and (root/'data/direct-debit-delegation.json').exists():
            subprocess.run(['node', str(root/'direct-debit.mjs')], cwd=root, check=True)

        if result['state'] == 'credit-consent-requested' and cfg.get('autoReplyCreditConsent') is True and load_policy(root)['allowCreditCheck']:
            # The separate helper checks the exact authorised application,
            # receiving MTA, signer, time window and one-shot SMTP journal.
            if auth.get('creditCheckApproved') is not True:
                raise SystemExit('Credit-check consent has not been authorised in advance')
            consent = root/'data/credit-consent.json'
            expiry = instant(cfg['applicationSubmittedAt']) + dt.timedelta(days=30)
            expected = {
                'account':cfg['account'], 'maildir':cfg['maildir'],
                'smtpAccount':cfg['smtpAccount'], 'consentEnabled':True,
                'autoReplyEnabled':True, 'applicationId':cfg['applicationId'],
                'applicationSubmittedAt':cfg['applicationSubmittedAt'],
                'consentExpiresAt':expiry.isoformat(),
                'sender':'admin1@local.energy',
                'subject':'Credit Check Consent – Local Energy Application',
                'trustedAuthserv':cfg['trustedAuthserv'], 'dkimDomain':cfg['creditDkimDomain'],
                'messageId':''
            }
            if consent.exists():
                if consent.stat().st_mode & 0o077:
                    raise SystemExit('Private credit consent configuration must have mode 0600')
                cc = json.loads(consent.read_text())
                if cc != expected:
                    raise SystemExit('Existing consent configuration differs; reconcile privately')
            else:
                with consent.open('x') as handle:
                    json.dump(expected,handle)
            subprocess.run(['python3', str(root/'credit_consent.py'), '--automatic'], env={**os.environ,'POWERSLOP_HOME':str(root)}, check=True)
    else:
        print('No matching authenticated onboarding message')
if __name__ == '__main__':
    main()
