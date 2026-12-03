"""Archive retailer EIEP attachments from the approved outreach threads. Never execute attachments."""
import email
import email.policy
import hashlib
import io
import json
import os
import pathlib
import re
import subprocess
import zipfile

HOME=pathlib.Path.home()
ROOT=pathlib.Path(os.environ.get("POWERSLOP_HOME",HOME/"powerslop"))
OUT=ROOT/"data"/"incoming"
DOMAINS={"powershop.co.nz","contactenergy.co.nz","contact.co.nz","mercury.co.nz","genesisenergy.co.nz","meridianenergy.co.nz","electrickiwi.co.nz","octopusenergy.nz","ecotricity.co.nz","novaenergy.co.nz","pulseenergy.co.nz"}
# Official participant-register and retailer-site domains; tariff attachments remain
# untrusted until the existing parser and per-ICP review approve them.
DOMAINS.update({"2degrees.nz","wiseprepay.co.nz","forourgood.nz","hanergy.nz","simplyenergy.co.nz","communitypower.co.nz","gallagherandco.co.nz","adonisenergy.net","deepenergy.co.nz","cnergy.co.nz","powerhubgroup.com","poweredge.nz","aoteaenergy.com","ecosmart.co.nz","telnetnz.co.nz","lodestoneenergy.co.nz","lodestone.co.nz","pauatothepeople.co.nz","tensor.co.nz","toastelectric.nz","local.energy","globug.co.nz"})
LIMIT=32*1024*1024
# Some retailers start a new thread with a different subject.
REPLY_SUBJECTS={"mercury.co.nz":{"your requested electricity pricing information"}}
def approved_reply(domain,subject):
    domain=domain.lower()
    if not any(domain==x or domain.endswith("."+x) for x in DOMAINS):return False
    subject=" ".join(subject.lower().split())
    if re.search(r"\beiep(?:13a|14a)\b",subject):return True
    return any((domain==d or domain.endswith("."+d)) and subject in ss for d,ss in REPLY_SUBJECTS.items())

def expected(data):
    head=data[:400].lstrip(b"\xef\xbb\xbf \t\r\n")
    return head.startswith((b"HDR,ICPCONS,",b"HDR,PRCSCHD,")) or (head.startswith(b"{") and re.search(rb'"FileType"\s*:\s*"PRCSCHD"',head))
def payloads(name,data):
    if len(data)>LIMIT:return
    if name.lower().endswith(".zip"):
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                for f in z.infolist():
                    if not f.is_dir() and f.file_size<=LIMIT and f.filename.lower().endswith((".csv",".json",".txt")):
                        with z.open(f) as stream:
                            yield f.filename,stream.read(LIMIT+1)
        except (ValueError,zipfile.BadZipFile,RuntimeError):return
    else:yield name,data
def main():
    OUT.mkdir(parents=True,exist_ok=True,mode=0o700)
    cmd=["notmuch","--config="+str(HOME/".config/notmuch-config"),"search","--output=files",'date:2026-12-01.. and (subject:EIEP13A or subject:EIEP14A or subject:"Your requested electricity pricing information")']
    for filename in subprocess.check_output(cmd,text=True).splitlines():
        m=email.message_from_bytes(pathlib.Path(filename).read_bytes(),policy=email.policy.default)
        address=email.utils.parseaddr(m.get("From",""))[1].lower()
        domain=address.rsplit("@",1)[-1]
        if not approved_reply(domain,str(m.get("Subject",""))):continue
        for part in m.iter_attachments():
            name=part.get_filename() or "attachment"
            for n,data in payloads(name,part.get_payload(decode=True) or b""):
                if len(data)>LIMIT or not expected(data):continue
                digest=hashlib.sha256(data).hexdigest()
                file=OUT/(digest+".eiep")
                meta=OUT/(digest+".json")
                if not file.exists():file.write_bytes(data);file.chmod(0o600)
                if not meta.exists():meta.write_text(json.dumps({"sender":address,"message_id":str(m.get("Message-ID","")),"received":str(m.get("Date","")),"filename":n,"sha256":digest},indent=2));meta.chmod(0o600)
                print(file)
if __name__=="__main__":main()
