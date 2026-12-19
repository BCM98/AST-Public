"""Verify the *archived* AST app with its included interpreter and launcher on the target Mac."""
import hashlib, http.client, json, os, platform, re, subprocess, sys, tempfile, zipfile
from pathlib import Path
def check(c,m):
    if not c: raise ValueError(m)
def sha(b): return hashlib.sha256(b).hexdigest()
def main(pkg, arch, commit, tree):
    check(platform.system()=="Darwin" and platform.machine()==arch,"wrong native target")
    with tempfile.TemporaryDirectory() as temp:
        t=Path(temp); out=t/"extract"; out.mkdir()
        with zipfile.ZipFile(pkg) as z:
            check(z.testzip() is None,"damaged zip")
        subprocess.run(["ditto","-x","-k",str(pkg),str(out)],check=True)
        for line in (out/"SHA256SUMS.txt").read_text().splitlines():
            h,n=line.split("  ",1); rel=Path(n)
            check(not rel.is_absolute() and ".." not in rel.parts and sha((out/rel).read_bytes())==h,"payload mismatch")
        app=out/"AST.app/Contents"; res=app/"Resources"; cli=app/"MacOS/AST"; home=t/"home"; home.mkdir()
        marker=home/"retained.txt";marker.write_text("keep")
        check(commit in (res/"BUILD.txt").read_text() and tree in (res/"BUILD.txt").read_text(),"wrong source")
        check((res/"app/VERSION").read_text().strip()=="1.2.0-preview.3","wrong version")
        for f in (cli,res/"python/bin/python3.12"):
            check(os.access(f,os.X_OK) and subprocess.check_output(["lipo","-archs",f],text=True).strip()==arch,"wrong Mach-O")
        env={"HOME":str(home),"AST_HOME":str(home/"AST"),"PATH":"/usr/bin:/bin","TMPDIR":temp}
        def ast(*args): return subprocess.check_output([cli,*args],env=env,cwd=t,timeout=60,text=True)
        check(json.loads(ast("version"))["AST"]=="1.2.0-preview.3","launcher/version")
        ast("map3d-preview","--preset","lotus50","--output",str(t/"map50"))
        check(any((t/"map50").rglob("*.html")),"missing 50m map")
        proc=subprocess.Popen([cli,"ui","--no-open-browser"],env=env,cwd=t,stdout=subprocess.PIPE,text=True)
        try:
            m=re.fullmatch(r"http://127\.0\.0\.1:(\d{1,5})(/[A-Za-z0-9_-]{43}/)",proc.stdout.readline().strip());check(m,"loopback URL")
            def req(path, data=None):
                c=http.client.HTTPConnection("127.0.0.1",int(m[1]),timeout=30)
                try:
                    c.request("POST" if data is not None else "GET",m[2]+path,body=None if data is None else json.dumps(data),headers={"Origin":"http://127.0.0.1:"+m[1],"Content-Type":"application/json"})
                    r=c.getresponse();check(r.status==200,"HTTP "+path);return r.read()
                finally:c.close()
            check(b"brand-title" in req(""),"missing content")
            check(json.loads(req("api/health"))["version"]=="1.2.0-preview.3","health")
            check(json.loads(req("api/self-test",{"workflow":"WF-IMAGE"}))["verified"]==1,"image workflow")
            check(json.loads(req("api/quit",{}))["state"]=="CLOSING","quit");check(proc.wait(timeout=15)==0,"unclean exit")
        finally:
            if proc.poll() is None:proc.terminate();proc.wait(timeout=10)
        check(marker.read_text()=="keep" and not (home/"AST/tools").exists(),"unexpected install/write")
    print("PASS",arch,commit,sha(pkg.read_bytes()),"exact native package, unsig/no notarization")
if __name__=="__main__":main(Path(sys.argv[1]),*sys.argv[2:])
