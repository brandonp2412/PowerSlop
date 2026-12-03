import datetime as dt
import unittest
from email.message import EmailMessage
from onboarding_mail import classify

class OnboardingMailTests(unittest.TestCase):
    def test_confirmation_and_identity(self):
        msg=EmailMessage()
        msg['From']='admin@local.energy'
        msg['To']='customer@example.invalid'
        msg['Subject']='Welcome to Local Energy – Your Electricity Supply Has Been Switched'
        msg['Date']='Wed, 2 Dec 2026 00:00:00 +0000'
        msg['Authentication-Results']='mx.example.invalid; dkim=pass header.d=local.energy'
        msg.set_content('Your supply has successfully switched.\nAccount number: */DEMO123\nInstall address: */Example Street, Example City\nLocal Energy plan: */Standard\nSwitch date: */2026-12-02')
        cfg={'account':'customer@example.invalid','trustedAuthserv':'mx.example.invalid','dkimDomain':'local.energy','installAddress':'Example Street, Example City','applicationSubmittedAt':'2026-12-01T00:00:00Z'}
        now=dt.datetime(2026,12,3,tzinfo=dt.timezone.utc)
        self.assertEqual(classify(msg,cfg,now)['state'],'supply-switched')
        self.assertIsNone(classify(msg,{**cfg,'installAddress':'Different Street'},now))
        self.assertIsNone(classify(msg,{**cfg,'trustedAuthserv':'other.example.invalid'},now))
        self.assertIsNone(classify(msg,{**cfg,'applicationSubmittedAt':'2026-12-03T00:00:00Z'},now))
