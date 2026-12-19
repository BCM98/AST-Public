"""The optional star invitation never talks to GitHub; only a user may navigate there."""
import contextlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
REPO = "https://github.com/BCM98/AST-Public"
CLIENT = build_opener(ProxyHandler({}))


def req(url, endpoint, body=None, origin=None):
    r = Request(url + endpoint,
                data=None if body is None else json.dumps(body).encode(),
                headers={"Origin": origin or "http://" + urlsplit(url).netloc,
                         "Content-Type": "application/json"})
    with CLIENT.open(r, timeout=10) as resp:
        return json.load(resp)


@contextlib.contextmanager
def studio(home):
    with subprocess.Popen([sys.executable, "-I", "-B", "-X", "utf8", str(ROOT / "launcher.py"), "ui"],
                          env={**os.environ, "AST_HOME": str(home)},
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as proc:
        url = proc.stdout.readline().strip()
        if not url.startswith("http://127.0.0.1:"):
            raise AssertionError("Studio did not open")
        try:
            yield url
        finally:
            try:
                req(url, "api/quit", {})
                proc.wait(timeout=8)
            finally:
                if proc.poll() is None:
                    proc.kill()


class InvitationTest(unittest.TestCase):
    def test_dismissal_is_local_and_survives_restarting_studio(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / "ast"
            marker = home / "config" / "support-invitation-hidden.json"
            with studio(home) as url:
                setup = req(url, "api/locale")
                self.assertTrue(setup["show_support_invitation"])
                for lang in ("vi", "en", "zh-Hans"):
                    for token in ("title", "invitation", "open", "dismiss"):
                        self.assertTrue(setup["labels"][lang]["support." + token].strip())
                self.assertFalse(marker.exists())
                for body, origin, status in (({}, "https://invalid.example", 404), ({"star": True}, None, 409)):
                    with self.assertRaises(HTTPError) as cm:
                        req(url, "api/support-dismiss", body, origin)
                    self.assertEqual(cm.exception.code, status)
                self.assertFalse(marker.exists())
                self.assertEqual(req(url, "api/support-dismiss", {}), {"hidden": True})
                self.assertEqual(json.loads(marker.read_bytes()), {"hidden": True})
            with studio(home) as url:
                self.assertFalse(req(url, "api/locale")["show_support_invitation"])

    @unittest.skipUnless(os.environ.get("AST_TEST_CHROMIUM"), "optional local Chromium smoke")
    def test_actual_browser_invitations(self):
        from playwright.sync_api import sync_playwright
        with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.environ["AST_TEST_CHROMIUM"], headless=True,
                                         args=["--no-sandbox","--disable-dev-shm-usage"])
            try:
                for action in ("dismiss", "open"):
                    home = Path(tmp) / action
                    with studio(home) as url:
                        context = browser.new_context(service_workers="block")
                        # Route all nonlocal requests to a fixture; do not contact GitHub.
                        external = []
                        def route(r):
                            if urlsplit(r.request.url).netloc == urlsplit(url).netloc:
                                return r.continue_()
                            external.append((r.request.method, r.request.url, r.request.headers.get("referer")))
                            r.fulfill(status=200, content_type="text/html", body="repo fixture")
                        context.route("**/*", route)
                        page = context.new_page()
                        page.goto(url)
                        page.locator("#support-dismiss").wait_for()
                        page.locator("#locale").select_option("en")
                        page.get_by_role("button", name="Hide this invitation", exact=True).wait_for()
                        self.assertEqual(external, [])
                        with page.expect_response(lambda r: r.url == url+"api/support-dismiss") as saved:
                            if action == "dismiss":
                                page.locator("#support-dismiss").click()
                            else:
                                with context.expect_page() as opened:
                                    page.locator("#support-open").click()
                                child = opened.value
                                child.wait_for_load_state()
                                self.assertEqual(child.url, REPO)
                                self.assertTrue(child.evaluate("window.opener === null"))
                        self.assertTrue(saved.value.ok)
                        self.assertEqual(external, [] if action == "dismiss" else [("GET", REPO, None)])
                        page.reload()
                        page.get_by_role("heading", name="AST Public", exact=True).wait_for()
                        page.wait_for_function("document.getElementById('updates-version').textContent !== ''")
                        self.assertFalse(page.locator("#support-invite").is_visible())
                        self.assertFalse(req(url, "api/locale")["show_support_invitation"])
                        context.close()
            finally:
                browser.close()
