"""AST exact macOS corrective round only. Browser GUI and controlled dispatch are separate gates."""
import hashlib
import os
from pathlib import Path
import platform
import re
import subprocess
import sys
import tempfile

REVISION='52a0a52054c535d06ef84cac321984ca3e32fe52'
TREE='1ff795c721524c612472f72b1158adcd1041f1c6'
PINS={'arm64': ('316e336e44b7883d7b069a594a5f5e729260abf6413b0fbe88d8c9df9b2c157f', 22079125), 'x86_64': ('dfffb224d4266e15e00aa38a1905b1a2b6ccc68717849988f69d47f53d83adf3', 22313700)}
QA=Path(__file__).resolve().parent


def verified_sha(archive,target):
    expected,length=PINS[target]
    if archive.stat().st_size!=length or hashlib.sha256(archive.read_bytes()).hexdigest()!=expected:
        raise ValueError("Exact AST archive mismatch; launch NOT RUN")
    return expected,length


def execute(args,limit):
    result=subprocess.run([str(x) for x in args],stdin=subprocess.DEVNULL,capture_output=True,
                          text=True,timeout=limit,check=False)
    return result.returncode,result.stdout


def exercise(package,target,tmp):
    digest,size=verified_sha(package,target)
    print("EXACT_ARCHIVE PASS SHA-256:",digest)
    control=tmp/"controlled"
    control.mkdir()
    code,_=execute(["/usr/bin/ditto","-x","-k",package,control],60)
    if code!=0:
        raise ValueError("Exact archive extraction failed")
    res=control/"AST.app"/"Contents"/"Resources"
    python=res/"python"/"bin"/"python3.12"
    app=res/"app"
    code,output=execute([python,"-I","-B",QA/"controlled-launch.py",app],75)
    if code or output.strip()!="PACKAGED_CONTROLLED_DISPATCH_PASS":
        raise ValueError("Packaged controlled browser check failed")
    print("CONTROLLED_DISPATCH PASS: bundled exact app and listener; not browser GUI")
    code,output=execute([
        sys.executable,"-I","-B",QA/"qa_interactive_macos.py",
        "--product","AST","--arch","arm64" if target=="arm64" else "x64",
        "--archive",package,"--bytes",size,"--sha256",digest,
        "--disposable-gui-session","--rounds-authorized","1"
    ],180)
    first=output.splitlines()[0] if output else ""
    if code == 0 and re.fullmatch(r"PASS AST (?:arm64|x64) default (Safari|Chrome|Firefox|Edge): interactive app, browser window and JS title ready",first):
        print("INTERACTIVE_DEFAULT_BROWSER",first)
    elif code in (2,3) and re.fullmatch(r"(NOT_RUN|NOT_VERIFIED) [A-Z_]+",first):
        if (code==2 and not first.startswith("NOT_VERIFIED ")) or (code==3 and not first.startswith("NOT_RUN ")):
            raise ValueError("Inconsistent fixture result")
        print("INTERACTIVE_DEFAULT_BROWSER",first)
    else:
        raise ValueError("GUI fixture failed or could not prove its own result")


def main():
    repo=Path(sys.argv[1]).resolve(strict=True)
    target=sys.argv[2]
    if (sys.platform!="darwin" or target!=platform.machine() or target not in PINS or
        os.environ.get("RUNNER_ENVIRONMENT")!="github-hosted" or
        os.environ.get("GITHUB_REPOSITORY")!="BCM98/AST-Public" or
        os.environ.get("GITHUB_REF")!="refs/heads/qa/ast-browser-native-r2-mac" or
        os.environ.get("GITHUB_EVENT_NAME")!="push"):
        raise ValueError("Unexpected QA trigger/host")
    sys.path.insert(0,str(repo/"packaging"/"ast"))
    from build_macos import build
    with tempfile.TemporaryDirectory(prefix="ast-browser-r2-") as d:
        temp=Path(d).resolve()
        icons=temp/"icons";icons.mkdir()
        icon=subprocess.check_output(["git","-C",str(repo),"show",
            "c0a467aae6d2b3f2047e5bdaa9a800824dfa9d24:.ci/ast-macos/AST.icns"],timeout=45)
        (icons/"AST.icns").write_bytes(icon)
        package=build(repo,REVISION,TREE,temp,temp,target,icons)
        # Explicit checked orchestration rather than replacing a previous call by its spelling.
        exercise(package,target,temp)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("AST Mac QA failed:",str(exc) if isinstance(exc, ValueError) and str(exc) in {
            "Exact AST archive mismatch; launch NOT RUN","Exact archive extraction failed",
            "Packaged controlled browser check failed","Inconsistent fixture result",
            "GUI fixture failed or could not prove its own result","Unexpected QA trigger/host",
        } else type(exc).__name__)
        raise SystemExit(1) from None
