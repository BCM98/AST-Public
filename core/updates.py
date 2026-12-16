"""Optional Studio updates. A download never executes a program or replaces AST."""
from base64 import b64decode, b64encode
import os
import re
import uuid
import shutil
import threading
import time

from . import release_feed
from .base import HOME, VERSION, Blocked, digest, lock, mkdir, read, require, save, within
from .release_trust import valid_pin, verify_manifest, version_key
from .tool_provisioning import ToolProvisioner, _plain_path, _detect_pe, ProvisionError

REPO = "BCM98/AST-Public"
# Set the audited RSA-3072 public modulus at build time only. Never read a key
# from the workspace, network, UI, user input, environment or manifest.
PUBLISHER_MODULUS = ""
DAY = 86400


def _config():
    path = within(HOME / "config" / "release-updates.json")
    if not path.exists():
        return {"auto": False, "next": 0}
    require(path.stat().st_size <= 2048, "UPDATE_CONFIG")
    cfg = read(path)
    require(isinstance(cfg, dict) and type(cfg.get("auto")) is bool
            and type(cfg.get("next")) is int, "UPDATE_CONFIG")
    return cfg


def _set_config(cfg):
    save(HOME / "config" / "release-updates.json", cfg)


def _check_floor(info, cfg):
    # A previously verified 2.0 cannot be silently replaced by a replay of 1.9,
    # even if the installed app is older than both, or the 2.0 receipt expired.
    if "highest" in cfg:
        old = version_key(cfg["highest"])
        new = version_key(info["version"])
        require(new > old or (new == old and cfg["hash"] == info["sha256"]), "REPLAY")


def _verified(body, signature, tag):
    return verify_manifest(body, signature, modulus=PUBLISHER_MODULUS,
                           product="AST", current=VERSION, tag=tag)


def _cached(*, cleanup=False):
    receipt = within(HOME / "updates" / "verified.json")
    if not receipt.exists():
        return None
    require(receipt.stat().st_size < 16384, "UPDATE_RECEIPT")
    data = read(receipt)
    if (not cleanup and isinstance(data["tag"], str) and data["tag"].startswith("v")
            and version_key(data["tag"][1:]) <= version_key(VERSION)):
        return None
    # Older verified packages are eligible for cleanup only, never execution.
    info = verify_manifest(b64decode(data["body"], validate=True),
                           b64decode(data["signature"], validate=True), tag=data["tag"],
                           product="AST", modulus=PUBLISHER_MODULUS,
                           current="0.0.0" if cleanup else VERSION)
    _check_floor(info, _config())
    path = _plain_path(within(receipt.parent / info["filename"]), file=True)
    require(path.stat().st_size == info["size"] and digest(path) == info["sha256"], "BAD_FILE")
    _detect_pe(path)
    return {**info, "path": str(path)}


def _stage(proof, cfg):
    info, body, signature = proof
    tag = "v" + info["version"]
    root = mkdir(_plain_path(HOME / "updates"))
    for stale in root.glob(".ast-update-*.part"):
        if re.fullmatch(r"\.ast-update-[0-9a-f]{32}\.part", stale.name) and stale.is_file():
            within(stale).unlink(missing_ok=True)
    temp = within(root / (".ast-update-" + uuid.uuid4().hex + ".part"))
    exe = _plain_path(within(root / info["filename"]))
    try:
        previous = _cached(cleanup=True)
    except (OSError, ValueError, Blocked, ProvisionError, KeyError, TypeError, RecursionError):
        previous = None
    # Do not replace unknown or tampered files, even if a receipt happens to exist.
    require(not exe.exists(), "NAME_CONFLICT")
    require(shutil.disk_usage(root).free > info["size"] + 150_000_000, "DISK")
    try:
        with temp.open("xb") as out:
            release_feed.download(repo=REPO, manifest=info, out=out)
            out.flush()
            os.fsync(out.fileno())
        require(_verified(body, signature, tag) == info, "CHANGED")
        require(within(temp).stat().st_size == info["size"] and digest(temp) == info["sha256"], "BAD_FILE")
        _detect_pe(temp)
        if os.name == "nt":
            # Keep Windows' Internet-zone protection. Fail closed if unavailable.
            with open(str(temp) + ":Zone.Identifier", "xb") as zone:
                zone.write(b"[ZoneTransfer]\r\nZoneId=3\r\n")
        _check_floor(info, cfg)
        cfg.update(highest=info["version"], hash=info["sha256"])
        _set_config(cfg)
        require(not within(exe).exists(), "NAME_CONFLICT")
        # Windows rename refuses replacement even if a conflicting name raced the check.
        within(temp).rename(within(exe))
        save(root / "verified.json", {"body": b64encode(body).decode("ascii"),
             "signature": b64encode(signature).decode("ascii"), "tag": tag})
        if previous:
            old = within(previous["path"])
            if old != exe and old.is_file() and digest(old) == previous["sha256"]:
                old.unlink(missing_ok=True)
    finally:
        within(temp).unlink(missing_ok=True)


class Updates:
    """UI-local manager. No persistent service. Application is a separate exit handoff."""
    def __init__(self, job_lock):
        self.jobs = job_lock
        self.wake = threading.Event()
        self.state = {"state": "IDLE"}
        self.supported = ToolProvisioner._windows_x64() and valid_pin(PUBLISHER_MODULUS)

    def status(self):
        from . import after_exit
        result = {"current": VERSION, "supported": self.supported, "auto": False,
                  "install":False, "can_install":self.supported and after_exit.allowed()}
        if not self.supported:
            return dict(result, state="NO_KEY" if not valid_pin(PUBLISHER_MODULUS) else "UNSUPPORTED")
        try:
            cfg = _config()
            result.update(auto=cfg["auto"], install=cfg.get("install") is True and result["can_install"]
                          and cfg["auto"], **self.state)
            if result["state"] in {"STAGED", "IDLE"}:
                cached = _cached()
                if cached:
                    result.update(state="STAGED", release=cached)
                    if after_exit._attempted(cached):
                        result.update(state="ATTEMPTED", release=None)
                    elif result["install"] and after_exit._eligible(cached):
                        result["state"] = "PENDING_EXIT"
                elif result["state"] == "STAGED":
                    raise ValueError("CACHE_CHANGED")
            return result
        except (OSError, ValueError, Blocked, ProvisionError, KeyError, TypeError, RecursionError):
            return dict(result, state="REJECTED", release=None)

    def configure(self, enabled):
        require(self.supported and type(enabled) is bool, "DISABLED")
        with lock("release-updates"):
            cfg = _config()
            if enabled != cfg["auto"]:
                cfg.update(auto=enabled, next=0, install=False)
                _set_config(cfg)
        self.wake.set()
        return self.status()

    def configure_install(self, enabled):
        from .after_exit import allowed
        require(self.supported and type(enabled) is bool and (not enabled or allowed()), "DISABLED")
        with lock("release-updates"):
            cfg = _config()
            require(cfg["auto"] or not enabled, "AUTO_REQUIRED")
            cfg.update(install=enabled)
            _set_config(cfg)
        return self.status()

    def check(self, *, automatic=False, selected=None):
        if not self.supported:
            return self.status()
        try:
            with lock("release-updates"):
                cfg = _config()
                if automatic and (not cfg["auto"] or time.time() < cfg["next"]):
                    return None
                if self.jobs.locked():
                    self.state = {"state": "DEFERRED"}
                else:
                    self.state = {"state": "CHECKING"}
                    try:
                        self.state = self._check(cfg, automatic, selected)
                    except (OSError, ValueError, Blocked, ProvisionError, KeyError, TypeError, RecursionError) as ex:
                        self.state = {"state": "UNAVAILABLE" if isinstance(ex, OSError) else "REJECTED"}
                    if self.state["state"] != "DEFERRED":
                        interval = 3600 if self.state["state"] in ("UNAVAILABLE", "REJECTED") else DAY
                        cfg["next"] = int(time.time()) + interval
                        _set_config(cfg)
        except (OSError, ValueError, Blocked, KeyError, TypeError, RecursionError):
            return dict(self.status(), state="BUSY")
        return self.status()

    def _check(self, cfg, automatic, selected):
        try:
            proof = release_feed.latest(repo=REPO, product="AST", current=VERSION,
                                        modulus=PUBLISHER_MODULUS, evidence=True)
        except FileNotFoundError:
            return {"state": "NO_RELEASE"}
        if not proof:
            return {"state": "CURRENT"}
        info = proof[0]
        _check_floor(info, cfg)
        if selected is not None:
            require(selected == (info["version"], info["sha256"]), "OFFER_CHANGED")
        try:
            cached = _cached()
        except (OSError, ValueError, Blocked, ProvisionError, KeyError, TypeError, RecursionError):
            cached = None  # A damaged receipt never authorizes a download.
        if cached:
            _check_floor(info, {"highest": cached["version"], "hash": cached["sha256"]})
            if cached["version"] == info["version"]:
                return {"state": "STAGED"}
        if not automatic and selected is None:
            return {"state": "AVAILABLE", "release": info}
        if self.jobs.locked():
            return {"state": "DEFERRED"}
        self.state = {"state": "DOWNLOADING"}
        _stage(proof, cfg)
        return {"state": "STAGED"}

    def start(self):
        if self.supported:
            threading.Thread(target=self._poll, name="AST release check", daemon=True).start()

    def _poll(self):
        while True:
            self.check(automatic=True)
            self.wake.wait(60)
            self.wake.clear()
