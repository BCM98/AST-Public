"""Serve only the local AST preview files; no write/API endpoints."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
ENTRY = "/ui/map3d/index.html"
FILES = {
    ENTRY: "text/html; charset=utf-8",
    "/ui/map3d/styles.css": "text/css; charset=utf-8",
    "/ui/map3d/viewer.mjs": "text/javascript; charset=utf-8",
    "/examples/map3d/demo.json": "application/json; charset=utf-8",
    "/map-report.json": "application/json; charset=utf-8",
    "/vendor/three/LICENSE": "text/plain; charset=utf-8",
    "/vendor/three/build/three.core.js": "text/javascript; charset=utf-8",
    "/vendor/three/build/three.module.js": "text/javascript; charset=utf-8",
}


class Handler(BaseHTTPRequestHandler):
    def send_preview(self, include_body):
        # A fixed host whitelists the local origin and rejects DNS rebinding hosts.
        host = f"127.0.0.1:{self.server.server_port}"
        if self.headers.get("Host", "") != host:
            self.send_error(400, "Open the printed 127.0.0.1 URL")
            return
        try:
            path = urlsplit(self.path).path
        except ValueError:
            self.send_error(400, "Invalid preview path")
            return
        if path == "/":
            self.send_response(302)
            self.send_header("Location", ENTRY)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if path not in FILES:
            self.send_error(404)
            return
        target = (ROOT / path[1:]).resolve()
        try:
            if not target.is_relative_to(ROOT):
                raise OSError("Outside the preview folder")
            data = target.read_bytes()
        except OSError:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", FILES[path])
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.end_headers()
        if include_body:
            self.wfile.write(data)

    def do_GET(self):
        self.send_preview(True)

    def do_HEAD(self):
        self.send_preview(False)


def main():
    parser = argparse.ArgumentParser(description="Serve the AST map preview on this computer")
    parser.add_argument("--port", type=int, default=0,
                        help="default: select a free loopback port")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("--port must be 0 to 65535")
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        print(f"http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
