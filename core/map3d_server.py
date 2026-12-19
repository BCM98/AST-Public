"""Serve only the local AST preview files; no write/API endpoints."""
import argparse
import hashlib
import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
ENTRY = "/ui/map3d/index.html"
FILES = {
    '/ui/production/unity.html': 'text/html',
    '/ui/production/unity.mjs': 'text/javascript',
    '/unity/Editor/ASTBridgeImporter.cs': 'application/octet-stream',
    '/unity/Runtime/ASTMapWalkTest.cs': 'application/octet-stream',
    '/ui/map3d/quality-unity-scene.mjs': 'text/javascript',
    '/docs/UNITY_BRIDGE.md': 'text/plain',
    '/ui/production/index.html': 'text/html',
    '/ui/production/vfx.html': 'text/html',
    '/ui/production/vfx.mjs': 'text/javascript',
    '/ui/production/sfx.html': 'text/html',
    '/ui/production/sfx.mjs': 'text/javascript',
    '/ui/production/hud.html': 'text/html',
    '/ui/production/hud.mjs': 'text/javascript',

    '/ui/map3d/quality-metrics.mjs': 'text/javascript',
    '/ui/map3d/quality-advisor.mjs': 'text/javascript',
    '/ui/map3d/quality-guidance.mjs': 'text/javascript',
    '/ui/production/hud.css': 'text/css',
    '/ui/production/hud-runtime.css': 'text/css',
    '/ui/production/index.css': 'text/css',
    '/ui/production/sfx.css': 'text/css',
    '/ui/production/unity.css': 'text/css',
    '/ui/production/vfx.css': 'text/css',
    '/ui/map3d/quality-advisor.css': 'text/css',
    '/ui/map3d/quality-preset.mjs': 'text/javascript',
    '/ui/map3d/quality-art-controls.mjs': 'text/javascript',
    '/ui/map3d/quality-world512.mjs': 'text/javascript',
    '/ui/map3d/quality-grid512.mjs': 'text/javascript',
    '/ui/map3d/quality-grid512.css': 'text/css',
    '/examples/map3d/lotus50.json': 'application/json',
    '/examples/map3d/dao-nguyen.art.json': 'application/json',
    '/examples/map3d/lotus512.json': 'application/json',
    '/examples/map3d/lotus512-profile.json': 'application/json',
    '/examples/map3d/viewer-config.json': 'application/json',
    '/ui/map3d/quality-wetland512.mjs': 'text/javascript',
    '/ui/map3d/quality.html': 'text/html',
    '/ui/map3d/quality.css': 'text/css',
    '/ui/map3d/quality-viewer.mjs': 'text/javascript',
    '/ui/map3d/quality-water.mjs': 'text/javascript',
    '/ui/map3d/quality-land.mjs': 'text/javascript',
    '/ui/map3d/quality-bridge.mjs': 'text/javascript',
    '/ui/map3d/quality-foliage.mjs': 'text/javascript',
    '/examples/map3d/lotus.json': 'application/json',
    '/examples/map3d/lotus-style.json': 'application/json',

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
            self.send_header("Location", "/ui/map3d/quality.html" if (ROOT / "ui/map3d/quality.html").is_file() else ENTRY)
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


def verify_bundle():
    """Verify local delivery completeness without serving, altering or executing assets."""
    report = ROOT / "map-report.json"
    try:
        if report.is_symlink() or report.stat().st_size > 8 * 1024 * 1024:
            raise ValueError("invalid report")
        inventory = json.loads(report.read_bytes())["bundle_integrity"]
        entries = inventory["sha256"]
        allowed = {name[1:] for name in FILES} | {"LICENSE", "NOTICE", "START-HERE.txt", "serve-preview.py"}
        allowed.discard("map-report.json")
        required = {"LICENSE", "NOTICE", "START-HERE.txt", "serve-preview.py", ENTRY[1:],
                    "examples/map3d/demo.json", "vendor/three/build/three.module.js"}
        if (inventory["schema"] != "ast.map3d.bundle-integrity/1" or not isinstance(entries, dict)
                or not required <= entries.keys() <= allowed):
            raise ValueError("invalid inventory")
        bad = []
        for name, expected in sorted(entries.items()):
            path = ROOT / name
            if not isinstance(expected, str) or not re.fullmatch(r"[0-9a-f]{64}", expected):
                raise ValueError("invalid checksum")
            try:
                if path.resolve() != path or not path.is_file():
                    bad.append(name)
                    continue
                with path.open("rb") as source:
                    digest = hashlib.sha256()
                    for chunk in iter(lambda: source.read(65536), b""):
                        digest.update(chunk)
                if digest.hexdigest() != expected:
                    bad.append(name)
            except (OSError, RuntimeError):
                bad.append(name)
        return {"state": "MISMATCH" if bad else "PASS", "checked": len(entries), "mismatches": bad}
    except (ValueError, OSError, KeyError, TypeError):
        return {"state": "INVALID_REPORT", "checked": 0, "mismatches": []}


def main():
    parser = argparse.ArgumentParser(description="Serve the AST map preview on this computer")
    parser.add_argument("--port", type=int, default=0,
                        help="default: select a free loopback port")
    parser.add_argument("--verify", action="store_true", help="check exported files offline and exit without starting a server")
    args = parser.parse_args()
    if args.verify:
        result = verify_bundle()
        print(json.dumps(result, ensure_ascii=True, sort_keys=True))
        return 0 if result["state"] == "PASS" else 1
    if not 0 <= args.port <= 65535:
        parser.error("--port must be 0 to 65535")
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        print(f"http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    raise SystemExit(main())
