"""Loopback-only AST Studio. Never runs a command from a request."""
from base64 import b64decode
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
import subprocess
import sys
from pathlib import Path
import secrets
import struct
import threading

from .base import HOME, ROOT, Blocked, read, save, within
from .catalog import valid_symbol_query
from .cli import doctor, init_data, self_test
from .toolbox import Toolbox
from .updates import Updates
from .execute import assets, exact_binding, execute, find_job, reserve, validate, workflow, register_asset

SAFE_LANGS = {"vi", "en", "zh-Hans"}
LIMIT = 20_000_000
ASSETS = {"": ("index.html", "text/html"), "style.css": ("style.css", "text/css"),
          "app.js": ("app.js", "application/javascript")}
MAP_ASSETS = {
    'ui/production/unity.html': 'text/html',
    'ui/production/unity.mjs': 'text/javascript',
    'unity/Editor/ASTBridgeImporter.cs': 'application/octet-stream',
    'unity/Runtime/ASTMapWalkTest.cs': 'application/octet-stream',
    'ui/map3d/quality-unity-scene.mjs': 'text/javascript',
    'docs/UNITY_BRIDGE.md': 'text/plain',
    'ui/production/index.html': 'text/html',
    'ui/production/vfx.html': 'text/html',
    'ui/production/vfx.mjs': 'text/javascript',
    'ui/production/sfx.html': 'text/html',
    'ui/production/sfx.mjs': 'text/javascript',
    'ui/production/hud.html': 'text/html',
    'ui/production/hud.mjs': 'text/javascript',

    'ui/map3d/quality-metrics.mjs': 'text/javascript',
    'ui/map3d/quality-advisor.mjs': 'text/javascript',
    'ui/map3d/quality-guidance.mjs': 'text/javascript',
    'ui/production/hud.css': 'text/css',
    'ui/production/hud-runtime.css': 'text/css',
    'ui/production/index.css': 'text/css',
    'ui/production/sfx.css': 'text/css',
    'ui/production/unity.css': 'text/css',
    'ui/production/vfx.css': 'text/css',
    'ui/map3d/quality-advisor.css': 'text/css',
    'ui/map3d/quality-preset.mjs': 'text/javascript',
    'ui/map3d/quality-art-controls.mjs': 'text/javascript',
    'ui/map3d/quality-world512.mjs': 'text/javascript',
    'ui/map3d/quality-grid512.mjs': 'text/javascript',
    'ui/map3d/quality-grid512.css': 'text/css',
    'examples/map3d/lotus50.json': 'application/json',
    'examples/map3d/dao-nguyen.art.json': 'application/json',
    'examples/map3d/lotus512.json': 'application/json',
    'examples/map3d/lotus512-profile.json': 'application/json',
    'examples/map3d/viewer-config.json': 'application/json',
    'ui/map3d/quality-wetland512.mjs': 'text/javascript',
    'ui/map3d/quality.html': 'text/html',
    'ui/map3d/quality.css': 'text/css',
    'ui/map3d/quality-viewer.mjs': 'text/javascript',
    'ui/map3d/quality-water.mjs': 'text/javascript',
    'ui/map3d/quality-land.mjs': 'text/javascript',
    'ui/map3d/quality-bridge.mjs': 'text/javascript',
    'ui/map3d/quality-foliage.mjs': 'text/javascript',
    'examples/map3d/lotus.json': 'application/json',
    'examples/map3d/lotus-style.json': 'application/json',

    "ui/map3d/index.html": "text/html",
    "ui/map3d/styles.css": "text/css",
    "ui/map3d/viewer.mjs": "application/javascript",
    "examples/map3d/demo.json": "application/json",
    "vendor/three/build/three.core.js": "application/javascript",
    "vendor/three/build/three.module.js": "application/javascript",
}
job_lock = threading.Lock()


LOCAL_URL = re.compile(r"http://127\.0\.0\.1:[1-9]\d{0,4}/[A-Za-z0-9_-]{43}/")
QA_NONCE = re.compile(r"[a-f0-9]{32}")


def _mac(script, timeout=60):
    return subprocess.run(["/usr/bin/osascript", "-"], input=script, text=True, timeout=timeout,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False).returncode == 0


def _windows_dialog(message, style):
    from ctypes import windll
    return windll.user32.MessageBoxW(None, message, "AST Studio", style)


def _open_macos_url(url):
    """Open through Launch Services, without a script or a process argument."""
    from ctypes import CDLL, c_char_p, c_int32, c_long, c_uint32, c_void_p
    cf = CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    ls = CDLL("/System/Library/Frameworks/CoreServices.framework/CoreServices")
    make = cf.CFURLCreateWithBytes
    make.argtypes = [c_void_p, c_char_p, c_long, c_uint32, c_void_p]
    make.restype = c_void_p
    release = cf.CFRelease
    release.argtypes = [c_void_p]
    release.restype = None
    open_url = ls.LSOpenCFURLRef
    open_url.argtypes = [c_void_p, c_void_p]
    open_url.restype = c_int32
    encoded_url = url.encode("ascii")
    local = make(None, encoded_url, len(encoded_url), 0x08000100, None)
    if not local:
        return False
    try:
        return open_url(local, None) == 0
    finally:
        release(local)


def _open_default_browser(url):
    if not LOCAL_URL.fullmatch(url):
        return False
    if sys.platform == "win32":
        os.startfile(url)
        return True
    if sys.platform == "darwin":
        return _open_macos_url(url)
    # Packaged GUI launch is supported on Windows and macOS only.
    return False


def _local_fallback(url):
    if not LOCAL_URL.fullmatch(url):
        return False
    try:
        if sys.platform == "win32":
            text = ("AST chưa thấy trình duyệt mở. Ctrl+C sao chép nội dung hộp thoại. "
                    "Chỉ dùng địa chỉ trên máy này. OK để giữ AST chạy; Cancel để thoát.\n\n" + url)
            return _windows_dialog(text, 0x00010031) == 1
        if sys.platform == "darwin":
            return _mac('display dialog "Sao chép địa chỉ chỉ để mở trên máy này." default answer "'
                        + url + '" buttons {"Cancel", "OK"} default button "OK" cancel button "Cancel" '
                        'with title "AST Studio" with icon caution\n', timeout=120)
        if sys.stderr is not None and sys.stderr.isatty():
            print("AST Studio chưa mở. Chạy lại bằng ui --no-open-browser.", file=sys.stderr, flush=True)
    except (OSError, subprocess.SubprocessError):
        pass
    return False


class _BrowserProof:
    """Opt-in native QA receipt. Never record a URL, port, header value or workspace path."""
    def __init__(self, enabled):
        self.lock = threading.Lock()
        self.stream = None
        nonce = os.environ.get("AST_BROWSER_QA", "")
        if enabled and QA_NONCE.fullmatch(nonce):
            try:
                self.stream = (Path.home() / (".ast-browser-" + nonce + ".json")).open("x", encoding="ascii")
            except OSError:
                pass

    @property
    def enabled(self):
        return self.stream is not None

    def emit(self, event, ua="", **fields):
        family = next((name for needle, name in (
            ("Edg/", "Edge"), ("Firefox/", "Firefox"), ("Chrome/", "Chrome"),
            ("Safari/", "Safari")) if needle in ua), "Other")
        with self.lock:
            if self.stream is not None:
                try:
                    self.stream.write(json.dumps({"event": event, "pid": os.getpid(), "family": family, **fields}) + "\n")
                    self.stream.flush()
                except OSError:
                    pass

    def close(self):
        with self.lock:
            if self.stream is not None:
                self.stream.close()
                self.stream = None


def register_browser(payload):
    if not isinstance(payload,dict) or "workflow" not in payload: raise Blocked("BAD_REQUEST")
    spec = workflow(payload["workflow"])
    require_fields(payload, {"workflow", "filename", "bytes", *(("query",) if spec["module"]=="symbols" else ())})
    if spec["module"]=="symbols" and not valid_symbol_query(payload["query"]):
        raise Blocked("BAD_REQUEST")
    filename = payload["filename"]
    if not isinstance(filename, str) or len(filename) > 120 or '/' in filename or chr(92) in filename or Path(filename).name != filename:
        raise Blocked("ASSET_SCOPE")
    ext = Path(filename).suffix.lower()
    if ext not in spec["input_schema"]["extensions"] or not isinstance(payload["bytes"], str):
        raise Blocked("ASSET_TYPE")
    data = b64decode(payload["bytes"], validate=True)
    if not 1 <= len(data) <= 12_000_000:
        raise Blocked("ASSET_SIZE")
    if ext == ".glb" and (len(data)<20 or struct.unpack_from("<4sII",data)!= (b"glTF",2,len(data))):
        raise Blocked("ASSET_TYPE")
    from hashlib import sha256
    h = sha256(data).hexdigest()
    label = "Upload"+h[:20]
    category="mesh" if ext==".glb" else ("code" if ext==".cs" else "evidence")
    # JPEG aliases share one content pin. Preserve old .jpeg paths for existing
    # jobs, and never trust a stored path or allow a different file type.
    aliases = (".jpg", ".jpeg") if ext in (".jpg", ".jpeg") else (ext,)
    pin = assets().get(label)
    pinned_ext = aliases[0] if pin is None else pin.get("format")
    if pinned_ext not in aliases:
        raise Blocked("ASSET_BINDING")
    p = within(HOME/"inputs"/(label+pinned_ext), HOME/"inputs")
    if pin is None:
        if not p.exists():
            with p.open("xb") as stream: stream.write(data)
        register_asset(label,p,"BrowserImport",h,category,internal=True)
    exact_binding(label,p,h,category)
    job=reserve(spec["id"], {"assets":[label],**({"query":payload["query"]} if spec["module"]=="symbols" else {})}, "ASTUI")
    result=execute(job)
    if result["state"] in ("DONE","REVIEW_REQUIRED"):
        valid=validate(job)
        manifest=read(within(valid["manifest"],find_job(job)))
        if manifest["items"][label]["input_hash"]!=h:
            raise Blocked("ASSET_BINDING")
    return result


def require_fields(payload, allowed):
    if not isinstance(payload,dict) or set(payload)!=allowed:
        raise Blocked("BAD_REQUEST")


def main(open_browser=False):
    init_data()
    seen_browser = threading.Event()
    ended = threading.Event()
    cancelled_start = threading.Event()
    try:
        from .tool_provisioning import ToolProvisioner
        tool = ToolProvisioner(HOME)
    except ImportError:
        tool = None

    toolbox = Toolbox(tool)
    updates = Updates(job_lock)
    def has(paths): return all((ROOT / path).is_file() for path in paths)
    map3d_preview = has(("ui/map3d/index.html","ui/map3d/styles.css","ui/map3d/viewer.mjs","examples/map3d/demo.json","vendor/three/build/three.core.js","vendor/three/build/three.module.js"))
    lotus_preview = map3d_preview and has(n for n in MAP_ASSETS if ("quality" in n or "lotus" in n) and "512" not in n)
    dao_nguyen_preview = lotus_preview and has(("examples/map3d/lotus50.json","examples/map3d/dao-nguyen.art.json","examples/map3d/lotus512-profile.json"))
    world512_preview = lotus_preview and has(n for n in MAP_ASSETS if "512" in n or "viewer-config" in n)
    production_preview = lotus_preview and has(n for n in MAP_ASSETS if n.startswith(("ui/production/","unity/","docs/")))
    token=secrets.token_urlsafe(32)
    prefix="/"+token+"/"
    locale=within(HOME/"config"/"locale.json")
    support_hidden=HOME/"config"/"support-invitation-hidden.json"
    locales=read(ROOT/"registry/locales.json")

    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args): pass

        def send(self,payload,mime="application/json",status=200,download=None):
            self.send_response(status)
            self.send_header("Content-Type", mime+"; charset=UTF-8")
            self.send_header("Cache-Control","no-store")
            self.send_header("Referrer-Policy","no-referrer")
            self.send_header("X-Content-Type-Options","nosniff")
            self.send_header("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
            if download:
                self.send_header("Content-Disposition",'attachment; filename="'+download+'"')
            self.send_header("Content-Length",str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def json(self,obj,status=200):
            self.send(json.dumps(obj,ensure_ascii=False,default=str).encode(),status=status)

        def allowed(self):
            return self.headers.get("Host")==host and self.path.startswith(prefix)

        def do_GET(self):
            if not self.allowed():
                return self.json({"error":"NOT_FOUND"},404)
            key=self.path[len(prefix):]
            if key in ASSETS:
                path,mime=ASSETS[key]
                self.send((ROOT/"ui"/path).read_bytes(),mime)
                if not key:
                    launch_proof.emit("document", self.headers.get("User-Agent", ""))
                return
            if map3d_preview and key in MAP_ASSETS:
                if not (ROOT / key).is_file(): return self.json({"error":"NOT_FOUND"},404)
                return self.send((ROOT / key).read_bytes(), MAP_ASSETS[key],download=Path(key).name if key in {"unity/Editor/ASTBridgeImporter.cs","unity/Runtime/ASTMapWalkTest.cs","docs/UNITY_BRIDGE.md"} else None)
            if key=="guide":return self.send((ROOT/"docs"/"AI_AGENT_GUIDE.md").read_bytes(),"text/plain")
            if key=="api/locale":
                user=read(locale).get("locale") if locale.is_file() else "vi"
                self.json({"locale":user if user in SAFE_LANGS else "vi","labels":locales,
                           "map3d_preview": map3d_preview, "lotus_preview":lotus_preview, "dao_nguyen_preview":dao_nguyen_preview, "world512_preview":world512_preview, "production_preview":production_preview,
                           "show_support_invitation": not support_hidden.exists(),
                           **({"launch_proof": True} if launch_proof.enabled else {})})
                seen_browser.set()
                return
            if key=="api/updates":return self.json(updates.status())
            if key=="api/health":return self.json(doctor())
            if key=="api/toolbox":return self.json(toolbox.summary())
            if key=="intro":return self.send((ROOT/"README.md").read_bytes(),"text/plain")
            if key in ("intro-vi","intro-en","intro-zh-Hans"):
                return self.send((ROOT/"docs"/("INTRODUCTION."+key[6:]+".md")).read_bytes(),"text/plain")
            if key=="api/tools":
                if tool is None:return self.json({"state":"UNSUPPORTED"})
                state=tool.status("node")
                state['auto_install_supported']=tool._windows_x64()
                return self.json({k:state[k] for k in ("tool","state","reason","version","origin","auto_install_supported") if k in state})
            if key.startswith("api/receipt/"):
                try:
                    job=key.rsplit("/",1)[1]
                    proof=validate(job)
                    target=within(Path(proof["manifest"]),find_job(job))
                    return self.send(target.read_bytes(),"application/json",download=job+".json")
                except Exception:
                    pass
            self.json({"error":"NOT_FOUND"},404)

        def do_POST(self):
            if not self.allowed() or self.headers.get("Origin")!="http://"+host:
                return self.json({"error":"NOT_FOUND"},404)
            if self.headers.get("Content-Type")!="application/json":
                return self.json({"error":"BAD_REQUEST"},400)
            try:
                size=int(self.headers.get("Content-Length","0"))
                if not 1<=size<=LIMIT:
                    raise Blocked("SIZE_LIMIT")
                payload=json.loads(self.rfile.read(size))
                key=self.path[len(prefix):]
                if key=="api/locale":
                    require_fields(payload,{"locale"})
                    lang=payload["locale"]
                    if lang not in SAFE_LANGS:raise Blocked("LOCALE")
                    save(locale,{"locale":lang});return self.json({"locale":lang})
                if key=="api/support-dismiss":
                    require_fields(payload,set())
                    save(support_hidden,{"hidden":True})
                    return self.json({"hidden":True})
                if key=="api/browser-ready" and launch_proof.enabled:
                    fields = {"title_matches", "visible", "interactive"}
                    require_fields(payload, fields)
                    if not all(payload[k] is True for k in fields):
                        raise Blocked("BAD_REQUEST")
                    launch_proof.emit("ready", self.headers.get("User-Agent", ""), **payload)
                    return self.json({"state": "READY"})
                if key=="api/quit":
                    require_fields(payload,set())
                    if (updates.state["state"] in ("CHECKING","DOWNLOADING")
                            or not job_lock.acquire(blocking=False)):
                        return self.json({"error":"BUSY"},409)
                    try:
                        self.json({"state":"CLOSING"})
                    finally:
                        server.shutdown()
                    return
                if key=="api/updates-install":
                    require_fields(payload,{"enabled"})
                    return self.json(updates.configure_install(payload["enabled"]))
                if key=="api/updates-policy":
                    require_fields(payload,{"enabled"})
                    return self.json(updates.configure(payload["enabled"]))
                if key=="api/updates-check":
                    require_fields(payload,set())
                    return self.json(updates.check())
                if key=="api/updates-download":
                    require_fields(payload,{"version","sha256","consent"})
                    if payload["consent"] is not True:raise Blocked("CONSENT_REQUIRED")
                    return self.json(updates.check(selected=(payload["version"],payload["sha256"])))
                if key=="api/toolbox-offer":
                    require_fields(payload,{"tools"})
                    return self.json(toolbox.offer(payload["tools"]))
                if key=="api/toolbox-decline":
                    require_fields(payload,{"nonce"})
                    return self.json(toolbox.decide(payload["nonce"],consent=False))
                if key=="api/tool-offer":
                    require_fields(payload,{"tool"})
                    if tool is None or payload["tool"]!="node":raise Blocked("UNSUPPORTED")
                    return self.json(tool.offer("node"))
                if key=="api/tool-decline":
                    require_fields(payload,{"tool","nonce"})
                    if tool is None or payload["tool"]!="node":raise Blocked("UNSUPPORTED")
                    return self.json(tool.install("node",payload["nonce"],consent=False))
                if not job_lock.acquire(blocking=False):
                    return self.json({"error":"BUSY"},409)
                try:
                    if key=="api/toolbox-confirm":
                        require_fields(payload,{"nonce","consent"})
                        if payload["consent"] is not True:
                            raise Blocked("CONSENT_REQUIRED")
                        return self.json(toolbox.decide(payload["nonce"],consent=True))
                    if key=="api/tool-install":
                        require_fields(payload,{"tool","nonce","consent"})
                        if tool is None or payload["tool"]!="node" or payload["consent"] is not True:
                            raise Blocked("CONSENT_REQUIRED")
                        return self.json(tool.install("node",payload["nonce"],consent=True))
                    if key=="api/self-test":
                        require_fields(payload,{"workflow"})
                        ans=self_test(payload["workflow"])
                    elif key=="api/inspect":
                        ans=register_browser(payload)
                    else: return self.json({"error":"NOT_FOUND"},404)
                    return self.json({k:ans[k] for k in ("state","job_id","success","total",
                                       "cache_hits","verified","agent_ready","telemetry") if k in ans})
                finally:
                    job_lock.release()
            except (OSError,ValueError,RuntimeError,KeyError,Blocked,TypeError):
                self.json({"error":"BLOCKED"},409)

    server=ThreadingHTTPServer(("127.0.0.1",0),Handler)
    host="127.0.0.1:"+str(server.server_port)
    url = "http://" + host + prefix
    launch_proof = _BrowserProof(open_browser)

    def bring_up_browser():
        try:
            accepted = _open_default_browser(url)
        except (OSError, AttributeError, subprocess.SubprocessError):
            accepted = False
        launch_proof.emit("dispatch", accepted=accepted)
        if (accepted and seen_browser.wait(18)) or seen_browser.is_set() or ended.is_set():
            return
        launch_proof.emit("fallback")
        if not _local_fallback(url) and not seen_browser.is_set() and not ended.is_set():
            cancelled_start.set()
            server.shutdown()

    try:
        if not open_browser:
            print(url, flush=True)
        updates.start()
        if open_browser:
            threading.Thread(target=bring_up_browser, name="ast-open-browser", daemon=True).start()
        server.serve_forever()
    except KeyboardInterrupt:
        return 0
    finally:
        ended.set()
        server.server_close()
        launch_proof.close()
    if cancelled_start.is_set():
        return 2
    if updates.state["state"] == "REJECTED":
        return 0
    try:
        from .after_exit import schedule
        schedule()
    except Exception:
        if not open_browser and sys.stdout is not None:
            print("AST: update handoff deferred.", flush=True)
    return 0
