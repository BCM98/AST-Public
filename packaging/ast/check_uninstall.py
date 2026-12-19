"""Check the reviewed Windows cleanup list without downloads, NSIS or a Windows host."""
import json
from pathlib import Path, PurePosixPath
import re

HERE = Path(__file__).resolve().parent
# AST.ico and Uninstall.exe are handled by the outer NSIS script.
MANIFEST = "WINDOWS-DRAFT-SHA256.json"
LINE = re.compile(r'(Delete|RMDir)\s+"\$INSTDIR\\([^"\r\n]+)"')


def expected_paths(packaging_dir):
    runtime = (packaging_dir / "runtime-paths.txt").read_text(encoding="ascii").splitlines()
    vendor = json.loads((packaging_dir / "expected-vendor-payload-sha256.json").read_text(encoding="utf-8"))
    paths = ["app/" + name for name in runtime] + list(vendor) + [MANIFEST]
    if len(set(name.casefold() for name in paths)) != len(paths):
        raise ValueError("duplicate expected Windows path")
    return set(paths)


def validate_cleanup(text, files):
    """Require a literal, exact cleanup, with every directory removed after its children."""
    directory_paths = {
        str(parent) for name in files for parent in PurePosixPath(name).parents
        if str(parent) != "."
    }
    seen_files, seen_dirs = set(), set()
    for number, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith(";"):
            continue
        match = LINE.fullmatch(line)
        if not match:
            raise ValueError(f"unreviewed uninstall instruction on line {number}")
        command, encoded = match.groups()
        name = encoded.replace("\\", "/")
        path = PurePosixPath(name)
        if (not name or path.is_absolute() or str(path) != name
                or any(x in (".", "..") for x in path.parts)
                or not re.fullmatch(r"[A-Za-z0-9_./ ()+-]+", name)):
            raise ValueError(f"invalid uninstall path on line {number}")
        expected, seen = (files, seen_files) if command == "Delete" else (directory_paths, seen_dirs)
        if name not in expected:
            raise ValueError(f"unexpected {command} on line {number}: {name}")
        if name in seen:
            raise ValueError(f"duplicate {command} on line {number}: {name}")
        if any(str(parent) in seen_dirs for parent in path.parents):
            raise ValueError(f"directory removed before child on line {number}: {name}")
        seen.add(name)
    if (seen_files, seen_dirs) != (files, directory_paths):
        missing = sorted((files - seen_files) | (directory_paths - seen_dirs))
        raise ValueError("uninstall payload drift (missing): " + repr(missing[:12]))
    return {"files": len(files), "directories": len(directory_paths)}


def check(packaging_dir=HERE):
    return validate_cleanup((packaging_dir / "uninstall-fixed.nsh").read_text(encoding="utf8"),
                            expected_paths(packaging_dir))


if __name__ == "__main__":
    try:
        print(json.dumps(check(), sort_keys=True))
    except (OSError, ValueError) as err:
        raise SystemExit(str(err)) from err
