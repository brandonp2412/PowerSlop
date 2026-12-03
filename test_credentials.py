import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from credentials import (
    CredentialError,
    mail_transport,
    resolve,
    resolve_secret,
    settings,
)


class CredentialsTest(unittest.TestCase):
    def test_manager_commands_and_no_shell(self):
        for provider,expected in (
            ("aliasvault",["avc","get","--field","password","demo"]),
            ("bitwarden",["bw","get","password","demo"]),
            ("rbw",["rbw","get","demo"]),
            ("1password",["op","item","get","demo","--fields","label=password","--reveal"])):
            seen=[]
            result=resolve_secret({"provider":provider,"item":"demo","field":"password"},lambda argv, seen=seen: seen.append(argv) or "synthetic")
            self.assertEqual(seen,[expected])
            self.assertEqual(result,"synthetic")
        with self.assertRaises(CredentialError):
            resolve_secret({"provider":"aliasvault","item":"--help","field":"password"})
    def test_references_and_private_settings(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/"data";path.mkdir()
            f=path/"credentials.json"
            f.write_text(json.dumps({"secrets":{"demo":{"provider":"env","name":"POWERSLOP_TEST_SECRET"}}}))
            f.chmod(0o600)
            with patch.dict(os.environ,{"POWERSLOP_TEST_SECRET":"synthetic"}):
                self.assertEqual(resolve({"account":{"secretRef":"demo"}},settings(d)),{"account":"synthetic"})
            f.chmod(0o644)
            with self.assertRaises(CredentialError):settings(d)
    def test_smtp_profile_offline_and_tls(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/"data";path.mkdir()
            f=path/"credentials.json";f.write_text(json.dumps({"smtpProfiles":{"demo":{"host":"smtp.example.invalid","port":587,"security":"starttls","username":"demo","from":"sender@example.invalid","password":"synthetic"}}}));f.chmod(0o600)
            with patch("credentials.smtplib.SMTP") as smtp:
                mail_transport(d,"demo",check=True)
                smtp.assert_not_called()
                client=smtp.return_value
                mail_transport(d,"demo","receiver@example.invalid",b"From: sender@example.invalid\r\nTo: receiver@example.invalid\r\n\r\nExample\r\n")
                self.assertEqual([c[0] for c in client.method_calls],["ehlo","starttls","ehlo","login","sendmail"])
            with self.assertRaises(CredentialError):
                mail_transport(d,"demo","receiver@example.invalid",b"From: other@example.invalid\r\nTo: receiver@example.invalid\r\n\r\nExample\r\n")
    def test_legacy_msmtp(self):
        with tempfile.TemporaryDirectory() as d, patch("credentials.subprocess.run") as run:
            mail_transport(d,"demo",check=True)
            self.assertIn("--pretend",run.call_args.args[0])
            self.assertIn("--tls-certcheck=on",run.call_args.args[0])

if __name__=="__main__":unittest.main()
