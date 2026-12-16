"""AST standalone source preview entry point."""
import sys
from pathlib import Path

root = Path(__file__).resolve().parent
sys.path.insert(0, str(root))


def _show_startup_error():
    # This fallback deliberately imports only stdlib, so missing app dependencies
    # and workspace failures still show a local warning from Windows pythonw.
    text = ("Không thể khởi động AST Studio. Kiểm tra quyền ghi thư mục dữ liệu AST. "
            "Dùng lệnh doctor hoặc ui để kiểm tra.")
    try:
        if sys.platform == "win32":
            from ctypes import windll
            windll.user32.MessageBoxW(None, text, "AST Studio", 0x00010030)
        elif sys.platform == "darwin":
            import subprocess
            subprocess.run(["/usr/bin/osascript", "-"],
                           input='display alert "AST Studio" message "' + text + '" as warning\n',
                           text=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                           check=False, timeout=90)
        elif sys.stderr is not None:
            print(text, file=sys.stderr, flush=True)
    except Exception:
        if sys.stderr is not None:
            print(text, file=sys.stderr, flush=True)


if __name__ == "__main__":
    desktop = len(sys.argv) > 1 and sys.argv[1] == "ui" and "--open-browser" in sys.argv[2:]
    try:
        from core.cli import main
        from core.after_exit import app_session
        with app_session():
            code = main()
    except Exception:
        if not desktop:
            raise
        _show_startup_error()
        code = 2
    raise SystemExit(code)
