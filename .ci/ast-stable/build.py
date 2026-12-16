"""Compile a per-user Windows side-by-side AST installer, without a signing key.

Trust inputs are the caller's reviewed extracted Windows media and exact expected
whole-media digest map. Use --qa-fixture only on the pinned preview2 build. To
make an unattended compatible production installer, first prepare exact reviewed
media for the stable version with the release verification pins already built in.
"""
import argparse
import ast
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE/"recipe"))
from release_layout import APPDIR, HEX, check, member, plain, sha, verify_payload, version

PINNED_PREVIEW_TREE = "8e0f28af41682d37f576591e4269d2464e1cb953"


def signed_setting(path, setting):
    for x in ast.parse(path.read_text(encoding="utf-8")).body:
        if isinstance(x,ast.Assign) and any(isinstance(n,ast.Name) and n.id==setting for n in x.targets):
            return ast.literal_eval(x.value)
    raise ValueError(f"missing {setting}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--media",type=Path,required=True)
    parser.add_argument("--expected",type=Path,required=True)
    parser.add_argument("--version",required=True)
    parser.add_argument("--signer",default="",help="SHA-256 DER leaf certificate pin, public only")
    parser.add_argument("--release-modulus",default="",help="Publisher RSA-3072 modulus, public only (QA override)")
    parser.add_argument("--makensis",type=Path,required=True)
    parser.add_argument("--out",type=Path,required=True)
    parser.add_argument("--qa-fixture",action="store_true",help="Cloud-only candidate seeded from the sealed preview")
    a = parser.parse_args()
    native = version(a.version)
    check(all(n < 65536 for n in native),"PE_VERSION_LIMIT")
    expect = json.loads(a.expected.read_text(encoding="utf-8"))
    media = plain(a.media.resolve(), file=False)
    actual = {p.relative_to(media).as_posix():sha(plain(p,file=True)) for p in media.rglob("*") if p.is_file()}
    check(actual == expect, "MEDIA_HASH_MISMATCH")
    old_ver = (media/"app"/"VERSION").read_text(encoding="utf-8").strip()
    known_pin = signed_setting(media/"app"/"core"/"after_exit.py","PUBLISHER_CERT_SHA256")
    release_pin = signed_setting(media/"app"/"core"/"updates.py","PUBLISHER_MODULUS")
    if a.signer:
        check(HEX.fullmatch(a.signer),"BAD_PUBLIC_CERT_PIN")
    if a.qa_fixture:
        check(old_ver=="1.2.0-preview.2" and json.loads((media/"WINDOWS-DRAFT-SHA256.json")
              .read_text(encoding="utf-8"))["source_tree"]==PINNED_PREVIEW_TREE, "WRONG_QA_SOURCE")
        if a.release_modulus or a.signer:
            check(a.signer and re.fullmatch(r"[89a-fA-F][0-9a-fA-F]{766}[13579bBdDfF]",a.release_modulus),"MISSING_QA_PINS")
    else:
        check(old_ver==a.version and a.signer and a.signer==known_pin and
              re.fullmatch(r"[89a-fA-F][0-9a-fA-F]{766}[13579bBdDfF]",release_pin) and not a.release_modulus,
              "REVIEWED_STABLE_MEDIA_WITH_PINS_REQUIRED")
        check(sha(media/"app"/"core"/"stable_lease.py")==sha(HERE/"recipe"/"stable_lease.py") and
              sha(media/"app"/"release_layout.py")==sha(HERE/"recipe"/"release_layout.py") and
              (media/"app"/"core"/"after_exit.py").read_text(encoding="utf-8").count("stable_activity_path(ROOT)")==2,
              "SHARED_STABLE_LEASE_REQUIRED")

    out = plain(a.out.resolve())
    out.mkdir(exist_ok=False)
    source = out/"media"
    data = source/"payload"
    data.mkdir(parents=True)
    for name in actual:
        if name.startswith(("app/","runtime/","vendorpy/")) or name == "NSIS-COPYRIGHT.txt":
            rel = member(name)
            copy = data/rel
            copy.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(media/rel, copy)
    for f in ("release_layout.py","release_dispatch.py"):
        shutil.copyfile(HERE/"recipe"/f,data/f)
    shutil.copyfile(HERE/"recipe"/"install_release.py",source/"install_release.py")

    if a.qa_fixture:
        (data/"app"/"VERSION").write_text(a.version+"\n")
        stable = data/"app"/"core"/"stable_lease.py"
        shutil.copyfile(HERE/"recipe"/"stable_lease.py",stable)
        helper = data/"app"/"core"/"after_exit.py"
        update = helper.read_text(encoding="utf-8").replace(
            "from .win_gate import locked_setup, session_lock",
            "from .win_gate import locked_setup, session_lock\nfrom .stable_lease import stable_activity_path"
        ).replace('session_lock(ROOT / "VERSION"', 'session_lock(stable_activity_path(ROOT)')
        check(update.count("stable_activity_path(ROOT)")==2,"STALE_QA_OVERLAY")
        # Runtime ._pth maps app and vendorpy, not the version root. Include a
        # portable single-file layout helper beside app's stable lease.
        shutil.copyfile(HERE/"recipe"/"release_layout.py",data/"app"/"release_layout.py")
        helper.write_text(update,encoding="utf-8")
        if a.signer:
            for file,key,value in (
                ("after_exit.py","PUBLISHER_CERT_SHA256",a.signer),("updates.py","PUBLISHER_MODULUS",a.release_modulus)
            ):
                dest=data/"app"/"core"/file
                text,n=re.subn(f'(?m)^{key} = ""$',f'{key} = "{value}"',dest.read_text(encoding="utf-8"))
                check(n==1,"NONBLANK_QA_PIN")
                dest.write_text(text,encoding="utf-8")

    files = {p.relative_to(data).as_posix():{"size":p.stat().st_size,"sha256":sha(p)}
             for p in sorted(data.rglob("*")) if p.is_file()}
    verify_payload(data,files)
    inv = source/"inventory.json"
    inv.write_text(json.dumps({"version":a.version,"signer":a.signer,"files":files},
                              ensure_ascii=True,sort_keys=True),encoding="utf-8")
    candidate = out/f"AST-{a.version}-Windows-x64-Setup.exe"
    script = (HERE/"recipe"/"ast-stable.nsi.in").read_text(encoding="utf-8")
    for old,new in (("@VERSION@",a.version),("@OUT@",str(candidate)),("@MEDIA@",str(source)),("@INVENTORY_SHA@",sha(inv))):
        check(not any(x in new for x in ('"','$','\n','\r')),"UNSAFE_BUILD_PATH")
        script=script.replace(old,new.replace("\\","/"))
    for p in source.rglob("*"):
        if p.is_file():
            os.utime(p,(1797370000,1797370000))
    nsi=out/"build.nsi"
    nsi.write_text(script,encoding="utf-8")
    subprocess.run([str(a.makensis.resolve()),"-V2",str(nsi)],check=True,
                   env={**os.environ,"TZ":"UTC","SOURCE_DATE_EPOCH":"1797370000"})
    report={"sha256":sha(candidate),"bytes":candidate.stat().st_size,"version":a.version,
            "inventory_sha256":sha(inv),"payload_count":len(files),"qa_fixture":a.qa_fixture,
            "authenticode":"UNSIGNED","installer_not_run":True}
    (out/"build-proof.json").write_text(json.dumps(report,indent=2)+"\n")
    print(json.dumps(report))


if __name__=="__main__":
    main()
