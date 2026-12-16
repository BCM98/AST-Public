"""Versioned AST installation layout. No use of AST_HOME and no external URLs."""
import contextlib
import ctypes
from ctypes import wintypes
from hashlib import file_digest
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import tempfile

VERSION = re.compile(r"(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\Z")
COMPONENT = re.compile(r"[A-Za-z0-9_+ .()\-]{1,160}\Z")
HEX = re.compile(r"[0-9a-f]{64}\Z")
RESERVED = {"CON", "AUX", "NUL", "PRN",
            *(f"{stem}{i}" for stem in ("COM", "LPT") for i in range(10))}
APPDIR = "AST-Release"
SHORTCUT = "AST Studio.lnk"


class LayoutError(Exception):
    pass


def check(condition, message):
    if not condition:
        raise LayoutError(message)


def version(v):
    parts = isinstance(v, str) and VERSION.fullmatch(v)
    check(parts, "BAD_VERSION")
    return tuple(map(int, parts.groups()))


def known_folder(csidl, *, create=False):
    check(os.name == "nt", "WINDOWS_ONLY")
    shell = ctypes.WinDLL("shell32", use_last_error=True)
    call = shell.SHGetFolderPathW
    call.argtypes = [wintypes.HWND, ctypes.c_int, wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR]
    call.restype = ctypes.c_long
    buf = ctypes.create_unicode_buffer(260)
    check(call(None, csidl | (0x8000 if create else 0), None, 0, buf) == 0 and buf.value, "PROFILE_NOT_FOUND")
    return plain(Path(buf.value), file=False)


def plain(path, file=None):
    """Reject UNC, symlinks/reparse points/ADS and hard-linked regular files."""
    path = Path(path)
    check(path.is_absolute() and not str(path).startswith("\\\\"), "NOT_LOCAL")
    for name in path.parts[1:]:
        check(not (name in (".", "..") or ":" in name or name.endswith((".", " "))), "UNSAFE_PATH")
    for p in (path, *path.parents):
        try:
            attrs = p.lstat()
        except FileNotFoundError:
            continue
        check(not stat.S_ISLNK(attrs.st_mode) and not getattr(attrs, "st_file_attributes", 0) & 0x400,
              "REPARSE_POINT")
        if stat.S_ISREG(attrs.st_mode):
            check(attrs.st_nlink == 1, "HARD_LINK")
    if file is not None:
        check(path.is_file() if file else path.is_dir(), "NOT_PLAIN_FILE_OR_DIRECTORY")
    return path


def member(name):
    p = PurePosixPath(name)
    check(str(p) == name and not p.is_absolute() and bool(p.parts) and all(
        COMPONENT.fullmatch(i) and i not in (".", "..") and not i.endswith((".", " "))
        and i.split(".")[0].upper() not in RESERVED for i in p.parts), "BAD_MEMBER")
    return p


def sha(path):
    with path.open("rb") as inp:
        return file_digest(inp, "sha256").hexdigest()


def verify_payload(root, inventory):
    """Require exactly the declared Windows-safe files, sizes and hashes. No extra DLLs."""
    plain(root, file=False)
    check(isinstance(inventory, dict) and 4 <= len(inventory) <= 1024, "BAD_INVENTORY")
    names, expected_dirs = set(), set()
    for name, info in inventory.items():
        p = member(name)
        names.add(name.casefold())
        expected_dirs.update(str(parent) for parent in p.parents if parent != PurePosixPath("."))
        check(isinstance(info, dict) and set(info) == {"size", "sha256"}
              and type(info["size"]) is int and 0 <= info["size"] <= 128*1024*1024
              and HEX.fullmatch(info["sha256"]), "BAD_INVENTORY")
    check(len(names) == len(inventory) and
          sum(row["size"] for row in inventory.values()) < 512*1024*1024, "BAD_INVENTORY")
    seen = set()
    for folder, dirs, files in os.walk(root, followlinks=False):
        parent = plain(Path(folder), file=False)
        for name in dirs:
            p = plain(parent / name, file=False)
            check(p.relative_to(root).as_posix() in expected_dirs, "EXTRA_DIRECTORY")
        for name in files:
            p = plain(parent / name, file=True)
            rel = p.relative_to(root).as_posix()
            row = inventory.get(rel)
            check(row is not None and p.stat().st_size == row["size"] and sha(p) == row["sha256"], "PAYLOAD_HASH")
            seen.add(rel)
    check(seen == set(inventory), "MISSING_MEMBER")


def read_pointer(root):
    p = plain(root / "active.json")
    if not p.exists():
        return None
    check(plain(p, file=True).stat().st_size <= 1024, "BAD_POINTER")
    data = json.loads(p.read_text(encoding="utf-8"))
    check(isinstance(data, dict) and set(data) == {"schema", "active", "anchor", "previous", "shortcut_sha256"}
          and type(data["schema"]) is int and data["schema"] == 1
          and isinstance(data["shortcut_sha256"], str) and HEX.fullmatch(data["shortcut_sha256"]), "BAD_POINTER")
    current, anchor, previous = data["active"], data["anchor"], data["previous"]
    check(version(current) >= version(anchor) and
          (previous is None or version(anchor) <= version(previous) < version(current)), "BAD_POINTER")
    for v in {current, anchor}:
        release = plain(root / "versions" / v, file=False)
        marker = plain(release / "app" / "VERSION", file=True)
        check(marker.stat().st_size < 32 and marker.read_text(encoding="utf-8").strip() == v, "BAD_VERSION_MARKER")
    return data


def move(src, dst, replace=False):
    check(src.parent == dst.parent, "NONATOMIC_LOCATION")
    # MOVEFILE_WRITE_THROUGH plus optional REPLACE_EXISTING: one bytewise verified
    # object on the same volume; do not copy/delete across volumes.
    if os.name == "nt":
        call = ctypes.WinDLL("kernel32", use_last_error=True).MoveFileExW
        call.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD]
        call.restype = wintypes.BOOL
        if not call(str(src), str(dst), 8 | int(replace)):
            raise ctypes.WinError(ctypes.get_last_error())
    elif replace:
        os.replace(src, dst)
    else:
        check(not dst.exists(), "ALREADY_EXISTS")
        src.rename(dst)


def atomic_file(dst, body, replace=False):
    fd, tmp = tempfile.mkstemp(dir=plain(dst.parent, file=False), prefix=".ast-release-")
    temp = Path(tmp)
    try:
        with os.fdopen(fd, "wb") as out:
            out.write(body)
            out.flush()
            os.fsync(out.fileno())
        move(temp, dst, replace)
    finally:
        temp.unlink(missing_ok=True)


@contextlib.contextmanager
def transaction(root):
    with plain(root / "deploy.lock").open("a+b") as lease:
        if not lease.tell():
            lease.write(b"0")
            lease.flush()
        lease.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(lease.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lease.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield
