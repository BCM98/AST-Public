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

REVISION = '52a0a52054c535d06ef84cac321984ca3e32fe52'
TREE = '1ff795c721524c612472f72b1158adcd1041f1c6'
PACKAGE = {'arm64': ('316e336e44b7883d7b069a594a5f5e729260abf6413b0fbe88d8c9df9b2c157f', 22079125, '7ebc4c3891dc5670e36191b35bc5a1173a6ca85a3f40e08efb316d508582ae22'), 'x86_64': ('dfffb224d4266e15e00aa38a1905b1a2b6ccc68717849988f69d47f53d83adf3', 22313700, '4fba3b7c8d83ee2cdd3e53e0476c4ecf7b9a44f573f45326a3316c12eebe036c')}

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
        page = request("")
        verify(b'id="quit"' in page and b'brand-title' in page and b'<svg' in page, "Missing controls or logo")
        verify(b"brand-title" in request("style.css"), "No icon CSS")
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


def smoke(package, arch, root):
    expected,size,expected_manifest=PACKAGE[arch]
    actual=digest(package.read_bytes())
    if actual!=expected or package.stat().st_size!=size:
        with zipfile.ZipFile(package) as archive:
            identical=digest(archive.read("SHA256SUMS.txt"))==expected_manifest
        print("Archive mismatch: observed SHA",actual,"payload manifest identical:",identical)
        raise ValueError("Exact preview archive differs; native execution NOT RUN")
    print("Exact AST macOS archive SHA-256:",actual)
    with zipfile.ZipFile(package) as z:
        verify(z.testzip() is None, "Bad ZIP")
    unpacked = root / "AST test"
    unpacked.mkdir()
    subprocess.run(["/usr/bin/ditto", "-x", "-k", str(package), str(unpacked)], check=True)
    bundle = unpacked / "AST.app" / "Contents"
    manifest = (unpacked/"SHA256SUMS.txt").read_bytes()
    verify(digest(manifest) == expected_manifest, "Wrong package manifest")
    for line in manifest.decode().splitlines():
        sha, path = line.split("  ",1)
        verify(digest((unpacked/path).read_bytes()) == sha, "Unpack changed a file")
    plist = plistlib.loads((bundle/"Info.plist").read_bytes())
    icon = bundle / "Resources" / plist["CFBundleIconFile"]
    verify(icon.read_bytes()[:4] == b"icns", "Missing icon")
    launcher = bundle / "MacOS" / plist["CFBundleExecutable"]
    python = bundle / "Resources/python/bin/python3.12"
    verify(os.access(launcher,os.X_OK) and os.access(python,os.X_OK), "Not executable")
    subprocess.run(["/usr/bin/plutil","-lint",str(bundle/"Info.plist")],check=True)
    subprocess.run(["/usr/bin/iconutil","-c","iconset",str(icon),"-o",str(root/"test.iconset")], check=True)
    for binary in (launcher,python):
        verify(subprocess.check_output(["/usr/bin/lipo","-archs",str(binary)]).decode().strip()==arch, "Wrong CPU")
    cmd=[str(launcher)]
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


if __name__ == "__main__":
    repo=Path(sys.argv[1]).resolve()
    sys.path.insert(0,str(repo/"packaging"/"ast"))
    from build_macos import VERSION, build, digest, verify
    target=sys.argv[2]
    verify(sys.platform=="darwin" and target==platform.machine(),"Not native macOS")
    verify(os.environ.get("RUNNER_ENVIRONMENT")=="github-hosted" and
           os.environ.get("GITHUB_REPOSITORY")=="BCM98/AST-Public" and
           os.environ.get("GITHUB_REF")=="refs/heads/qa/ast-browser-native-r1" and
           os.environ.get("GITHUB_EVENT_NAME")=="push","Invalid native host/QA trigger")
    with tempfile.TemporaryDirectory(prefix="ast-integrated-qa-") as d:
        temp=Path(d).resolve()
        icons=temp/"icons";icons.mkdir()
        icon=subprocess.check_output(["git","-C",str(repo),"show",
          "c0a467aae6d2b3f2047e5bdaa9a800824dfa9d24:.ci/ast-macos/AST.icns"],timeout=45)
        (icons/"AST.icns").write_bytes(icon)
        package=build(repo,REVISION,TREE,temp,temp,target,icons)
        smoke(package,target,temp)
