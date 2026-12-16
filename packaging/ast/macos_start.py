"""Open the browser from Finder; preserve explicit launcher CLI arguments."""
import os
import runpy
import sys
from pathlib import Path

APP = Path(__file__).resolve().parent / "app" / "launcher.py"


def start():
    os.umask(0o077)
    if len(sys.argv) == 1 or (len(sys.argv) == 2 and sys.argv[1].startswith("-psn_")):
        sys.argv = [str(APP), "ui", "--open-browser"]
    runpy.run_path(str(APP), run_name="__main__")


if __name__ == "__main__":
    start()
