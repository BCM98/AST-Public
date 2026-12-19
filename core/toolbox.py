"""Local tool catalog and expiring, fixed-vendor installation plans for AST Studio."""
import hmac
import secrets
import sys
import threading
import time
from importlib.metadata import PackageNotFoundError, version

from .base import ROOT, Blocked, read
from .cli import doctor, self_test
from .execute import three_root
from .tool_provisioning import PINS, ProvisionError

LANGS = {"vi", "en", "zh-Hans"}
INSTALLABLE = {"node", "rg"}  # Must also have a fixed Windows x64 vendor pin.
PACKAGE_TOOLS = {"pillow": "Pillow", "psutil": "psutil"}


def load_inventory():
    raw = read(ROOT / "registry/toolbox.json")
    rows, workflows = raw["tools"], raw["workflows"]
    assert len({row["id"] for row in rows}) == len(rows), "Tool IDs must be unique"
    assert len({row["id"] for row in workflows}) == len(workflows), "Workflow IDs must be unique"
    assert all(set(row["role"]) == LANGS for row in rows), "Tool role must have three translations"
    return rows, workflows


class Toolbox:
    def __init__(self, tool, inventory=None, health=doctor, smoke=self_test, clock=time.monotonic):
        self.tool = tool
        self.rows, self.workflows = inventory if inventory is not None else load_inventory()
        self.health, self.smoke = health, smoke
        self.clock = clock
        self.guard = threading.Lock()
        self.plan = None

    def can_auto_install(self):
        return self.tool is not None and self.tool._windows_x64()

    def _status(self, id):
        if id == "python":
            return {"state": "READY" if sys.version_info[:2] == (3, 12) else "FAILED",
                    "version": ".".join(map(str, sys.version_info[:3]))}
        if id in PACKAGE_TOOLS:
            try: return {"state": "READY", "version": version(PACKAGE_TOOLS[id])}
            except PackageNotFoundError: return {"state": "MISSING"}
        if id == "sqlite":
            import sqlite3
            try:
                with sqlite3.connect(":memory:") as db:
                    db.execute("CREATE VIRTUAL TABLE ast_probe USING fts5(value)")
                return {"state":"READY", "version":sqlite3.sqlite_version}
            except sqlite3.Error:
                return {"state":"FAILED"}
        if id in {"three", "GLTFLoader"}:
            try: return {"state": "READY", "version": read(three_root() / "package.json")["version"]}
            except Exception: return {"state": "FAILED"}
        if self.tool is not None and id in INSTALLABLE:
            info = self.tool.status(id)
            return {k: info[k] for k in ("state", "version", "origin") if k in info}
        # Do not search PATH or launch third-party programs to fill a catalogue table.
        return {"state": "NOT_CHECKED"}

    def summary(self):
        proof = self.health()
        status = []
        auto = self.can_auto_install()
        for row in self.rows:
            id = row["id"]
            state = self._status(id)
            mode = "AUTO_INSTALLABLE" if (auto and id in INSTALLABLE and state["state"] == "MISSING") else row["mode"]
            status.append({**row, **state, "mode": mode})
        workflows = []
        for wf in self.workflows:
            id = wf["id"]
            workflows.append({**wf, "active": id in proof["workflows"],
                              "available": proof["workflows"].get(id) == "AVAILABLE",
                              "ready": proof["agent_ready"].get(id) is True})
        # Read-only catalog metadata. Display the WHOLE plan before the click. Do not
        # acquire or consume a grant, get an archive, or run an installer here.
        active = {tool_id for wf in workflows if wf["active"] for tool_id in wf["tools"]}
        downloads = [self._visible({**PINS[row["id"]], "tool": row["id"],
                                    "scope": "per-user", "architecture": "windows-x64"})
                     for row in sorted(status, key=lambda r: r["id"])
                     if auto and row["id"] in INSTALLABLE & active and row["state"] == "MISSING"]
        return {"rows": status, "workflows": workflows, "auto_install_supported": auto,
                "required_downloads": downloads,
                "external_agent_authorized": False,
                "legacy_skill_counts": {"total":111,"workflow":9,"linked_code":28,"reference_docs":74}}

    def _invalidate(self):
        if self.plan:
            for item in self.plan["items"]:
                self.tool.install(item["tool"], item["nonce"], consent=False)
        self.plan = None

    @staticmethod
    def _visible(item):
        return {k: item[k] for k in ("tool", "version", "url", "sha256", "bytes",
                                     "scope", "architecture", "checksum_source") if k in item}

    def offer(self, ids):
        # Any unknown, duplicate, installed, unsupported or manual item rejects the whole request.
        known = {row["id"] for row in self.rows}
        if (not isinstance(ids, list) or not 1 <= len(ids) <= len(INSTALLABLE)
            or any(not isinstance(i, str) or i not in INSTALLABLE or i not in known for i in ids)
            or len(set(ids)) != len(ids) or not self.can_auto_install()):
            raise Blocked("TOOL_SELECTION")
        with self.guard:
            self._invalidate()
            if any(self.tool.status(i)["state"] != "MISSING" for i in ids):
                raise Blocked("TOOL_SELECTION")
            items = []
            try:
                for id in sorted(ids):
                    item = self.tool.offer(id)
                    if item.get("state") != "CONSENT_REQUIRED" or not item.get("nonce"):
                        raise Blocked("TOOL_SELECTION")
                    items.append(item)
                expires = min(item["expires_in"] for item in items)
                self.plan = {"nonce": secrets.token_urlsafe(32), "items": items, "until": self.clock()+expires}
            except Exception:
                for item in items: self.tool.install(item["tool"], item["nonce"], consent=False)
                raise
            return {"nonce": self.plan["nonce"], "state": "CONSENT_REQUIRED", "expires_in": expires,
                    "items": [self._visible(item) for item in items]}

    def decide(self, nonce, consent=False):
        if not isinstance(nonce, str) or len(nonce) != 43 or not nonce.isascii():
            raise Blocked("OFFER_INVALID")
        with self.guard:
            plan = self.plan
            if not plan or not hmac.compare_digest(plan["nonce"], nonce):
                raise Blocked("OFFER_INVALID")
            if consent is not True:
                self._invalidate()
                return {"state": "DECLINED", "external_agent_authorized": False}
            if self.clock() >= plan["until"]:
                self._invalidate()
                raise Blocked("OFFER_INVALID")
            self.plan = None  # replay protection before any external side effects
            try:
                outcomes = self.tool.install_batch(plan["items"], consent=True)
            except ProvisionError as error:
                for item in plan["items"]:
                    self.tool.install(item["tool"], item["nonce"], consent=False)
                raise Blocked(str(error)) from None
            results = [{k: result[k] for k in ("tool", "state", "reason", "version") if k in result}
                       for result in outcomes]

            ready = {row["tool"] for row in results if row["state"] == "READY"}
            installed = any(row["state"] == "READY" and row.get("reason") != "ALREADY_READY" for row in results)
            smoke = {}
            verified_before = self.health()
            for wf in self.workflows:
                id = wf["id"]
                if (ready.intersection(wf["tools"]) and verified_before["workflows"].get(id) == "AVAILABLE"):
                    try:
                        out = self.smoke(id)
                        smoke[id] = {"state": out["state"], "verified": out.get("verified", 0),
                                     "job_id": out.get("job_id")}
                    except Exception:
                        smoke[id] = {"state": "SELF_TEST_FAILED", "verified": 0}
            verified_after = self.health()
            if len(ready) == len(results):
                state = "INSTALLED" if installed else "ALREADY_READY"
            else:
                state = "PARTIAL" if ready else "FAILED"
            return {"state": state, "tools": results, "self_tests": smoke, "workflows_ready": verified_after["agent_ready"],
                    "external_agent_authorized": False}
