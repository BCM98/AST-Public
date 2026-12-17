"""Exercise the real Toolbox/ToolProvisioner handoff without network or executable launches."""
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from core.base import Blocked
from core.toolbox import Toolbox
from core.tool_provisioning import OFFER_SECONDS, PINS, ProvisionError, ToolProvisioner, _detect_pe
from test_tool_provisioning import GREEN


class BatchWindows(ToolProvisioner):
    def __init__(self, home, payloads, *, advance, events=None):
        super().__init__(home, discover=lambda _: [])
        self.advance = advance
        self.payloads = payloads
        self.events = events or {}
        self.calls = []

    def _windows_x64(self):
        return True

    def _download(self, pin, destination):
        tool = next(id for id in self.payloads if PINS[id]["url"] == pin["url"])
        self.calls.append(tool)
        if tool == "node":
            self.advance()
        steps = self.events.get(tool, [])
        action = steps.pop(0) if steps else "ok"
        if action == "time-out":
            raise TimeoutError("offline test transport")
        data = self.payloads[tool]
        destination.write_bytes(data if action == "ok" else data[:-1] + bytes([data[-1] ^ 1]))

    def _probe(self, tool, path, *, exact=None, pin_sha=None):
        path = Path(path)
        _detect_pe(path)
        digest = sha256(path.read_bytes()).hexdigest()
        version = PINS[tool]["version"]
        if exact and exact != version:
            raise ProvisionError("VERSION_INCOMPATIBLE")
        if pin_sha and pin_sha != digest:
            raise ProvisionError("EXECUTABLE_SHA_CHANGED")
        return {"path": str(path), "sha256": digest, "version": version}


class ToolboxFlowTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix="ast-toolbox-flow-")
        self.addCleanup(directory.cleanup)
        self.home = Path(directory.name).resolve() / "data"
        self.now = 100
        archive = BytesIO()
        with ZipFile(archive, "w") as container:
            container.writestr(PINS["rg"]["member"], GREEN)
        self.payloads = {"node": GREEN, "rg": archive.getvalue()}
        pins = {
            id: dict(PINS[id], bytes=len(data), max_bytes=len(data), sha256=sha256(data).hexdigest())
            for id, data in self.payloads.items()
        }
        pins["rg"].update(member_bytes=len(GREEN), member_sha256=sha256(GREEN).hexdigest())
        fixture_pins = patch.dict(PINS, pins)
        fixture_pins.start()
        self.addCleanup(fixture_pins.stop)
        fixture_clock = patch("core.tool_provisioning.time.monotonic", side_effect=lambda: self.now)
        fixture_clock.start()
        self.addCleanup(fixture_clock.stop)

    def make_tools(self, events=None):
        app = BatchWindows(self.home, self.payloads, advance=self.advance_past_offer, events=events)
        def health():
            state = {
                "WF-GLB": "AVAILABLE" if app.status("node")["state"] == "READY" else "BLOCKED",
                "WF-GAMEPLAY": "AVAILABLE" if app.status("rg")["state"] == "READY" else "BLOCKED",
            }
            return {"workflows": state, "agent_ready": {}}
        return app, Toolbox(
            app, clock=lambda: self.now, health=health,
            smoke=lambda id: {"state": "DONE", "verified": 1},
        )

    def advance_past_offer(self):
        self.now += OFFER_SECONDS + 1

    def test_one_confirmation_keeps_later_download_approved_after_offer_expires(self):
        app, toolbox = self.make_tools()
        offer = toolbox.offer(["rg", "node"])
        self.assertEqual(offer["state"], "CONSENT_REQUIRED")
        self.assertEqual([row["tool"] for row in offer["items"]], ["node", "rg"])
        self.assertTrue(all(row["scope"] == "per-user" and "nonce" not in row for row in offer["items"]))
        self.assertEqual(app.calls, [])
        self.assertFalse(self.home.exists())

        result = toolbox.decide(offer["nonce"], consent=True)
        self.assertEqual(result["state"], "INSTALLED")
        self.assertEqual(app.calls, ["node", "rg"])
        self.assertEqual(set(json.loads(app.config.read_text())), {"node", "rg"})
        self.assertEqual(set(result["self_tests"]), {"WF-GLB", "WF-GAMEPLAY"})
        self.assertFalse(result["external_agent_authorized"])
        with self.assertRaises(Blocked):
            toolbox.decide(offer["nonce"], consent=True)
        self.assertEqual(app.calls, ["node", "rg"])

    def test_retry_only_still_missing_approved_tool_and_preserve_installed_sibling(self):
        app, toolbox = self.make_tools(events={"node": ["time-out"]})
        reviewed = toolbox.offer(["node", "rg"])
        result = toolbox.decide(reviewed["nonce"], consent=True)
        self.assertEqual(result["state"], "INSTALLED")
        self.assertEqual(app.calls, ["node", "rg", "node"])

    def test_retry_is_bounded_and_never_adds_unapproved_tools(self):
        app, toolbox = self.make_tools(events={"node": ["time-out", "time-out"]})
        reviewed = toolbox.offer(["node"])
        result = toolbox.decide(reviewed["nonce"], consent=True)
        self.assertEqual(result["state"], "FAILED")
        self.assertEqual(app.calls, ["node", "node"])
        self.assertEqual(result["tools"][0]["reason"], "DOWNLOAD_TRANSIENT")
        self.assertFalse(app.config.exists())

    def test_recheck_recognizes_already_ready_tool_without_replacing_it(self):
        app, toolbox = self.make_tools()
        offer = toolbox.offer(["node"])
        with patch.object(app, "status", return_value={
            "tool": "node", "state": "READY", "version": PINS["node"]["version"], "origin": "system",
        }):
            result = toolbox.decide(offer["nonce"], consent=True)
        self.assertEqual(result["state"], "ALREADY_READY")
        self.assertEqual(result["tools"][0]["reason"], "ALREADY_READY")
        self.assertIn("WF-GLB", result["self_tests"])
        self.assertEqual(app.calls, [])
        self.assertFalse(self.home.exists())

    def test_bad_hash_does_not_retry_or_activate(self):
        app, toolbox = self.make_tools(events={"node": ["bad-hash"]})
        reviewed = toolbox.offer(["node", "rg"])
        result = toolbox.decide(reviewed["nonce"], consent=True)
        self.assertEqual(result["state"], "PARTIAL")
        self.assertEqual(app.calls, ["node", "rg"])
        self.assertEqual(result["tools"][0]["reason"], "DOWNLOAD_SHA_MISMATCH")
        self.assertEqual(set(json.loads(app.config.read_text())), {"rg"})

    def test_preconfirmation_expiry_decline_and_manual_only_do_not_download(self):
        app, toolbox = self.make_tools()
        with self.assertRaises(Blocked):
            toolbox.offer(["node", "blender"])
        with patch.object(app, "_windows_x64", return_value=False):
            with self.assertRaises(Blocked):
                toolbox.offer(["node", "rg"])
        denied = toolbox.offer(["node", "rg"])
        self.assertEqual(toolbox.decide(denied["nonce"], consent=False)["state"], "DECLINED")
        with self.assertRaises(Blocked):
            toolbox.decide(denied["nonce"], consent=True)
        late = toolbox.offer(["node", "rg"])
        self.advance_past_offer()
        with self.assertRaises(Blocked):
            toolbox.decide(late["nonce"], consent=True)
        self.assertEqual(app.calls, [])
        self.assertFalse(self.home.exists())

    def test_pin_change_invalidates_whole_batch_before_network(self):
        app, toolbox = self.make_tools()
        reviewed = toolbox.offer(["node", "rg"])
        with patch.dict(PINS["rg"], sha256="a" * 64):
            with self.assertRaises(Blocked):
                toolbox.decide(reviewed["nonce"], consent=True)
        self.assertEqual(app.calls, [])
        self.assertFalse(self.home.exists())
