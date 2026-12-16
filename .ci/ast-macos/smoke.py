"""Unpack and test a newly rebuilt macOS app on the matching architecture."""
from pathlib import Path
import http.client
import json
import os
import platform
import plistlib
import re
import subprocess
import sys
import tempfile
import zipfile

from build import VERSION, build, digest, verify

HASHES = {
    "arm64": ("7f9a9f9a0985cf267133d9da5c651b7ff9bd65aaa1cbcc7f0e2032139c6cbf62",
              "71c3c62c5d1d9b94620190c082e9f5ab0a064e519174f76ff18ce1c0a06dd6a9"),
    "x86_64": ("717cde07c2b7f2ecd45500c025534794f9ab9af767b998fdba5384daf1784d21",
               "fc1fd76f9f609de5a67989cd3db66c3e41a187fd20bb505a849e0d8e880c0013")
}


def session(cmd, env, root):
    p = subprocess.Popen(cmd+["ui"], stdout=subprocess.PIPE, cwd=root, env=env, text=True)
    try:
        hit = re.fullmatch(r"http://127\.0\.0\.1:(\d{1,5})(/[a-zA-Z0-9_-]{43}/)", p.stdout.readline().strip())
        verify(hit, "No local Studio session")
        port = int(hit[1])
        def request(path, payload=None, want=200, trusted=True):
            client = http.client.HTTPConnection("127.0.0.1", port, timeout=60)
            origin = "http://127.0.0.1:"+str(port) if trusted else "https://invalid.example"
            try:
                client.request("GET" if payload is None else "POST", hit[2]+path,
                               body=None if payload is None else json.dumps(payload),
                               headers={"Content-Type":"application/json","Origin":origin})
                resp = client.getresponse()
                verify(resp.status == want, path + " HTTP " + str(resp.status))
                body = resp.read()
                return json.loads(body) if path.startswith("api/") else body
            finally:
                client.close()
        verify(b'id="quit"' in request(""), "No quit control")
        verify(b"api/quit" in request("app.js"), "No UI script")
        health = request("api/health")
        verify(health["version"] == VERSION and not health["external_agent_authorized"], "Bad health")
        verify(health["workflows"]["WF-IMAGE"] == "AVAILABLE", "No WF-IMAGE")
        tools = request("api/toolbox")
        verify(not tools["auto_install_supported"], "Unexpected Mac installer")
        rows = tools["rows"]
        main = [row for row in rows if row["category"] != "placeholder" and row["id"] != "Blender Python"]
        verify((len(main),len(rows)) == (40,47), "Bad inventory")
        verify(all(row["state"]=="READY" for row in rows if row["id"] in {"python","pillow","psutil","three"}),
               "Missing dependency")
        for lang in ["vi","en","zh-Hans","vi"]:
            request("api/locale", {"locale":lang})
            verify(request("api/locale")["locale"] == lang, "Language switch failed")
        for status in [request("api/updates"),request("api/updates-check",{})]:
            verify(status["state"] == "NO_KEY" and not any(status[k] for k in
                   ("supported","auto","install","can_install")), "Updates not locked")
        request("api/updates-policy",{"enabled":True},409)
        request("api/updates-install",{"enabled":True},409)
        request("api/toolbox-offer",{"tools":["node","rg"]},409)
        request("api/quit", {}, 404, False)
        for n in (0,1):
            result = request("api/self-test", {"workflow":"WF-IMAGE"})
            verify(result.get("agent_ready") and result["verified"] == 1, "Image inspection failed")
            verify(result["cache_hits"] == n, "Unexpected cache behavior")
            verify("items" in request("api/receipt/"+result["job_id"]), "Missing receipt")
        verify(request("api/quit",{})["state"] == "CLOSING", "Quit rejected")
        verify(p.wait(timeout=15)==0, "Exit failed")
    finally:
        if p.poll() is None:
            p.terminate()
            p.wait(timeout=10)
    print("PASS: Studio localhost, 40/47, vi/en/zh-Hans, update lock, no auto tools, origin check, image twice, cache, receipt, quit")


def smoke(package, arch, root, native=True):
    with zipfile.ZipFile(package) as z:
        verify(z.testzip() is None, "Bad ZIP")
    unpacked = root / "AST test"
    unpacked.mkdir()
    subprocess.run(["/usr/bin/ditto", "-x", "-k", str(package), str(unpacked)] if native else
                   ["unzip", "-q", str(package), "-d", str(unpacked)], check=True)
    bundle = unpacked / "AST.app" / "Contents"
    manifest = (unpacked/"SHA256SUMS.txt").read_bytes()
    exact = digest(manifest) == HASHES[arch][0]
    non_launcher = b"".join(x for x in manifest.splitlines(True) if not x.rstrip().endswith(b"/MacOS/AST"))
    verify(digest(non_launcher) == HASHES[arch][1], "Payload mismatch")
    for line in manifest.decode().splitlines():
        sha, path = line.split("  ",1)
        verify(digest((unpacked/path).read_bytes()) == sha, "Unpack changed a file")
    print("IDENTICAL FULL CONTENTS:", exact, "IDENTICAL SOURCE/RUNTIME: yes")
    plist = plistlib.loads((bundle/"Info.plist").read_bytes())
    launcher = bundle / "MacOS" / plist["CFBundleExecutable"]
    python = bundle / "Resources/python/bin/python3.12"
    verify(os.access(launcher,os.X_OK) and os.access(python,os.X_OK), "Not executable")
    if native:
        subprocess.run(["/usr/bin/plutil","-lint",str(bundle/"Info.plist")],check=True)
        for binary in [launcher,python]:
            subprocess.run(["/usr/bin/lipo","-verify_arch",arch,str(binary)],check=True)
        cmd = [str(launcher)]
    else:
        cmd = [sys.executable,"-I","-B","-X","utf8",str(bundle/"Resources/start.py")]
    home = root/"Home"
    home.mkdir()
    work = home/"AST-Workspace"
    work.mkdir()
    marker = work / "existing.txt"
    marker.write_bytes(b"keep")
    env = {"HOME":str(home),"AST_HOME":str(work),"PATH":"/usr/bin:/bin","TMPDIR":str(root)}
    def cli(*args):
        return json.loads(subprocess.check_output(cmd+list(args), env=env, cwd=root, timeout=30))
    verify(cli("version")["AST"] == VERSION, "Wrong binary version")
    session(cmd, env, root)
    verify(marker.read_bytes()==b"keep", "Overwrote existing data")
    verify(cli("doctor")["agent_ready"]["WF-IMAGE"], "Not ready after restart")
    verify(not (work/"updates").exists() and not (work/"tools").exists(), "Unexpected downloads")
    print("PASS: restart, readiness and workspace retained; no tool or self-update installation")
    if native:
        verify(exact, "Native checks passed but launcher not identical to the cross-build")


if __name__ == "__main__":
    target = sys.argv[1]
    verify(sys.platform == "darwin" and target == platform.machine(), "Not native macOS")
    with tempfile.TemporaryDirectory() as d:
        temp = Path(d).resolve()
        package = build(Path.cwd(), temp, temp, target)
        smoke(package, target, temp)
