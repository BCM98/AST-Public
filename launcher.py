"""AST standalone source preview entry point."""
import sys
from pathlib import Path

root = Path(__file__).resolve().parent
sys.path.insert(0, str(root))


def _show_startup_error(text=None):
    # This fallback deliberately imports only stdlib, so missing app dependencies
    # and workspace failures still show a local warning from Windows pythonw.
    if text is None:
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


def _run(desktop):
    # This portable map tool needs no external Python packages or AST_HOME.
    if sys.argv[1:2] == ["map3d-preview"]:
        from core.map3d_preview import main
        return main(sys.argv[2:])
    try:
        from core.cli import main
        from core.after_exit import app_session
    except ModuleNotFoundError as error:
        package = {"PIL": "Pillow", "psutil": "psutil"}.get(error.name)
        if package is None:
            raise
        message = (
            f"AST thiếu gói {package}. Nếu chạy từ mã nguồn, dùng Python 3.12 trong "
            "môi trường riêng và chạy python -m pip install -r requirements.txt. "
            "Nếu dùng bộ cài, kiểm SHA-256 và cài lại đúng gói AST."
        )
        if desktop:
            _show_startup_error(message)
        elif sys.stderr is not None:
            print(message, file=sys.stderr)
        return 2
    with app_session():
        return main()


if __name__ == "__main__":
    desktop = len(sys.argv) > 1 and sys.argv[1] == "ui" and "--open-browser" in sys.argv[2:]
    try:
        code = _run(desktop)
    except Exception:
        if not desktop:
            raise
        _show_startup_error()
        code = 2
    raise SystemExit(code)
