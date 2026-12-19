"""Make one pinned package from this exact checkout and identify its output for CI."""
import hashlib,json,os,subprocess,sys
from pathlib import Path
def main(target,dest):
    root=Path(__file__).resolve().parents[3]; dest=dest.resolve()
    src=dest/"work";src.mkdir(parents=True);(dest/"release").mkdir();icons=dest/"icons";icons.mkdir()
    git=lambda *a:subprocess.check_output(["git","-C",root,*a])
    sha=git("rev-parse","HEAD").decode().strip();tree=git("rev-parse","HEAD^{tree}").decode().strip()
    if os.environ.get("GITHUB_SHA",sha)!=sha: raise ValueError("checkout SHA")
    build=root/"packaging/ast";inputs=dest/"inputs";inputs.mkdir()
    ref="b94c465ef29dc80bc3f918a43a5b82a57aec6653"
    owner="https://github.com/BCM98/AST-Public.git"
    if target=="win":
        entries={n:(ref,".ci/ast-branded-windows/branding/"+n) for n in ("ast.ico","ast-setup.ico")}
    else:entries={"AST.icns":("c0a467aae6d2b3f2047e5bdaa9a800824dfa9d24",".ci/ast-macos/AST.icns")}
    for name,(r,path) in entries.items():
        try: blob=git("show",r+":"+path)
        except subprocess.CalledProcessError:
            subprocess.run(["git","-C",root,"fetch","--no-tags","--depth=1",owner,r],check=True)
            blob=git("show",r+":"+path)
        (icons/name).write_bytes(blob)
    args=["--repo",root,"--revision",sha,"--tree",tree,"--icons",icons,"--output",src/"out"]
    if target=="win":cmd=[sys.executable,"-B",str(build/"build_windows.py"),*args,"--inputs-cache",inputs]
    else:cmd=[sys.executable,"-B",str(build/"build_macos.py"),*args,"--arch",target,"--assets",inputs]
    subprocess.run(cmd,check=True)
    [f]=list((src/"out").glob("*.exe" if target=="win" else "*.zip"))
    f=f.rename(dest/"release"/f.name);digest=hashlib.sha256(f.read_bytes()).hexdigest()
    receipt={"file":f.name,"sha256":digest,"bytes":f.stat().st_size,"commit":sha,"tree":tree,"target":target}
    (dest/"release"/(target+".json")).write_text(json.dumps(receipt)+"\n")
    if "GITHUB_OUTPUT" in os.environ:
        with open(os.environ["GITHUB_OUTPUT"],"a") as out:out.write(f"sha256={digest}\ntree={tree}\n")
    print(json.dumps(receipt))
if __name__=="__main__":main(sys.argv[1],Path(sys.argv[2]))
