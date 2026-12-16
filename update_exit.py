"""Windows helper started by Studio on a clean exit, never a network updater."""
from pathlib import Path
import sys

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from core.after_exit import wait_and_apply
    try:
        ok = len(sys.argv) == 3 and wait_and_apply(*sys.argv[1:])
    except Exception:
        ok = False
    raise SystemExit(0 if ok else 1)
