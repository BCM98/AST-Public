"""Immutable bootstrap entry point: launch only the active AST version, no shell."""
from pathlib import Path
import subprocess
import sys

anchor = Path(__file__).resolve().parent
sys.path.insert(0, str(anchor))
from release_layout import check, plain, read_pointer


def main():
    check(anchor.parent.name == "versions", "WRONG_ANCHOR")
    root = anchor.parent.parent
    data = read_pointer(root)
    check(data and data["anchor"] == anchor.name, "NO_ACTIVE_VERSION")
    target = plain(root / "versions" / data["active"], file=False)
    interpreter = plain(target / "runtime" / "python.exe", file=True)
    entry = plain(target / "app" / "launcher.py", file=True)
    return subprocess.call([str(interpreter), "-I", "-B", "-X", "utf8", str(entry),
                            *(sys.argv[1:] or ["ui"])], cwd=target, shell=False)


if __name__ == "__main__":
    try:
        result = main()
    except Exception:
        print("AST deployment is not ready. Launch a retained version or repair manually.", file=sys.stderr)
        result = 1
    raise SystemExit(result)
