"""Hermetic credential-to-SMTP integration tests with disposable synthetic vaults.

No real home directory, vault session, SMTP account or outbound mail is used.
Vault CLI fixtures exercise the exact subprocess protocol; they are not vendor
vault servers. Optional real-client testing is separate (see CREDENTIALS.md).
"""
import base64
import contextlib
import json
import os
import shutil
import socketserver
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent
REAL_AVC = shutil.which("avc")
FAKE_USER = "synthetic-user"
FAKE_PASSWORD = "synthetic-password-42!"
FAKE_BANK = "00-0000-0000000-00"
FROM = "sender@example.invalid"
TO = "receiver@example.invalid"
MESSAGE = f"From: {FROM}\r\nTo: {TO}\r\nSubject: Synthetic integration test\r\n\r\nTest only.\r\n".encode()

VAULT_CLI = r'''#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
tool = Path(sys.argv[0]).name
args = sys.argv[1:]
db = json.loads(Path(os.environ["POWERSLOP_TEST_VAULT"]).read_text())
if db.get("locked"):
    sys.exit(1)
if tool == "avc" and len(args) == 4 and args[:2] == ["get", "--field"]:
    field, item = args[2:]
elif tool == "bw" and len(args) == 3 and args[0] == "get":
    field, item = args[1:]
elif tool == "rbw" and len(args) == 2 and args[0] == "get":
    field, item = "password", args[1]
elif tool == "op" and len(args) == 6 and args[:2] == ["item", "get"] and args[3] == "--fields" and args[4].startswith("label=") and args[5] == "--reveal":
    item, field = args[2], args[4][6:]
else:
    sys.exit(2)
try:
    print(db["items"][item][field])
except KeyError:
    sys.exit(3)
'''

class Receiver(socketserver.StreamRequestHandler):
    """Minimal authenticated test-only SMTP sink; cannot relay anything."""
    def finish(self):
        try:
            super().finish()
        finally:
            if self.connection is not self.request:
                self.connection.close()

    def handle(self):
        secure = self.server.implicit
        authenticated = False
        sender = None
        recipient = None
        self.wfile.write(b"220 localhost synthetic SMTP\r\n")
        self.wfile.flush()
        while True:
            line = self.rfile.readline(65536)
            if not line:
                return
            cmd = line.decode("ascii", errors="replace").strip()
            verb, _, value = cmd.partition(" ")
            verb = verb.upper()
            if verb == "EHLO":
                response = b"250-localhost\r\n"
                response += b"250-AUTH PLAIN\r\n" if secure else b"250-STARTTLS\r\n"
                response += b"250 SIZE 100000\r\n"
            elif verb == "STARTTLS" and not secure:
                self.wfile.write(b"220 Ready to start TLS\r\n")
                self.wfile.flush()
                self.rfile.close()
                self.wfile.close()
                self.connection = self.server.tls.wrap_socket(self.connection, server_side=True)
                self.rfile = self.connection.makefile("rb")
                self.wfile = self.connection.makefile("wb")
                secure = True
                continue
            elif verb == "AUTH" and secure:
                try:
                    mechanism, encoded = value.split(" ", 1)
                    _, user, password = base64.b64decode(encoded, validate=True).split(b"\0")
                    authenticated = mechanism.upper() == "PLAIN" and user.decode() == FAKE_USER and password.decode() == FAKE_PASSWORD
                except (ValueError, UnicodeError):
                    authenticated = False
                response = b"235 Authenticated\r\n" if authenticated else b"535 Invalid credentials\r\n"
            elif verb == "MAIL" and authenticated:
                sender = value.lower().split(" ",1)[0]
                response = b"250 OK\r\n"
            elif verb == "RCPT" and authenticated and sender:
                recipient = value.lower()
                response = b"250 OK\r\n"
            elif verb == "DATA" and authenticated and recipient:
                self.wfile.write(b"354 End with dot\r\n")
                self.wfile.flush()
                chunks = []
                while True:
                    part = self.rfile.readline(65536)
                    if not part or part == b".\r\n":
                        break
                    chunks.append(part)
                self.server.received.append({"tls":secure, "sender":sender, "recipient":recipient, "body":b"".join(chunks)})
                response = b"250 Accepted synthetic message\r\n"
            elif verb == "QUIT":
                self.wfile.write(b"221 Bye\r\n")
                self.wfile.flush()
                return
            elif verb == "RSET":
                sender = recipient = None
                response = b"250 Reset\r\n"
            else:
                response = b"503 Authentication and TLS required\r\n"
            self.wfile.write(response)
            self.wfile.flush()

class Sink(socketserver.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = True
    def __init__(self, tls, implicit):
        self.tls = tls
        self.implicit = implicit
        self.received = []
        super().__init__(("127.0.0.1",0), Receiver)
    def get_request(self):
        sock, addr = super().get_request()
        sock.settimeout(5)
        if self.implicit:
            try:
                sock = self.tls.wrap_socket(sock, server_side=True)
            except ssl.SSLError:
                sock.close()
                raise OSError("test TLS handshake failed") from None
        return sock, addr

@contextlib.contextmanager
def smtp_sink(tls, implicit):
    with Sink(tls, implicit) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield server
        finally:
            server.shutdown()
            thread.join(timeout=5)

def private_write(path, data):
    path.write_text(json.dumps(data))
    path.chmod(0o600)

class VaultPipelineTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workspace = tempfile.TemporaryDirectory(prefix="powerslop-vault-e2e-")
        cls.root = Path(cls.workspace.name)
        cls.addClassCleanup(cls.workspace.cleanup)
        cls.bin = cls.root / "bin"
        cls.bin.mkdir(mode=0o700)
        cls.data = cls.root / "data"
        cls.data.mkdir(mode=0o700)
        cls.home = cls.root / "home"
        cls.home.mkdir(mode=0o700)
        cls.vault = cls.root / "vault.json"
        for binary in ("avc","bw","rbw","op"):
            path = cls.bin / binary
            path.write_text(VAULT_CLI)
            path.chmod(0o700)
        shutil.copyfile(ROOT/"credentials.py",cls.root/"credentials.py")
        shutil.copytree(ROOT/"providers",cls.root/"providers",ignore=shutil.ignore_patterns("*.test.mjs","__pycache__"))
        cls.cert = cls.root / "cert.pem"
        key = cls.root / "key.pem"
        subprocess.run(["openssl","req","-x509","-newkey","rsa:2048","-nodes","-days","1","-keyout",str(key),"-out",str(cls.cert),"-subj","/CN=localhost","-addext","subjectAltName=IP:127.0.0.1,DNS:localhost"],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=15)
        cls.tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        cls.tls.load_cert_chain(cls.cert,key)

    def setUp(self):
        self.env = {
            "PATH": str(self.bin)+os.pathsep+os.defpath,
            "HOME":str(self.home),
            "XDG_RUNTIME_DIR":str(self.home),
            "XDG_CONFIG_HOME":str(self.home),
            "XDG_DATA_HOME":str(self.home),
            "SSL_CERT_FILE":str(self.cert),
            "POWERSLOP_TEST_VAULT":str(self.vault),
            "POWERSLOP_TEST_SMTP":FAKE_PASSWORD,
            "POWERSLOP_TEST_BANK":FAKE_BANK,
        }
        self.items = {
            "mail": {"password":FAKE_PASSWORD, "username":FAKE_USER, "notes":"synthetic only"},
            "bank": {"password":FAKE_BANK},
        }
        private_write(self.vault,{"locked":False,"items":self.items})

    def config(self, provider, server, security):
        if provider == "env":
            secrets = {"mail":{"provider":"env","name":"POWERSLOP_TEST_SMTP"}, "bank":{"provider":"env","name":"POWERSLOP_TEST_BANK"}}
            password, bank = {"secretRef":"mail"}, {"secretRef":"bank"}
        elif provider == "local":
            secrets = {}
            password, bank = FAKE_PASSWORD, FAKE_BANK
        else:
            secrets = {name:{"provider":provider,"item":name,"field":"password"} for name in ("mail","bank")}
            password, bank = {"secretRef":"mail"}, {"secretRef":"bank"}
        private_write(self.data/"credentials.json",{"secrets":secrets,"smtpProfiles":{"fixture":{"host":"127.0.0.1","port":server.server_address[1],"security":security,"username":FAKE_USER,"from":FROM,"password":password}}})
        private_write(self.data/"bank-details.json",{"accountHolder":"Synthetic test","accountNumber":bank})

    def invoke(self,action,body=None,env=None):
        args = [sys.executable,str(self.root/"credentials.py"),action,"--root",str(self.root),"--account","fixture"]
        if action == "send":
            args += ["--recipient",TO]
        return subprocess.run(args, check=False, input=body, env=env or self.env, capture_output=True, timeout=15)

    def test_every_credential_source_to_real_smtp(self):
        for provider in ("aliasvault","bitwarden","rbw","1password","env","local"):
            for security in ("implicit-tls","starttls"):
                with self.subTest(provider=provider,security=security),smtp_sink(self.tls,security=="implicit-tls") as server:
                    self.config(provider,server,security)
                    check = self.invoke("check-smtp")
                    self.assertEqual(check.returncode,0,check.stderr)
                    self.assertEqual(server.received,[])
                    resolved = self.invoke("resolve",(self.data/"bank-details.json").read_bytes())
                    self.assertEqual(resolved.returncode,0,resolved.stderr)
                    self.assertEqual(json.loads(resolved.stdout)["accountNumber"],FAKE_BANK)
                    # The actual JS resolver crosses the Python process boundary.
                    js = 'import {loadDelegatedBankDetails} from "./providers/direct-debit-delegation.mjs"; const d={agreementVersion:1,accepted:true,acceptedAt:"2020-01-01T00:00:00Z",expiresAt:"2099-01-01T00:00:00Z",accountHolderAuthorized:true,scope:"confirmed-authorized-switches",allowedProviders:[],allowEmail:false,bankDetailsFile:"data/bank-details.json"}; const b=await loadDelegatedBankDetails(process.cwd(),d); if(b.accountNumber!=="00-0000-0000000-00")process.exit(2);'
                    r = subprocess.run(["node","--input-type=module","-e",js],cwd=self.root,env=self.env,capture_output=True,timeout=15,check=False)
                    self.assertEqual(r.returncode,0,r.stderr)
                    sent = self.invoke("send",MESSAGE)
                    self.assertEqual(sent.returncode,0,sent.stderr)
                    self.assertEqual(len(server.received),1)
                    self.assertTrue(server.received[0]["tls"])
                    self.assertEqual(server.received[0]["sender"],f"from:<{FROM}>")
                    self.assertEqual(server.received[0]["recipient"],f"to:<{TO}>")
                    self.assertEqual(server.received[0]["body"],MESSAGE)
                    self.assertNotIn(FAKE_PASSWORD.encode(),sent.stdout+sent.stderr+server.received[0]["body"])
                    print(f"PASS {provider:10} {security:12} vault reference -> JS/Python -> authenticated TLS SMTP",flush=True)

    @unittest.skipUnless(REAL_AVC, "real AliasVault CLI not installed")
    def test_real_aliasvault_client_and_seeded_agent(self):
        # Separate actual avc client and agent, with a synthetic in-memory
        # vault and no remote login. Never connect to the installed agent.
        executable = Path(REAL_AVC).resolve()
        python = executable.read_text().splitlines()[0].removeprefix("#!")
        if not Path(python).is_file():
            self.skipTest("Cannot locate the AliasVault CLI Python interpreter")
        agent = r"""
from avc import agent
import json, os, time
class SyntheticClient:
    def close(self): pass
class SyntheticState(agent.VaultState):
    def __init__(self,url):
        super().__init__(url)
        self.client = SyntheticClient()
        self.last_activity = time.monotonic()
        data=json.loads(os.environ["POWERSLOP_TEST_ITEMS"])
        self.items=[{"id":item,"name":item,"itemType":"Login","fieldValues":[{"fieldKey":"login."+k,"value":v} for k,v in fields.items()]} for item,fields in data.items()]
    def unlock(self,*args,**kwargs):
        raise PermissionError("Synthetic test agent does not contact any server")
    def _sync(self,*args,**kwargs):
        raise PermissionError("Synthetic test agent does not contact any server")
agent.VaultState=SyntheticState
agent.serve("https://vault.example.invalid/api")
"""
        env = dict(self.env)
        env["POWERSLOP_TEST_ITEMS"] = json.dumps(self.items)
        env["AVC_LOCK_POLICY"] = "idle"
        # Absolute real CLI path in the isolated bin directory; restore fixture
        # after this test so remaining tests are independent.
        wrapper = self.bin/"avc"
        wrapper.unlink()
        wrapper.symlink_to(executable)
        self.addCleanup(lambda: (wrapper.unlink(),wrapper.write_text(VAULT_CLI),wrapper.chmod(0o700)))
        proc = subprocess.Popen([python,"-c",agent],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        try:
            sock=self.home/"avc"/"agent.sock"
            for _ in range(100):
                if sock.is_socket():break
                if proc.poll() is not None:self.fail("Isolated AliasVault agent exited")
                time.sleep(.05)
            else:self.fail("Isolated AliasVault agent did not start")
            with smtp_sink(self.tls,True) as server:
                self.config("aliasvault",server,"implicit-tls")
                resolved=self.invoke("resolve",(self.data/"bank-details.json").read_bytes())
                self.assertEqual(resolved.returncode,0,resolved.stderr)
                self.assertEqual(json.loads(resolved.stdout)["accountNumber"],FAKE_BANK)
                sent=self.invoke("send",MESSAGE)
                self.assertEqual(sent.returncode,0,sent.stderr)
                self.assertEqual(len(server.received),1)
                self.assertTrue(server.received[0]["tls"])
                subprocess.run([str(executable),"lock"],env=self.env,check=True,capture_output=True,timeout=10)
                self.assertNotEqual(self.invoke("check-smtp").returncode,0)
                print("PASS real avc CLI + isolated seeded agent -> authenticated TLS SMTP; locked agent rejected",flush=True)
        finally:
            proc.terminate()
            try:proc.wait(timeout=5)
            except subprocess.TimeoutExpired:proc.kill();proc.wait()

    def test_locked_missing_wrong_and_untrusted(self):
        with smtp_sink(self.tls,True) as server:
            self.config("aliasvault",server,"implicit-tls")
            private_write(self.vault,{"locked":True,"items":self.items})
            self.assertNotEqual(self.invoke("check-smtp").returncode,0)
            self.assertNotEqual(self.invoke("send",MESSAGE).returncode,0)
            private_write(self.vault,{"locked":False,"items":{}})
            self.assertNotEqual(self.invoke("check-smtp").returncode,0)
            private_write(self.vault,{"locked":False,"items":{"mail":{"password":"wrong"}}})
            self.assertNotEqual(self.invoke("send",MESSAGE).returncode,0)
            private_write(self.vault,{"locked":False,"items":self.items})
            env=dict(self.env)
            env.pop("SSL_CERT_FILE")
            self.assertNotEqual(self.invoke("send",MESSAGE,env=env).returncode,0)
            self.assertEqual(server.received,[])
            print("PASS locked vault, missing item, incorrect password, untrusted certificate: no message accepted",flush=True)

if __name__ == "__main__":
    unittest.main(verbosity=2)
