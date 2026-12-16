"""AST macOS bootstrap. The existing CLI and Studio remain unmodified."""
import contextlib
import os
import re
import runpy
import subprocess
import sys
from pathlib import Path

APP = Path(__file__).resolve().parent / "app" / "launcher.py"
GUI = not sys.argv[1:] or (len(sys.argv) == 2 and sys.argv[1].startswith("-psn_"))


class Browser:
    # AST Studio prints the one-time local URL after binding the listener.
    # Never log the URL; pass it over stdin rather than a command-line argument.
    opened = False

    def write(self, message):
        if not self.opened and re.fullmatch(r"http://127\.0\.0\.1:\d{1,5}/[a-zA-Z0-9_-]{43}/", message):
            subprocess.run(["/usr/bin/osascript", "-"],
                           input='open location "' + message + '"\n',
                           text=True, timeout=20, check=True,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            self.opened = True
        return len(message)

    def flush(self):
        pass


def start():
    os.umask(0o077)
    if GUI or sys.argv[1:] == ["ui"]:
        sys.path.insert(0, str(APP.parent))
        from core.ui import ASSETS
        # Only two fixed, bundled presentation files differ from the source.
        ASSETS[""] = (str(APP.parent.parent / "studio.html"), "text/html")
        ASSETS["style.css"] = (str(APP.parent.parent / "studio.css"), "text/css")
    if not GUI:
        runpy.run_path(str(APP), run_name="__main__")
        return
    sys.argv = [str(APP), "ui"]
    stream = Browser()
    try:
        with contextlib.redirect_stdout(stream):
            runpy.run_path(str(APP), run_name="__main__")
    except SystemExit as exc:
        if exc.code in (0, None) and stream.opened:
            return
    except Exception:
        pass
    subprocess.run(["/usr/bin/osascript", "-"],
                   input='display alert "AST Studio" message "Không mở được AST. Kiểm tra quyền ghi vào ~/AST-Workspace và trình duyệt mặc định. / Check your workspace and default browser." as warning\n',
                   text=True, timeout=90, check=False)
    raise SystemExit(1)


if __name__ == "__main__":
    start()
