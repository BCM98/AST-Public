"""Opt-in per-user update handoff. This helper cannot accept a URL, file or command."""
import contextlib
import os
from pathlib import Path
import re
import subprocess
import sys

import psutil

from . import updates
from .base import HOME, ROOT, lock, read, require, save, utc, within
from .win_gate import locked_setup, session_lock
from .win_verify import check_authenticode, standard_token

# Build-time pin, lowercase SHA-256 of the approved Authenticode leaf certificate DER.
# An unsigned preview never spawns an installer, even with edited preferences.
PUBLISHER_CERT_SHA256 = ""


def pinned():
    return (os.name == "nt" and updates.valid_pin(updates.PUBLISHER_MODULUS)
            and bool(re.fullmatch("[0-9a-f]{64}", PUBLISHER_CERT_SHA256)))


def allowed():
    return pinned() and standard_token()


def app_session():
    return session_lock(ROOT / "VERSION") if pinned() else contextlib.nullcontext()


def _record():
    return within(HOME / "config" / "release-attempt.json")


def _attempted(info):
    path = _record()
    if not path.exists():
        return False
    require(path.stat().st_size < 2048, "ATTEMPT_RECORD")
    entry = read(path)
    require(isinstance(entry, dict) and "sha256" in entry, "ATTEMPT_RECORD")
    return info["sha256"] == entry["sha256"]


def _enabled():
    cfg = updates._config()
    return cfg["auto"] and cfg.get("install") is True


def _eligible(info):
    return info and info.get("install") == "per-user-nsis-s-v1" and not _attempted(info)


def _assert_idle():
    for path in (HOME / "workspaces").glob("*/*/state.json"):
        state = read(within(path))
        require(isinstance(state, dict) and state.get("state") not in ("RUNNING", "QUEUED"), "JOBS_PENDING")


def _run(path):
    return subprocess.run([str(path), "/S", "/AST-UPDATE-1"], cwd=ROOT,
                          stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                          shell=False, check=False, creationflags=subprocess.CREATE_NO_WINDOW).returncode


def _apply():
    """Called only after the owning Studio process has exited. Hold both leases to completion."""
    if not allowed():
        return False
    with session_lock(ROOT / "VERSION", exclusive=True), lock("release-updates"):
        if not _enabled():
            return False
        _assert_idle()
        info = updates._cached()
        if not _eligible(info):
            return False
        path = Path(info["path"])
        with locked_setup(path):
            if not check_authenticode(path, PUBLISHER_CERT_SHA256, product="AST", version=info["version"]):
                save(_record(), {"sha256": info["sha256"], "version": info["version"],
                                 "time": utc(), "state": "AUTHENTICODE_REJECTED"})
                return False
            # Recheck bytes, signed metadata, expiry and operator consent under the lease.
            require(updates._cached() == info and _enabled() and allowed(), "CHANGED")
            _assert_idle()
            event = {"sha256": info["sha256"], "version": info["version"], "time": utc(), "state": "STARTING"}
            save(_record(), event)  # durable one-attempt marker before CreateProcess
            try:
                code = _run(path)
            except OSError:
                save(_record(), dict(event, state="LAUNCH_FAILED"))
                raise
            save(_record(), dict(event, state="EXITED", exit_code=code))
            return code == 0


def schedule():
    if not allowed():
        return
    with lock("release-updates"):
        if not _enabled() or not _eligible(updates._cached()):
            return
        _assert_idle()
        parent = psutil.Process()
        subprocess.Popen([sys.executable, "-I", "-B", "-X", "utf8", str(ROOT / "update_exit.py"),
                          str(parent.pid), str(parent.create_time())], cwd=ROOT, shell=False,
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         creationflags=subprocess.CREATE_NO_WINDOW)


def wait_and_apply(pid, created):
    if not allowed():
        return False
    try:
        parent = psutil.Process(int(pid))
        if parent.create_time() != float(created):
            return False
        parent.wait(timeout=45)
    except psutil.NoSuchProcess:
        pass
    return _apply()
