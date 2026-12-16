"""Offline tests. Generate an ephemeral test key, never ship a key or run an installer."""
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import shutil
import subprocess
import struct
from tempfile import TemporaryDirectory
import threading
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request

from core import base, release_feed as feed, updates, after_exit
from core.release_trust import verify_manifest, version_key

def fixture_pe():
    # Minimal, non-runnable header; all tests use temporary files and launcher spies.
    data = bytearray(96)
    data[:2] = b"MZ"
    data[64:68] = b"PE\0\0"
    struct.pack_into("<I", data, 60, 64)
    struct.pack_into("<H", data, 68, 0x8664)
    struct.pack_into("<H", data, 86, 2)
    struct.pack_into("<H", data, 88, 0x20b)
    return bytes(data)


SETUP = fixture_pe()
ORIGIN = "https://github.com/BCM98/AST-Public/releases"
API = "https://api.github.com/repos/BCM98/AST-Public/releases/latest"
CDN = ("https://release-assets.githubusercontent.com/github-production-release-asset"
       "/1498232762/23f3f0ef-c6f5-49c2-b661-9ef1bb2bd61d?fixture=yes")


class Response(BytesIO):
    def __init__(self, url, data):
        super().__init__(data)
        self.url = url
        self.headers = {"Content-Length": str(len(data))}
        self.status = 200

    def geturl(self):
        return self.url


class Publisher:
    def __init__(self, folder):
        self.key = str(folder / "fixture.pem")
        subprocess.run(["openssl", "genrsa", "-out", self.key, "3072"], check=True, capture_output=True)
        self.pin = subprocess.check_output(
            ["openssl", "rsa", "-in", self.key, "-noout", "-modulus"], text=True).strip().split("=")[1]
        self.calls = []
        self.publish()

    def sign(self, body):
        return subprocess.check_output(["openssl", "dgst", "-sha256", "-sign", self.key], input=body)

    def publish(self, version="1.3.0", installer=SETUP, **overrides):
        self.tag = "v" + version
        self.name = f"AST-{version}-Windows-x64-Setup.exe"
        self.manifest = {"schema": 1, "product": "AST", "version": version, "platform": "windows-x64",
                         "filename": self.name, "size": len(installer), "sha256": sha256(installer).hexdigest(),
                         "expires": "2099-01-01T00:00:00Z", **overrides}
        self.body = json.dumps(self.manifest).encode()
        self.sig = self.sign(self.body)
        self.assets = {"update.json": self.body, "update.json.sig": self.sig, self.name: installer}
        self.data = {"draft": False, "prerelease": False, "tag_name": self.tag,
                     "html_url": ORIGIN + "/tag/" + self.tag, "assets": []}
        for key, data in self.assets.items():
            self.data["assets"].append({"state": "uploaded", "name": key, "size": len(data),
                                        "digest": "sha256:" + sha256(data).hexdigest(),
                                        "browser_download_url": ORIGIN + "/download/" + self.tag + "/" + key})

    def open(self, req, timeout):
        url = req.full_url
        self.calls.append(url)
        if url == API:
            return Response(url, json.dumps(self.data).encode())
        for asset in self.data["assets"]:
            if url == asset["browser_download_url"]:
                return Response(url, self.assets[asset["name"]])
        raise AssertionError("Unexpected URL: " + url)


class TransportTests(unittest.TestCase):
    def test_real_github_redirect_shape_and_single_hop(self):
        src = ORIGIN + "/download/v1.3.0/update.json"
        redirect = feed._Redirect(src, 1498232762)
        self.assertEqual(redirect.redirect_request(Request(src), None, 302, "", {}, CDN).full_url, CDN)
        with self.assertRaises(ValueError):
            redirect.redirect_request(Request(src), None, 302, "", {}, CDN)
        with self.assertRaises(ValueError):
            feed._Redirect(API, None).redirect_request(Request(API), None, 302, "", {}, CDN)
        for bad in (CDN.replace("https:", "http:"), CDN.replace("1498232762", "1498209891"), CDN + "#bad",
                    CDN.replace(".com/", ".com.attacker.invalid/"), CDN.replace(".com/", ".com:8080/"),
                    CDN.replace("https://", "https://x@"), CDN.replace("/1498232762/", "/../")):
            with self.assertRaises(ValueError):
                feed._Redirect(src, 1498232762).redirect_request(Request(src), None, 302, "", {}, bad)

    def test_versions(self):
        self.assertLess(version_key("1.10.0-preview.9"), version_key("1.10.0"))
        self.assertLess(version_key("1.9.0"), version_key("1.10.0"))
        for bad in ("v1.0.0", "1.0", "1.02.03", "x", "1.0.0/..", "1.0.0-rc.1", 3, None):
            with self.assertRaises(ValueError):
                version_key(bad)

    def test_no_key_never_connects(self):
        with patch.object(updates, "PUBLISHER_MODULUS", ""), patch.object(feed, "latest") as network:
            app = updates.Updates(threading.Lock())
            self.assertEqual(app.check()["state"], "NO_KEY")
            with self.assertRaises(base.Blocked):
                app.configure(True)
            network.assert_not_called()


@unittest.skipUnless(shutil.which("openssl"), "OpenSSL CLI required only for test signing")
class UpdateTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.host = Publisher(Path(tmp.name))

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve() / "workspace"
        self.staged = self.home / "updates" / self.host.name
        self.host.publish()
        self.host.calls.clear()
        for context in (patch.object(base, "HOME", self.home), patch.object(updates, "HOME", self.home),
                        patch.object(after_exit, "HOME", self.home), patch.object(base.within, "__defaults__", (self.home,)),
                        patch.object(updates, "PUBLISHER_MODULUS", self.host.pin),
                        patch.object(updates.ToolProvisioner, "_windows_x64", return_value=True),
                        patch.object(feed.http, "build_opener", return_value=self.host)):
            context.start()
            self.addCleanup(context.stop)
        self.jobs = threading.Lock()
        self.app = updates.Updates(self.jobs)

    def test_signed_contract_and_tamper(self):
        args = dict(product="AST", tag=self.host.tag, modulus=self.host.pin, current="1.2.0-preview.2")
        verify_manifest(self.host.body, self.host.sig, **args)
        for key, bad in (("product", "XCE"), ("tag", "v1.3.1"), ("current", "1.3.1"), ("current", "1.3.0"),
                         ("modulus", "8" + "0"*766 + "1")):
            with self.assertRaises(ValueError):
                verify_manifest(self.host.body, self.host.sig, **{**args, key: bad})
        for body, sig in ((self.host.body + b" ", self.host.sig), (self.host.body, b"\xff"*384),
                          (self.host.body, b"\x00"*384), (self.host.body, self.host.sig[1:])):
            with self.assertRaises(ValueError):
                verify_manifest(body, sig, **args)
        duplicate = b'{"schema": 1, ' + self.host.body[1:]
        with self.assertRaises(ValueError):
            verify_manifest(duplicate, self.host.sign(duplicate), **args)

    def test_bad_signed_fields(self):
        for key, bad in (("schema", True), ("product", "XCE"), ("platform", "windows-arm64"), ("size", True),
                         ("filename", "../xx.exe"), ("expires", "2001-01-01T00:00:00Z"), ("extra", "xx"),
                         ("sha256", "bad"), ("size", 2**31), ("size", 0), ("size", len(SETUP)-1)):
            self.host.publish(**{key: bad})
            self.assertEqual(self.app.check()["state"], "REJECTED", key)
        self.assertFalse(self.staged.exists())

    def test_manual_consent_and_cache(self):
        self.assertIsNone(self.app.check(automatic=True))
        self.assertEqual(self.host.calls, [])
        r = self.app.check()
        self.assertEqual(r["state"], "AVAILABLE")
        self.assertEqual(len(self.host.calls), 3)
        self.assertFalse(self.staged.exists())
        self.assertEqual(self.app.check(selected=("1.3.0", "x"))["state"], "REJECTED")
        self.assertFalse(self.staged.exists())
        info = r["release"]
        self.assertEqual(self.app.check(selected=(info["version"], info["sha256"]))["state"], "STAGED")
        self.assertEqual(self.staged.read_bytes(), SETUP)
        self.assertEqual(updates.Updates(self.jobs).status()["state"], "STAGED")
        self.staged.write_bytes(b"tampered")
        self.assertEqual(self.app.status()["state"], "REJECTED")

    def test_auto_persists_and_stops(self):
        self.app.configure(True)
        self.assertTrue(updates.Updates(self.jobs).status()["auto"])
        with self.jobs:
            self.assertEqual(self.app.check(automatic=True)["state"], "DEFERRED")
            self.assertFalse(self.host.calls)
        self.assertEqual(self.app.check(automatic=True)["state"], "STAGED")
        self.assertEqual(len(self.host.calls), 4)
        self.assertIsNone(self.app.check(automatic=True))
        self.assertEqual(len(self.host.calls), 4)
        self.app.configure(False)
        self.assertIsNone(updates.Updates(self.jobs).check(automatic=True))
        self.assertEqual(len(self.host.calls), 4)
        with self.assertRaises(base.Blocked):
            self.app.configure(1)

    def test_no_rollback_or_replacement_with_other_bytes(self):
        self.app.configure(True)
        self.host.publish("1.8.0")
        self.staged = self.staged.parent / self.host.name
        self.assertEqual(self.app.check(automatic=True)["state"], "STAGED")
        for version in ("1.4.0", "1.8.0"):
            self.host.publish(version, installer=b"changed")
            self.assertEqual(updates.Updates(self.jobs).check()["state"], "REJECTED")
            self.assertEqual(self.staged.read_bytes(), SETUP)
        self.host.publish("1.9.0", installer=SETUP + b"next")
        self.assertEqual(self.app.check(selected=("1.9.0",sha256(SETUP + b"next").hexdigest()))["state"], "STAGED")
        self.assertEqual((self.staged.parent / self.host.name).read_bytes(), SETUP + b"next")
        self.assertEqual(len(list(self.staged.parent.glob("*.exe"))), 1)

    def test_tampered_or_incomplete_download_and_retry(self):
        self.app.configure(True)
        partial = self.staged.parent / (".ast-update-" + "a"*32 + ".part")
        partial.parent.mkdir()
        partial.write_bytes(b"stale")
        self.host.assets[self.host.name] = b"X" * len(SETUP)
        self.assertEqual(self.app.check(automatic=True)["state"], "REJECTED")
        self.assertFalse(self.staged.exists())
        self.assertFalse(partial.exists())
        self.host.assets[self.host.name] = SETUP[:-1]
        selection = ("1.3.0", sha256(SETUP).hexdigest())
        self.assertEqual(self.app.check(selected=selection)["state"], "REJECTED")
        self.assertFalse(self.staged.exists())
        self.host.assets[self.host.name] = SETUP
        self.assertEqual(self.app.check(selected=selection)["state"], "STAGED")

    def test_offline_404_and_retry(self):
        with patch.object(self.host, "open", side_effect=OSError("offline")):
            self.assertEqual(self.app.check()["state"], "UNAVAILABLE")
        with patch.object(self.host, "open", side_effect=HTTPError(API, 404, "missing", {}, None)):
            self.assertEqual(self.app.check()["state"], "NO_RELEASE")
        self.assertEqual(self.app.check()["state"], "AVAILABLE")
        self.assertFalse(self.staged.exists())

    def test_missing_signature_and_wrong_origin(self):
        self.host.data["assets"].pop(1)
        self.assertEqual(self.app.check()["state"], "REJECTED")
        self.host.publish()
        self.host.data["assets"][0]["browser_download_url"] = "https://untrusted.invalid/update.json"
        self.assertEqual(self.app.check()["state"], "REJECTED")
        self.host.publish()
        self.host.data["draft"] = True
        self.assertEqual(self.app.check()["state"], "REJECTED")
        self.host.publish("1.2.0-preview.9")
        self.assertEqual(self.app.check()["state"], "REJECTED")
        self.host.publish("1.1.0")
        self.assertEqual(self.app.check()["state"], "CURRENT")
        self.assertFalse(self.staged.exists())

    def test_preserve_original_data_and_unowned_slot(self):
        target = self.home / "config" / "locale.json"
        base.save(target, {"locale":"vi"})
        self.staged.parent.mkdir()
        self.staged.write_bytes(b"not owned")
        self.app.configure(True)
        self.assertEqual(self.app.check(automatic=True)["state"], "REJECTED")
        self.assertEqual(self.staged.read_bytes(), b"not owned")
        self.assertEqual(base.read(target), {"locale":"vi"})

    def test_wrong_architecture_not_published_even_if_signed(self):
        self.app.configure(True)
        self.host.publish(installer=b"not a Windows application")
        self.assertEqual(self.app.check(automatic=True)["state"], "REJECTED")
        self.assertFalse(self.staged.exists())

    def test_after_exit_opt_in_twice_and_no_unsigned_launch(self):
        from core import after_exit
        self.host.publish(install="per-user-nsis-s-v1")
        self.app.configure(True)
        self.assertEqual(self.app.check(automatic=True)["state"], "STAGED")
        with self.assertRaises(base.Blocked):
            self.app.configure_install(True)
        with patch.object(after_exit, "_run") as launch:
            self.assertFalse(after_exit._apply())
            launch.assert_not_called()
        with patch.object(after_exit, "allowed", return_value=True), patch.object(after_exit, "HOME", self.home):
            self.assertEqual(self.app.configure_install(True)["state"], "PENDING_EXIT")
            self.assertFalse(self.app.configure(False)["install"])
            self.assertFalse(self.app.configure(True)["install"])

    def test_after_exit_locked_reverification_and_single_attempt(self):
        from core import after_exit
        from contextlib import nullcontext
        self.host.publish(install="per-user-nsis-s-v1")
        self.app.configure(True)
        self.app.check(automatic=True)
        with (patch.object(after_exit, "allowed", return_value=True),
              patch.object(after_exit, "HOME", self.home),
              patch.object(after_exit, "session_lock", return_value=nullcontext()),
              patch.object(after_exit, "locked_setup", return_value=nullcontext()),
              patch.object(after_exit, "check_authenticode", return_value=False) as signature,
              patch.object(after_exit, "_run", return_value=0) as launch):
            self.assertFalse(after_exit._apply())
            self.app.configure_install(True)
            self.assertFalse(after_exit._apply())
            signature.assert_called_once()
            launch.assert_not_called()
            self.assertEqual(self.app.status()["state"], "ATTEMPTED")
            self.assertFalse(after_exit._apply())
            signature.assert_called_once()
            self.host.publish("1.4.0", installer=SETUP+b"next", install="per-user-nsis-s-v1")
            self.staged = self.staged.parent / self.host.name
            self.assertEqual(self.app.check(selected=("1.4.0", self.host.manifest["sha256"]))["state"],"PENDING_EXIT")
            signature.return_value = True
            q = self.home / "workspaces" / "example" / "pending" / "state.json"
            base.save(q, {"state": "QUEUED"})
            with self.assertRaises(base.Blocked):
                after_exit._apply()
            base.save(q, {"state": "DONE"})
            self.assertTrue(after_exit._apply())
            self.assertFalse(after_exit._apply())
            launch.assert_called_once_with(self.staged)
            self.assertEqual(base.read(after_exit._record())["state"], "EXITED")

    def test_manual_only_package_must_never_auto_install(self):
        from core import after_exit
        from contextlib import nullcontext
        self.app.configure(True)
        self.app.check(automatic=True)
        with (patch.object(after_exit, "allowed", return_value=True),
              patch.object(after_exit, "HOME", self.home),
              patch.object(after_exit, "session_lock", return_value=nullcontext()),
              patch.object(after_exit, "_run") as launch):
            self.assertEqual(self.app.configure_install(True)["state"], "STAGED")
            self.assertFalse(after_exit._apply())
            launch.assert_not_called()


class StudioTests(unittest.TestCase):
    def test_real_launcher_unauthorized_and_quit(self):
        import os
        import sys
        from urllib.request import build_opener, ProxyHandler
        from urllib.parse import urlsplit
        root = Path(__file__).resolve().parents[1]
        with TemporaryDirectory() as tmp:
            home = Path(tmp).resolve() / "ast-ui"
            with subprocess.Popen([sys.executable, "-I", "-B", "-X", "utf8", str(root/"launcher.py"), "ui"],
                                  env={**os.environ, "AST_HOME": str(home)},
                                  stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as proc:
                try:
                    url = proc.stdout.readline().strip()
                    self.assertTrue(url.startswith("http://127.0.0.1:"))
                    client = build_opener(ProxyHandler({}))

                    def request(route, data=None, origin=None):
                        headers = {"Origin":origin or "http://" + urlsplit(url).netloc,
                                   "Content-Type":"application/json"}
                        with client.open(Request(url+route, headers=headers,
                                         data=None if data is None else json.dumps(data).encode()), timeout=5) as resp:
                            return json.loads(resp.read())
                    with client.open(url, timeout=5) as resp:
                        self.assertIn(b'id="updates-install"', resp.read())
                    status = request("api/updates")
                    self.assertFalse(status["auto"] or status["install"])
                    for route, data in [("api/updates-check", {"url":"https://untrusted.invalid"}),
                                        ("api/updates-download", {"version":"1.0.0","sha256":"x","consent":1})]:
                        with self.assertRaises(HTTPError) as err:
                            request(route, data)
                        self.assertEqual(err.exception.code, 409)
                    with self.assertRaises(HTTPError) as err:
                        request("api/quit", {}, origin="https://bad.invalid")
                    self.assertEqual(err.exception.code, 404)
                    if not status["supported"]:
                        for route in ["api/updates-install", "api/updates-policy"]:
                            with self.assertRaises(HTTPError) as err:
                                request(route, {"enabled":True})
                            self.assertEqual(err.exception.code, 409)
                    for language in ("vi", "en", "zh-Hans"):
                        request("api/locale", {"locale":language})
                        self.assertEqual(request("api/locale")["locale"], language)
                    self.assertEqual(request("api/quit", {})["state"], "CLOSING")
                    self.assertEqual(proc.wait(timeout=8), 0)
                    self.assertFalse((home/"updates").exists())
                finally:
                    if proc.poll() is None:
                        proc.terminate()

    def test_interrupt_does_not_schedule_install(self):
        from core import ui
        from contextlib import redirect_stdout
        from io import StringIO
        with (patch.object(ui, "init_data"), patch.object(ui, "Updates"),
              patch.object(ui, "ThreadingHTTPServer") as server, patch.object(after_exit, "schedule") as handoff,
              redirect_stdout(StringIO())):
            server.return_value.serve_forever.side_effect = KeyboardInterrupt
            self.assertEqual(ui.main(), 0)
            handoff.assert_not_called()
            server.return_value.server_close.assert_called_once()

    def test_cli_session_lock_surrounds_dispatch(self):
        # Both cmd wrappers call launcher.py. The installed CLI and Studio must
        # use the same shared lock for the full command, not just a job scan.
        from contextlib import contextmanager
        import runpy
        import sys
        from core import cli
        events = []

        @contextmanager
        def guard(path):
            self.assertEqual(path, base.ROOT / "VERSION")
            events.append("locked")
            try:
                yield
            finally:
                events.append("unlocked")

        def dispatch():
            events.append("run")
            return 0

        with (patch.object(after_exit, "pinned", return_value=True), patch.object(after_exit, "session_lock", guard),
              patch.object(cli, "main", dispatch), patch.object(sys, "path", sys.path.copy())):
            with self.assertRaises(SystemExit):
                runpy.run_path(str(base.ROOT / "launcher.py"), run_name="__main__")
        self.assertEqual(events, ["locked", "run", "unlocked"])


    def test_cli_opt_out_keeps_legacy_ui(self):
        import sys
        from core import cli, ui
        for switches, active in (([], False), (["--no-open-browser"], False), (["--open-browser"], True)):
            with self.subTest(switches=switches):
                with (patch.object(sys, "argv", ["ast", "ui", *switches]),
                      patch.object(ui, "main", return_value=0) as studio):
                    self.assertEqual(cli.main(), 0)
                studio.assert_called_once_with(open_browser=active)

    def test_gui_startup_error_with_no_console(self):
        import runpy, sys
        from types import SimpleNamespace
        from unittest.mock import Mock
        from core import cli
        dialog = Mock()
        ctypes = SimpleNamespace(windll=SimpleNamespace(user32=SimpleNamespace(MessageBoxW=dialog)))
        with (patch.object(sys, "argv", ["ast", "ui", "--open-browser"]),
              patch.object(sys, "path", sys.path.copy()), patch.object(sys, "platform", "win32"),
              patch.object(sys, "stdout", None), patch.object(sys, "stderr", None),
              patch.dict(sys.modules, ctypes=ctypes),
              patch.object(cli, "main", side_effect=PermissionError("SECRET INTERNAL LOCATION"))):
            with self.assertRaises(SystemExit) as failed:
                runpy.run_path(str(base.ROOT / "launcher.py"), run_name="__main__")
        self.assertEqual(failed.exception.code, 2)
        dialog.assert_called_once()
        self.assertNotIn("SECRET", str(dialog.call_args))

    def test_browser_dispatch_after_bind_using_controlled_client(self):
        import os, sys
        payload = r"""
import json, os, pathlib, threading, urllib.request, urllib.parse
from unittest.mock import patch
from core import ui
fail=[]
clients=[]
def dispatch(url):
    parts=urllib.parse.urlsplit(url)
    assert parts.hostname=="127.0.0.1" and len(parts.path)==45
    def check():
        client=urllib.request.build_opener(urllib.request.ProxyHandler({}))
        headers={"Origin":"http://"+parts.netloc,"Content-Type":"application/json","User-Agent":"Chrome/fixture"}
        def hit(route='',data=None):
            body=None if data is None else json.dumps(data).encode()
            with client.open(urllib.request.Request(url+route,data=body,headers=headers),timeout=4) as resp:
                return resp.read()
        try:
            assert b'id="quit"' in hit()
            assert json.loads(hit('api/locale'))['launch_proof'] is True
            ready={'title_matches':True,'visible':True,'interactive':True}
            assert json.loads(hit('api/browser-ready',ready))['state']=='READY'
        except Exception:
            fail.append('listener/browser capability proof failed')
        finally:
            hit('api/quit',{})
    worker=threading.Thread(target=check,daemon=True);clients.append(worker);worker.start()
    return True
with patch.object(ui, '_open_default_browser', side_effect=dispatch):
    assert ui.main(open_browser=True)==0
assert len(clients)==1
clients[0].join(5)
assert not fail and not clients[0].is_alive()
name=".ast-browser-"+os.environ["AST_BROWSER_QA"]+".json"
text=(pathlib.Path.home()/name).read_text()
events=[json.loads(row) for row in text.splitlines()]
assert {v["event"] for v in events}=={"dispatch","document","ready"}
assert next(v for v in events if v["event"]=="dispatch")["accepted"] is True
assert next(v for v in events if v["event"]=="ready")["title_matches"] is True
assert "127.0.0.1" not in text and "Chrome/fixture" not in text and "http" not in text
"""
        with TemporaryDirectory() as tmp:
            home = Path(tmp).resolve()
            env = {**os.environ, "AST_HOME": str(home/"workspace"), "HOME":str(home),
                   "USERPROFILE":str(home), "AST_BROWSER_QA":"b"*32}
            result = subprocess.run([sys.executable, "-B", "-c", payload], cwd=base.ROOT,
                                    env=env,capture_output=True,text=True,timeout=20)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "")

    def test_browser_failure_keeps_token_local_and_cancels_cleanly(self):
        import os, sys
        payload = r"""
from core import ui,after_exit
from unittest.mock import patch
seen=[]
def fallback(local):
    assert ui.LOCAL_URL.fullmatch(local)
    seen.append(True)
    return False
with (patch.object(ui,'_open_default_browser',side_effect=OSError("internal")),
      patch.object(ui,'_local_fallback',side_effect=fallback),
      patch.object(after_exit,'schedule') as updater):
    assert ui.main(open_browser=True)==2
    updater.assert_not_called()
assert seen==[True]
"""
        with TemporaryDirectory() as tmp:
            home = Path(tmp).resolve()
            env = {**os.environ, "AST_HOME": str(home/"workspace"), "HOME":str(home),
                   "USERPROFILE":str(home), "AST_BROWSER_QA":"../invalid"}
            result = subprocess.run([sys.executable, "-B", "-c", payload], cwd=base.ROOT,
                                    env=env,capture_output=True,text=True,timeout=20)
            self.assertFalse(list(home.glob(".ast-browser-*")))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "")

    def test_macos_uses_launch_services_without_subprocess_or_argv(self):
        import sys
        from types import SimpleNamespace
        from unittest.mock import Mock
        from core import ui
        cap = "http://127.0.0.1:32123/" + "a"*43 + "/"
        make, opened, drop = Mock(return_value=321), Mock(return_value=0), Mock()
        lib = [SimpleNamespace(CFURLCreateWithBytes=make, CFRelease=drop),
               SimpleNamespace(LSOpenCFURLRef=opened)]
        with (patch.object(sys, "platform", "darwin"), patch("ctypes.CDLL", side_effect=lib) as load,
              patch.object(ui.subprocess, "run") as spawn):
            self.assertTrue(ui._open_default_browser(cap))
            self.assertFalse(ui._open_default_browser("https://example.test/"))
        self.assertEqual(load.call_count, 2)
        make.assert_called_once_with(None, cap.encode(), len(cap), 0x08000100, None)
        opened.assert_called_once_with(321, None)
        drop.assert_called_once_with(321)
        spawn.assert_not_called()
