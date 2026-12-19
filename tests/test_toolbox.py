"""Offline tool planning, archive safety, and live hosted runtimes when provisioned."""
import copy
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from core.base import Blocked
from core.toolbox import Toolbox, load_inventory
from core.tool_provisioning import PINS, PinnedAssetRedirect, ProvisionError, ToolProvisioner, _prepare_payload, _github_asset

class MockTools:
    def __init__(self):
        self.calls=[]
        self.missing={"rg","node"}
    def _windows_x64(self):return True
    def status(self,tool):return {"state":"MISSING" if tool in self.missing else "READY"}
    def offer(self,tool):
        return {"tool":tool,"state":"CONSENT_REQUIRED","nonce":"fixture:"+tool,"expires_in":20,**PINS[tool]}
    def install_batch(self, items, *, consent):
        return [self.install(item["tool"], item["nonce"], consent=consent) for item in items]
    def install(self,tool,nonce,*,consent):
        self.calls.append((tool,nonce,consent))
        if consent and tool=="node":
            self.missing.remove(tool)
            return {"tool":tool,"state":"READY"}
        return {"tool":tool,"state":"FAILED" if consent else "DECLINED"}

class ToolboxTest(unittest.TestCase):
    def setUp(self):
        self.m=MockTools()
        self.state={"workflows":{"WF-GLB":"AVAILABLE","WF-GAMEPLAY":"BLOCKED"},"agent_ready":{}}
        self.time=100
        self.test=Toolbox(self.m,health=lambda:self.state,smoke=lambda w:{"state":"REVIEW_REQUIRED","verified":1},clock=lambda:self.time)

    def test_exact_legacy_names_and_no_historical_ready(self):
        rows,w=load_inventory()
        self.assertEqual(len(rows),47)
        self.assertEqual(sum(r["category"]=="placeholder" for r in rows),6)
        self.assertEqual(len(w),10)
        self.assertTrue(all(not r.get("ready") for r in rows))

    def test_offer_contains_only_reviewable_metadata_and_preserves_scope(self):
        a=self.test.offer(["rg","node"])
        self.assertEqual(a["state"],"CONSENT_REQUIRED")
        self.assertEqual([r["tool"] for r in a["items"]],["node","rg"])
        self.assertTrue(all("sha256" in r and "url" in r and "nonce" not in r for r in a["items"]))
        self.assertEqual(self.m.calls,[])
        result=self.test.decide(a["nonce"],True)
        self.assertEqual(result["state"],"PARTIAL")
        self.assertEqual(list(result["self_tests"]),["WF-GLB"])
        self.assertEqual(result["workflows_ready"],{})
        self.assertFalse(result["external_agent_authorized"])
        with self.assertRaises(Blocked): self.test.decide(a["nonce"],True)

    def test_required_pin_preview_is_exact_and_does_not_offer(self):
        with patch.object(self.m, "offer", side_effect=AssertionError("preview is not approval")):
            rows = self.test.summary()["required_downloads"]
            self.assertEqual(self.m.calls, [])
            self.assertIsNone(self.test.plan)
            self.assertEqual([x["tool"] for x in rows], ["node", "rg"])
            self.assertTrue(all("nonce" not in x and x["scope"] == "per-user" for x in rows))
            self.assertEqual(sum(x["bytes"] for x in rows), sum(PINS[t]["bytes"] for t in ("node","rg")))
            self.m.missing.remove("rg")
            self.assertEqual([r["tool"] for r in self.test.summary()["required_downloads"]],["node"])
            with patch.object(self.m,"_windows_x64",return_value=False):
                self.assertEqual(self.test.summary()["required_downloads"], [])

    def test_expired_declined_or_replaced_never_downloads(self):
        x=self.test.offer(["node"])
        y=self.test.offer(["rg"])
        with self.assertRaises(Blocked): self.test.decide(x["nonce"],True)
        self.assertEqual(self.test.decide(y["nonce"],False)["state"],"DECLINED")
        with self.assertRaises(Blocked): self.test.decide(y["nonce"],True)
        x=self.test.offer(["node"])
        self.time+=20
        with self.assertRaises(Blocked): self.test.decide(x["nonce"],True)
        self.assertTrue(all(not t[2] for t in self.m.calls))

    def test_manual_unknown_duplicate_and_present_are_rejected(self):
        for ids in ([],["Blender"],["node",{}],["node","node"],["node","blender"]):
            with self.assertRaises(Blocked): self.test.offer(ids)
        self.m.missing.remove("node")
        with self.assertRaises(Blocked): self.test.offer(["node"])
        self.assertFalse(self.m.calls)

    def test_linux_never_offers_vendor_packages(self):
        with patch.object(self.m,"_windows_x64",return_value=False):
            state=self.test.summary()
            self.assertFalse(state["auto_install_supported"])
            self.assertFalse(any(r["mode"]=="AUTO_INSTALLABLE" for r in state["rows"]))
            with self.assertRaises(Blocked): self.test.offer(["node"])

    def test_hash_pinned_single_member_only(self):
        with tempfile.TemporaryDirectory() as td:
            d=Path(td)
            m=PINS["rg"]["member"]
            archive=d/"download"
            with ZipFile(archive,'w') as z:
                z.writestr(m,b'safe bytes')
                z.writestr('../../outside.exe',b'not extracted')
            p={**PINS["rg"],"member_bytes":10,"member_sha256":hashlib.sha256(b'safe bytes').hexdigest()}
            payload=d/"payload";payload.mkdir()
            self.assertEqual(_prepare_payload("rg",p,archive,payload).read_bytes(),b"safe bytes")
            self.assertEqual([r.name for r in payload.iterdir()],["rg.exe"])
            self.assertFalse((d/"outside.exe").exists())
            with self.assertRaises(ProvisionError):
                _prepare_payload("rg",{**p,"member_sha256":"f"*64},archive,payload)

    def test_github_redirect_does_not_accept_host_tricks(self):
        good="https://release-assets.githubusercontent.com/github-production-release-asset-2e65be/53631945/23f3f0ef-c6f5-49c2-b661-9ef1bb2bd61d"
        self.assertTrue(_github_asset(good))
        for url in (good.replace("https:","http:"),good.replace("githubusercontent.com","githubusercontent.com.evil.test"),
                    good.replace("release-assets","somewhere"),good.replace("/github-production-release-asset-2e65be","/else")):
            self.assertFalse(_github_asset(url))

    def test_vendor_receipt_does_not_trust_user_written_origin(self):
        with tempfile.TemporaryDirectory() as td:
            tool=ToolProvisioner(Path(td))
            forged={"origin":"vendor","path":str(Path(td)/"node.exe"),"sha256":PINS["node"]["sha256"],
                    "version":PINS["node"]["version"]}
            with patch.object(tool,"_windows_x64",return_value=True),patch.object(tool,"_probe") as spy:
                with self.assertRaisesRegex(ProvisionError,"VENDOR_RECEIPT_INVALID"):
                    tool._registered("node",forged)
                spy.assert_not_called()
