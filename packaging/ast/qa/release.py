"""Publish only three current-job binaries of this single release; never replace an old release."""
import hashlib,json,os,re,subprocess,sys,tempfile
from pathlib import Path
TAG="v1.2.0-preview.3";REPO="BCM98/AST-Public"
NAMES={"win":"AST-1.2.0-preview.3-Windows-x64-Branded-Setup.exe",**{a:f"AST-1.2.0-preview.3-macOS-{a}-Preview.zip" for a in ("arm64","x86_64")}}
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def req(ok,msg):
    if not ok:raise ValueError(msg)
def run(*args):return subprocess.check_output(args,text=True).strip()
def main(root):
    commit=os.environ["GITHUB_SHA"];tree=run("git","rev-parse","HEAD^{tree}")
    req(os.environ.get("GITHUB_ACTIONS")=="true" and os.environ.get("GITHUB_REPOSITORY")==REPO and os.environ.get("GITHUB_REF")=="refs/heads/publish/ast-1.2.0-preview.3" and os.environ.get("GITHUB_EVENT_NAME") in ("push","create"),"wrong trigger")
    req(run("git","rev-parse","HEAD")==commit and re.fullmatch(r"[a-f0-9]{40}",commit),"wrong source")
    req(run("gh","api",f"repos/{REPO}/branches/main","--jq",".commit.sha")==commit,"tag not exact public main")
    req(Path("VERSION").read_text().strip()=="1.2.0-preview.3","wrong version")
    files=[]
    for target,name in NAMES.items():
        d=root/("candidate-"+target);r=json.loads((d/(target+".json")).read_text()); f=d/name
        req(set(x.name for x in d.iterdir())=={name,target+".json"} and not f.is_symlink() and f.is_file(),"unexpected package")
        req(r==dict(file=name,sha256=sha(f),bytes=f.stat().st_size,commit=commit,tree=tree,target=target),"unverified package")
        files.append(f)
    # Paginate authenticated releases (includes drafts) to avoid replacing one.
    all_tags=run("gh","api","--paginate",f"repos/{REPO}/releases?per_page=100","--jq",".[].tag_name").splitlines()
    req(TAG not in all_tags,"release already exists; left untouched")
    # Fail closed rather than accepting or moving any pre-existing tag.
    match=run("git","ls-remote","--refs","https://github.com/"+REPO+".git","refs/tags/"+TAG)
    req(not match,"tag already exists; left untouched")
    with tempfile.TemporaryDirectory() as td:
        t=Path(td);sums=t/"SHA256SUMS.txt";sums.write_text("".join(f"{sha(p)}  {p.name}\n" for p in sorted(files)))
        files.append(sums)
        notes=("AST 1.2 Preview 3: Đào Nguyên 3D, optional GitHub star, and scoped tool setup. "
               "Unsigned Windows x64 installer and unsigned/unnotarized macOS app archives. "
               "Never bypass OS warnings. Existing installations and third-party editors are not silently replaced.\n"
               f"Source commit: {commit}; Git tree: {tree}. Native checks: https://github.com/{REPO}/actions/runs/"+os.environ["GITHUB_RUN_ID"])
        req(run("gh","api",f"repos/{REPO}/branches/main","--jq",".commit.sha")==commit,"main changed before creating tag")
        run("gh","api","--method","POST",f"repos/{REPO}/git/refs","-f","ref=refs/tags/"+TAG,"-f","sha="+commit)
        req(run("gh","api",f"repos/{REPO}/git/ref/tags/{TAG}","--jq",".object.sha")==commit,"tag did not resolve to approved SHA")
        run("gh","release","create",TAG,*map(str,files),"--repo",REPO,"--draft","--prerelease","--verify-tag","--title","AST 1.2 Preview 3 – Đào Nguyên","--notes",notes)
        check=t/"readback";check.mkdir()
        run("gh","release","download",TAG,"--repo",REPO,"--dir",str(check))
        req({p.name:sha(p) for p in files}=={p.name:sha(p) for p in check.iterdir()},"release readback failure; left draft")
        req(run("gh","api",f"repos/{REPO}/branches/main","--jq",".commit.sha")==commit,"main changed; left draft")
        run("gh","release","edit",TAG,"--repo",REPO,"--draft=false","--prerelease","--latest=false")
if __name__=="__main__": main(Path(sys.argv[1]))
