import unittest
from email.message import EmailMessage
from tariff_mail import trusted_reply, payloads

class TariffMailTests(unittest.TestCase):
    def message(self):
        m = EmailMessage()
        m['From'] = 'rates@retailer.example'
        m['To'] = 'tariffs@example.test'
        m['Subject'] = 'Re: EIEP14A request'
        m['Authentication-Results'] = 'example.test; dmarc=pass header.from=retailer.example'
        m.set_content('Untrusted email body is not processed')
        return m

    def check(self, m):
        return trusted_reply(m, 'tariffs@example.test', 'mail.example.test', 'retailer.example')

    def test_authentication_and_scope(self):
        self.assertTrue(self.check(self.message()))
        for key, value in [('From','rates@attacker.example'),('To','personal@example.test'),('Subject','EIEP13A'),('Authentication-Results','evil.example; dmarc=pass header.from=retailer.example'),('Authentication-Results','example.test; dmarc=fail header.from=retailer.example')]:
            m = self.message()
            m.replace_header(key,value)
            self.assertFalse(self.check(m))

    def test_aligned_dkim(self):
        m = self.message()
        m.replace_header("Authentication-Results", "example.test; dkim=pass header.d=retailer.example")
        self.assertTrue(self.check(m))
        m.replace_header("Authentication-Results", "example.test; dkim=pass header.d=other.example")
        self.assertFalse(self.check(m))

    def test_attachment_only(self):
        m = self.message()
        m.add_attachment(b'private', maintype='application',subtype='pdf',filename='invoice.pdf')
        m.add_attachment(b'HDR,PRCSCHD,',maintype='application',subtype='octet-stream',filename='tariffs.csv')
        self.assertEqual(list(payloads(m)), [b'HDR,PRCSCHD,'])
