"""Bundled deploy step. Reads only a signed-installer payload and a per-user profile."""
from hashlib import sha256
import json
from pathlib import Path
import shutil
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "payload"))
from release_layout import (
    APPDIR, HEX, SHORTCUT, atomic_file, check, known_folder, member, move,
    plain, read_pointer, sha, transaction, verify_payload, version,
)


def deploy(payload, root, shortcut, shortcut_bytes, candidate, inventory, upgrade):
    """Plain cross-platform copy/activate logic. Windows entry owns signature/mode checks."""
    verify_payload(payload, inventory)
    marker = plain(payload / "app" / "VERSION", file=True)
    check(marker.read_text(encoding="utf-8").strip() == candidate, "WRONG_PAYLOAD_VERSION")
    v = version(candidate)
    for name in ("runtime/python.exe", "app/launcher.py", "release_dispatch.py", "release_layout.py"):
        check(name in inventory, "INCOMPLETE_APP")

    if upgrade:
        plain(root, file=False)
    else:
        plain(root).mkdir(exist_ok=True)
    with transaction(root):
        pointer = read_pointer(root)
        bootstrap = pointer is None
        # Never silently bootstrap a fresh install. Shortcut/data stays untouched on upgrade.
        check(not upgrade or not bootstrap, "MANUAL_BOOTSTRAP_REQUIRED")
        check((not bootstrap and version(pointer["active"]) < v) or bootstrap, "NOT_NEWER")
        if bootstrap:
            check(shortcut_bytes is not None and not plain(shortcut).exists(), "SHORTCUT_CONFLICT")
        else:
            check(sha(plain(shortcut,file=True)) == pointer["shortcut_sha256"],"SHORTCUT_CHANGED")
        activity = plain(root / "activity.lock")
        if bootstrap and not activity.exists():
            with activity.open("xb") as lease:
                lease.write(b"AST activity lease\n")
        plain(activity,file=True)

        versions = plain(root / "versions")
        versions.mkdir(exist_ok=True)
        dest = plain(versions / candidate)
        if dest.exists():
            # Can recover only an exact orphan left by an interrupted previous activation.
            verify_payload(dest, inventory)
        else:
            tmp = Path(tempfile.mkdtemp(prefix=".ast-stage-", dir=versions))
            try:
                for name in inventory:
                    rel = member(name)
                    source = plain(payload / rel, file=True)
                    path = plain(tmp / rel)
                    path.parent.mkdir(parents=True, exist_ok=True)
                    with source.open("rb") as src, path.open("xb") as out:
                        shutil.copyfileobj(src, out)
                verify_payload(tmp, inventory)
                move(tmp, dest)  # no replacement and both directories are on the same volume
            finally:
                if tmp.exists():
                    shutil.rmtree(tmp)

        new_pointer = {"schema":1, "active":candidate,
                       "anchor":candidate if bootstrap else pointer["anchor"],
                       "previous":None if bootstrap else pointer["active"],
                       "shortcut_sha256":sha256(shortcut_bytes).hexdigest() if bootstrap else pointer["shortcut_sha256"]}
        if bootstrap:
            # Install one immutable shortcut targeting the anchor, not this pointer.
            # An existing shortcut is never modified. No Windows default/registry associations.
            atomic_file(shortcut, shortcut_bytes)
        try:
            atomic_file(plain(root / "active.json"), json.dumps(new_pointer,sort_keys=True).encode() + b"\n",
                        replace=not bootstrap)
        except BaseException:
            if bootstrap and shortcut.is_file() and sha(shortcut) == sha256(shortcut_bytes).hexdigest():
                shortcut.unlink()
            raise
        return new_pointer


def entry(argv):
    version_arg, manifest_sha, mode, exe_arg, shortcut_arg = argv
    version(version_arg)
    check(HEX.fullmatch(manifest_sha) and mode in ("manual","upgrade"), "BAD_ARGUMENTS")
    manifest = plain(HERE / "inventory.json", file=True)
    check(manifest.stat().st_size < 256*1024 and sha(manifest) == manifest_sha, "MANIFEST_HASH")
    data = json.loads(manifest.read_text(encoding="utf-8"))
    check(set(data) == {"version","files","signer"} and version_arg == data["version"], "BAD_MANIFEST")
    payload = plain(HERE / "payload", file=False)
    verify_payload(payload, data["files"])
    sys.path.insert(0, str(payload / "app"))
    from core.win_gate import locked_setup
    from core.win_verify import check_authenticode, standard_token
    check(standard_token(), "NON_STANDARD_TOKEN")
    if mode == "upgrade":
        check(HEX.fullmatch(data["signer"]), "UNPINNED_INSTALLER")
        exe = plain(Path(exe_arg), file=True)
        with locked_setup(exe):
            check(check_authenticode(exe, data["signer"], product="AST", version=version_arg), "INSTALLER_SIGNATURE")
    else:
        # All normal signed build releases verify the signature even when started by hand.
        if data["signer"]:
            exe = plain(Path(exe_arg), file=True)
            with locked_setup(exe):
                check(check_authenticode(exe, data["signer"], product="AST", version=version_arg), "INSTALLER_SIGNATURE")
    root = known_folder(0x001c) / APPDIR  # CSIDL_LOCAL_APPDATA; ignore environment overrides
    programs = known_folder(0x0002, create=(mode == "manual"))     # CSIDL_PROGRAMS; no all-users shortcut
    link = plain(Path(shortcut_arg), file=True) if mode == "manual" else None
    raw = link.read_bytes() if link and link.stat().st_size <= 16384 else None
    deploy(payload, root, programs / SHORTCUT, raw, version_arg, data["files"], mode == "upgrade")


if __name__ == "__main__":
    try:
        entry(sys.argv[1:])
    except Exception:
        print("AST: update not activated; previous versions and user data were not changed.",file=sys.stderr)
        raise SystemExit(2)
