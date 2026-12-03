import unittest

from incoming import approved_reply, expected


class IncomingTests(unittest.TestCase):
    def test_mercury_new_thread(self):
        self.assertTrue(approved_reply("mercury.co.nz","Your requested electricity pricing information"))
        self.assertFalse(approved_reply("unrelated.co.nz","Your requested electricity pricing information"))
        self.assertFalse(approved_reply("mercury.co.nz.evil.test","Your requested electricity pricing information"))
        self.assertFalse(approved_reply("mercury.co.nz","Your monthly invoice"))
    def test_contact_sender_and_format(self):
        self.assertTrue(approved_reply("contact.co.nz","Re: EIEP14A request"))
        self.assertTrue(expected(b"HDR,PRCSCHD,1.0,TRUS,TRUS,ANY"))
        self.assertFalse(expected(b"not a tariff"))

if __name__=="__main__":unittest.main()
