import datetime as dt
from email.message import EmailMessage
import unittest
from credit_consent import match,compose
from tariff_requests import add_icp
class ConsentTests(unittest.TestCase):
    def setUp(self):
        self.now=dt.datetime(2026,12,2,3,tzinfo=dt.timezone.utc)
        self.cfg={"consentEnabled":True,"applicationId":"test","applicationSubmittedAt":"2026-12-01T00:00:00Z","consentExpiresAt":"2026-12-10T00:00:00Z","sender":"admin1@local.energy","account":"customer@example.com","subject":"Credit Check Consent","trustedAuthserv":"mx.example.com","dkimDomain":"signed.example.com","messageId":"<request@example.com>"}
        self.m=EmailMessage()
        for k,v in {"From":self.cfg["sender"],"To":self.cfg["account"],"Subject":self.cfg["subject"],"Date":"Wed, 02 Dec 2026 01:00:00 +0000","Message-ID":self.cfg["messageId"],"Authentication-Results":"mx.example.com; dkim=pass (2048-bit key; unprotected) header.d=signed.example.com"}.items(): self.m[k]=v
        self.m.set_content("Please confirm consent YES or NO for a Centrix credit check.")
    def test_matching(self):
        self.assertTrue(match(self.m,self.cfg,self.now))
        self.assertEqual(compose(self.m,self.cfg).get_content().strip(),"YES")
    def test_disabled(self):
        self.cfg["consentEnabled"]=False
        self.assertFalse(match(self.m,self.cfg,self.now))
    def test_spoof(self):
        self.m.replace_header("Authentication-Results","mx.example.com; dkim=pass header.d=evil.example.com")
        self.assertFalse(match(self.m,self.cfg,self.now))
    def test_wrong_reply_to(self):
        self.m["Reply-To"]="evil@example.com"
        self.assertFalse(match(self.m,self.cfg,self.now))
    def test_expired(self):
        self.assertFalse(match(self.m,self.cfg,self.now+dt.timedelta(days=20)))
    def test_wrong_message(self):
        self.cfg["messageId"]="<another@example.com>"
        self.assertFalse(match(self.m,self.cfg,self.now))
    def test_icp(self):
        body=add_icp("Please send rates.","0000000000AA000")
        self.assertIn("0000000000AA000",body)
        self.assertEqual(add_icp(body,"0000000000AA000"),body)
if __name__=="__main__":unittest.main()
