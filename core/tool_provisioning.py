"""AST, quản lý tiện ích tùy chọn. Không cấp quyền/cài tự động; không phụ thuộc mạng khi dò.

Dùng `ToolProvisioner(AST_HOME)`; `offer(tool)` trả nonce tạm cho đúng tool và
phiên bản. Chỉ gọi `install(..., consent=True)` sau khi người dùng bấm xác nhận.
Chỉ truyền `link` từ lệnh local khi người dùng tự chọn đường dẫn và xác nhận.
"""
from __future__ import annotations

import hashlib
import hmac
import http.client
import json
import os
from pathlib import Path
import platform
import re
import secrets
import shutil
import ssl
import stat
import struct
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit
from zipfile import BadZipFile, ZipFile


TOOLS = {'node': ('Node.js', (22, 0, 0), r'(?m)^v(\d+\.\d+\.\d+)\s*$'),
         'rg': ('ripgrep', (15, 2, 0), r'(?m)^ripgrep (\d+\.\d+\.\d+)(?: |$)')}
# Auto-download allowlist: Node for GLB and Ripgrep for fixed-input symbol inspection. Neither is bundled.
# Không đọc URL/checksum từ form, input job hay config.
PINS = {
    'node': {
        'version': '26.15.0',
        'url': 'https://nodejs.org/dist/v26.15.0/win-x64/node.exe',
        'checksum_source': 'https://nodejs.org/download/release/v26.15.0/SHASUMS256.txt.asc',
        # GPG VALIDSIG matched the Node.js project’s published release fingerprint.
        'signer_fingerprint': '5BE8A3F6C8A5C01D106C0AD820B1A390B168D356',
        'sha256': '833569f1bb586ea2e7547383f02b5f1fc3fb70fd9204399c40625603c3794588',
        'bytes': 99895112, 'max_bytes': 99895112,
    },
    'rg': {
        'version': '15.2.0',
        'url': 'https://github.com/BurntSushi/ripgrep/releases/download/15.2.0/ripgrep-15.2.0-x86_64-pc-windows-msvc.zip',
        'checksum_source': 'https://api.github.com/repos/BurntSushi/ripgrep/releases/tags/15.2.0',
        'sha256': '71b2fef860abe467217a538ff31de02f5258807c0129f771846f87bd029aafc5',
        'bytes': 1789611, 'max_bytes': 1789611,
        'member': 'ripgrep-15.2.0-x86_64-pc-windows-msvc/rg.exe',
        'member_sha256': '14231169855ec5205cf5a1b6f1db358ff4aed4247c86b69ce8aae647c77f6680',
        'member_bytes': 4218880,
    },
}
OFFER_SECONDS = 300
IO_CHUNK = 1024 * 1024
MAX_CONFIG = 100 * 1024
HEX64 = re.compile('[0-9a-f]{64}\\Z')
WIN_RESERVED = {'CON', 'AUX', 'NUL', 'PRN', 'CONIN$', 'CONOUT$',
                *(f'{s}{n}' for s in ('COM', 'LPT') for n in '0123456789¹²³')}


class ProvisionError(Exception):
    """Mã nội bộ cố định; không trả đường dẫn/thông tin exception không tin cậy qua UI."""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ProvisionError('DOWNLOAD_REDIRECT')


def _github_asset(url):
    p = urlsplit(url)
    # BurntSushi/ripgrep (53631945): current CDN route and legacy sharded route.
    return (p.scheme == 'https' and p.netloc == 'release-assets.githubusercontent.com'
            and not p.fragment and re.fullmatch(
                r'/github-production-release-asset(?:-[0-9a-f]{6})?/53631945/'
                r'[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}', p.path) is not None)


class PinnedAssetRedirect(urllib.request.HTTPRedirectHandler):
    def __init__(self, source):
        self.source = source
        self.used = False

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if (self.used or req.full_url != self.source or self.source != PINS['rg']['url']
                or code not in (301, 302, 303, 307, 308) or not _github_asset(newurl)):
            raise ProvisionError('DOWNLOAD_REDIRECT')
        self.used = True
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _prepare_payload(tool, pin, payload, assembled):
    exe = assembled/(tool+'.exe')
    if 'member' not in pin:
        payload.rename(exe)
        return exe
    # Never extract the archive tree or trust member-supplied filesystem destinations.
    with ZipFile(payload) as archive:
        matches = [f for f in archive.infolist() if f.filename == pin['member']]
        if len(matches) != 1:
            raise ProvisionError('DOWNLOAD_ARCHIVE')
        member = matches[0]
        if (member.is_dir() or stat.S_ISLNK(member.external_attr >> 16) or member.flag_bits & 1
            or member.file_size != pin['member_bytes']):
            raise ProvisionError('DOWNLOAD_ARCHIVE')
        with archive.open(member) as src:
            data = src.read(pin['member_bytes']+1)
        if len(data) != pin['member_bytes'] or not hmac.compare_digest(hashlib.sha256(data).hexdigest(), pin['member_sha256']):
            raise ProvisionError('DOWNLOAD_SHA_MISMATCH')
        with exe.open('xb') as out:
            out.write(data)
    return exe


def file_hash(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def _regulated_identifier(value):
    return isinstance(value, str) and value in TOOLS


def _plain_component(name):
    return (name not in ('', '.', '..') and not name.endswith(('.', ' '))
            and not any(ord(c) < 32 or c in '<>:"|?*\\/' for c in name)
            and name.split('.')[0].upper() not in WIN_RESERVED)


def _plain_path(path, *, file=False):
    path = Path(path)
    if not path.is_absolute() or (os.name == 'nt' and str(path).startswith('\\\\')):
        raise ProvisionError('PATH_NOT_LOCAL')
    if any(not _plain_component(part) for part in path.parts[1:]):
        raise ProvisionError('PATH_NOT_LOCAL')
    for part in (path, *path.parents):
        try:
            info = part.lstat()
        except FileNotFoundError:
            continue
        if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & 0x400:
            raise ProvisionError('PATH_NOT_LOCAL')
    if file and (not path.is_file() or path.stat().st_nlink != 1):
        raise ProvisionError('PATH_NOT_FILE')
    return path


def _detect_pe(path):
    with path.open('rb') as stream:
        head = stream.read(64)
        if len(head) != 64 or head[:2] != b'MZ':
            raise ProvisionError('WRONG_ARCHITECTURE')
        pos = struct.unpack_from('<I', head, 60)[0]
        if not 64 <= pos <= 16 * IO_CHUNK:
            raise ProvisionError('WRONG_ARCHITECTURE')
        stream.seek(pos)
        fh = stream.read(26)
    if (len(fh) != 26 or fh[:4] != b'PE\0\0'
            or struct.unpack_from('<H', fh, 4)[0] != 0x8664
            or not (struct.unpack_from('<H', fh, 22)[0] & 0x02)
            or struct.unpack_from('<H', fh, 24)[0] != 0x20b):
        raise ProvisionError('WRONG_ARCHITECTURE')


class ToolProvisioner:
    def __init__(self, home, *, discover=None):
        self.home = _plain_path(Path(home))
        self.config = self.home/'config'/'tools.json'
        self.discover = discover or self._discover
        self._guard = threading.RLock()
        self._offers = {}

    @staticmethod
    def _windows_x64():
        # Hỗ trợ Windows AMD64 native; không giả định Win32/ARM64 emulation.
        return (platform.system() == 'Windows' and platform.machine().casefold() in ('amd64', 'x86_64')
                and struct.calcsize('P') == 8)

    @staticmethod
    def _tool(tool):
        if not _regulated_identifier(tool):
            raise ProvisionError('UNKNOWN_TOOL')
        return tool

    @staticmethod
    def _result(tool, state, reason, **extra):
        return {'tool': tool if _regulated_identifier(tool) else None, 'state': state, 'reason': reason, **extra}

    def _load(self):
        cfg = _plain_path(self.config)
        if not cfg.exists():
            return {}
        cfg = _plain_path(cfg, file=True)
        if cfg.stat().st_size > MAX_CONFIG:
            raise ProvisionError('CONFIG_INVALID')
        data = json.loads(cfg.read_text(encoding='utf-8'))
        if not isinstance(data, dict):
            raise ProvisionError('CONFIG_INVALID')
        return data

    def _save(self, tool, receipt):
        data = self._load()
        data[tool] = receipt
        dest = _plain_path(self.config)
        dest.parent.mkdir(parents=True, exist_ok=True)
        _plain_path(dest)
        fd, tmp = tempfile.mkstemp(prefix='.ast-tools-', dir=dest.parent)
        try:
            with os.fdopen(fd, 'w', encoding='utf-8', newline='\n') as out:
                json.dump(data, out, ensure_ascii=False, sort_keys=True, indent=2)
                out.write('\n'); out.flush(); os.fsync(out.fileno())
            os.replace(tmp, dest)
        finally:
            Path(tmp).unlink(missing_ok=True)

    @staticmethod
    def _discover(tool):
        # Không tự thực thi EXE/shell script trong CWD, workspace, Downloads hay PATH lạ.
        if os.name == 'nt':
            return [Path(os.environ[name])/('nodejs' if tool=='node' else 'ripgrep')/(tool+'.exe')
                    for name in ('ProgramFiles', 'ProgramW6432') if os.environ.get(name)]
        return [Path(root)/tool for root in ('/usr/bin', '/usr/local/bin', '/opt/homebrew/bin')]

    def _probe(self, tool, path, *, exact=None, pin_sha=None):
        path = _plain_path(Path(path), file=True)
        want = tool + ('.exe' if self._windows_x64() else '')
        if path.name.casefold() not in {want.casefold()}:
            raise ProvisionError('WRONG_EXECUTABLE')
        if self._windows_x64():
            _detect_pe(path)
        else:
            if not os.access(path, os.X_OK):
                raise ProvisionError('NOT_EXECUTABLE')
            with path.open('rb') as stream:
                magic = stream.read(4)
            if magic not in {bytes.fromhex(h) for h in ('7f454c46','cffaedfe','feedfacf','cafebabe','bebafeca','cafebabf','bfbafeca')}:
                raise ProvisionError('WRONG_EXECUTABLE')
        digest = file_hash(path)
        if pin_sha is not None and (not isinstance(pin_sha, str) or not hmac.compare_digest(digest, pin_sha)):
            raise ProvisionError('EXECUTABLE_SHA_CHANGED')
        # Không truyền NODE_OPTIONS, PYTHONPATH, BLENDER_USER_* hoặc credential env.
        keep = {'SYSTEMROOT','WINDIR','SYSTEMDRIVE','PROGRAMFILES','PROGRAMW6432','TEMP','TMP','LANG','LC_ALL'}
        env = {k:v for k,v in os.environ.items() if k.upper() in keep}
        env['PATH'] = os.defpath
        cmd = [str(path), '--version']
        # stdout trong RAM có giới hạn cứng; không ghi tệp chỉ để đọc trạng thái.
        with subprocess.Popen(cmd, cwd=path.parent, env=env, stdin=subprocess.DEVNULL,
                         stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, shell=False,
                         creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0)) as proc:
            pulled = []
            def read_once():
                try: pulled.append(proc.stdout.read(16385))
                except (OSError, ValueError): pass
            thread = threading.Thread(target=read_once, daemon=True)
            thread.start(); thread.join(10)
            if thread.is_alive() or not pulled or len(pulled[0]) > 16384:
                proc.kill(); proc.wait(timeout=5); thread.join(1)
                raise ProvisionError('HEALTH_CHECK_FAILED')
            try:
                if proc.wait(timeout=5) != 0:
                    raise ProvisionError('HEALTH_CHECK_FAILED')
            except subprocess.TimeoutExpired:
                proc.kill(); proc.wait(timeout=5)
                raise ProvisionError('HEALTH_CHECK_FAILED') from None
        match = re.search(TOOLS[tool][2], pulled[0].decode('utf-8', 'replace'))
        if not match:
            raise ProvisionError('HEALTH_CHECK_FAILED')
        version = match[1]
        if exact and exact != version or tuple(map(int, version.split('.'))) < TOOLS[tool][1]:
            raise ProvisionError('VERSION_INCOMPATIBLE')
        if file_hash(path) != digest:
            raise ProvisionError('EXECUTABLE_SHA_CHANGED')
        return {'path': str(path), 'version': version, 'sha256': digest}

    def _registered(self, tool, receipt):
        if not isinstance(receipt, dict) or not isinstance(receipt.get('sha256'), str) or not HEX64.fullmatch(receipt['sha256']):
            raise ProvisionError('CONFIG_INVALID')
        path = receipt.get('path')
        version = receipt.get('version')
        mode = receipt.get('origin')
        if not (isinstance(path, str) and isinstance(version, str) and mode in ('vendor', 'manual')):
            raise ProvisionError('CONFIG_INVALID')
        if mode == 'vendor':
            pin = PINS.get(tool)
            if not pin or not self._windows_x64() or version != pin['version']:
                raise ProvisionError('VENDOR_RECEIPT_INVALID')
            expected = _plain_path(self.home/'tools'/tool/pin['version']/(tool+'.exe'))
            if (Path(path) != expected or receipt.get('vendor_sha256') != pin['sha256']
                or receipt['sha256'] != pin.get('member_sha256',pin['sha256'])):
                raise ProvisionError('VENDOR_RECEIPT_INVALID')
        found = self._probe(tool, path, exact=version, pin_sha=receipt['sha256'])
        return self._result(tool, 'READY', 'PROBE_OK', **found, origin=mode)

    def status(self, tool):
        try:
            tool = self._tool(tool)
            if platform.system() == 'Windows' and not self._windows_x64():
                return self._result(tool, 'UNSUPPORTED', 'PLATFORM_UNSUPPORTED')
            existing = self._load().get(tool)
            if existing is not None:
                return self._registered(tool, existing)
            rejected = None
            for candidate in self.discover(tool):
                try:
                    if Path(candidate).exists():
                        return self._result(tool, 'READY', 'PROBE_OK', **self._probe(tool, candidate), origin='system')
                except ProvisionError as error:
                    rejected = str(error)
            if rejected:
                return self._result(tool, 'FAILED', rejected)
            return self._result(tool, 'MISSING', 'NOT_FOUND')
        except ProvisionError as error:
            return self._result(tool, 'FAILED', str(error))
        except (OSError, ValueError, TypeError, subprocess.SubprocessError):
            return self._result(tool, 'FAILED', 'PROBE_OR_CONFIG_FAILED')

    def offer(self, tool):
        with self._guard:
            status = self.status(tool)
            if status['state'] in ('READY', 'UNSUPPORTED') or status['reason'] == 'UNKNOWN_TOOL':
                return {**status, 'requires_consent': False}
            if tool not in PINS:
                return {**status, 'reason': 'MANUAL_LINK_ONLY', 'requires_consent': False}
            if not self._windows_x64():
                return self._result(tool, 'UNSUPPORTED', 'AUTOMATIC_WINDOWS_X64_ONLY', requires_consent=False)
            pin = PINS[tool]
            now = time.monotonic()
            self._offers = {k:v for k,v in self._offers.items() if v[1] > now }
            nonce = secrets.token_urlsafe(32)
            self._offers[tool] = (nonce, now+OFFER_SECONDS, pin['version'], pin['sha256'])
            return self._result(tool, 'CONSENT_REQUIRED', 'PINNED_VENDOR', nonce=nonce,
                expires_in=OFFER_SECONDS, requires_consent=True, scope='per-user',
                architecture='windows-x64', **{k: pin[k] for k in ('version','url','checksum_source','signer_fingerprint','sha256','bytes','max_bytes') if k in pin})

    @staticmethod
    def _download(pin, dest):
        # Chỉ cho phép 1 redirect từ ripgrep tới CDN chính thức. Không dùng proxy, token hoặc URL từ người dùng.
        redirect = PinnedAssetRedirect(pin['url']) if 'member' in pin else NoRedirect()
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), redirect,
                                             urllib.request.HTTPSHandler(context=ssl.create_default_context()))
        request = urllib.request.Request(pin['url'], headers={'User-Agent':'AST/OptionalTools','Accept-Encoding':'identity'})
        total, start, hashed = 0, time.monotonic(), hashlib.sha256()
        with opener.open(request, timeout=20) as src, dest.open('xb') as target:
            final = src.geturl()
            if (src.status != 200 or (final != pin['url'] and not ('member' in pin and _github_asset(final)))
                or src.headers.get('Content-Encoding','identity') != 'identity'):
                raise ProvisionError('DOWNLOAD_RESPONSE')
            length = src.headers.get('Content-Length')
            if length is not None and (not length.isdecimal() or int(length) > pin['max_bytes'] or (pin['bytes'] and int(length) != pin['bytes'])):
                raise ProvisionError('DOWNLOAD_SIZE')
            while chunk := src.read(IO_CHUNK):
                total += len(chunk)
                if total > pin['max_bytes'] or time.monotonic()-start > 900:
                    raise ProvisionError('DOWNLOAD_LIMIT')
                hashed.update(chunk); target.write(chunk)
        if not total or pin['bytes'] and total != pin['bytes']:
            raise ProvisionError('DOWNLOAD_SIZE')
        if not hmac.compare_digest(hashed.hexdigest(), pin['sha256']):
            raise ProvisionError('DOWNLOAD_SHA_MISMATCH')

    def _install_enabled(self, tool, pin):
        root = _plain_path(self.home/'tools'/tool)
        root.mkdir(parents=True, exist_ok=True)
        target = _plain_path(root/pin['version'])
        if target.exists():
            raise ProvisionError('INSTALL_TARGET_EXISTS')
        if shutil.disk_usage(root).free < pin['max_bytes'] + 150_000_000:
            raise ProvisionError('DISK_TOO_LOW')
        with tempfile.TemporaryDirectory(prefix='.ast-stage-', dir=root) as stage:
            temp = Path(stage)
            payload = temp/'download'
            assembled = temp/'payload'; assembled.mkdir()
            try:
                self._download(pin, payload)
            except urllib.error.HTTPError as error:
                if error.code in (408, 500, 502, 503, 504):
                    raise ProvisionError('DOWNLOAD_TRANSIENT') from None
                raise ProvisionError('DOWNLOAD_HTTP') from None
            except urllib.error.URLError as error:
                if isinstance(error.reason, ssl.SSLError):
                    raise ProvisionError('DOWNLOAD_TLS') from None
                raise ProvisionError('DOWNLOAD_TRANSIENT') from None
            except ssl.SSLError:
                raise ProvisionError('DOWNLOAD_TLS') from None
            except (TimeoutError, ConnectionError, http.client.IncompleteRead):
                raise ProvisionError('DOWNLOAD_TRANSIENT') from None
            # Kiểm lại dữ liệu trên đĩa, kể cả khi transport thay đổi trong tương lai.
            amount = payload.stat().st_size
            if amount > pin['max_bytes'] or pin['bytes'] and amount != pin['bytes']:
                raise ProvisionError('DOWNLOAD_SIZE')
            if not hmac.compare_digest(file_hash(payload), pin['sha256']):
                raise ProvisionError('DOWNLOAD_SHA_MISMATCH')
            exe = _prepare_payload(tool, pin, payload, assembled)
            verified = self._probe(tool, exe, exact=pin['version'])
            relative = exe.relative_to(assembled)
            _plain_path(target)
            if target.exists():
                raise ProvisionError('INSTALL_TARGET_EXISTS')
            assembled.rename(target)
            try:
                linked = self._probe(tool, target/relative, exact=pin['version'], pin_sha=verified['sha256'])
                self._save(tool, {**linked, 'origin':'vendor', 'vendor_sha256':pin['sha256']})
            except BaseException:
                # Không xóa thư mục đã tồn tại trước (rename không overwrite trên Windows).
                shutil.rmtree(target, ignore_errors=True)
                raise
        return self._result(tool, 'READY', 'PROBE_OK', **linked, origin='vendor')

    @staticmethod
    def _matches_nonce(offer, nonce):
        return (offer is not None and isinstance(nonce, str) and len(nonce) == 43
                and nonce.isascii() and hmac.compare_digest(offer[0], nonce))

    @classmethod
    def _valid_offer(cls, offer, nonce, pin, now):
        return (cls._matches_nonce(offer, nonce) and offer[1] > now
                and offer[2:] == (pin['version'], pin['sha256']))

    def _install_result(self, tool, pin):
        try:
            return self._install_enabled(tool, pin)
        except ProvisionError as error:
            return self._result(tool, 'FAILED', str(error))
        except (OSError, ValueError, TypeError, subprocess.SubprocessError, BadZipFile):
            return self._result(tool, 'FAILED', 'DOWNLOAD_OR_INSTALL_FAILED')

    def install(self, tool, nonce=None, *, consent=False):
        # Declining affects only the exact pending nonce and does not touch disk or the network.
        if consent is not True:
            if _regulated_identifier(tool):
                with self._guard:
                    if self._matches_nonce(self._offers.get(tool), nonce):
                        del self._offers[tool]
            return self._result(tool, 'DECLINED', 'NO_CONSENT')
        try:
            tool = self._tool(tool)
        except ProvisionError as error:
            return self._result(tool, 'FAILED', str(error))
        if not self._windows_x64() or tool not in PINS:
            return self._result(tool, 'UNSUPPORTED', 'AUTOMATIC_WINDOWS_X64_ONLY')
        with self._guard:
            pin = PINS[tool]
            if not self._valid_offer(self._offers.get(tool), nonce, pin, time.monotonic()):
                return self._result(tool, 'FAILED', 'OFFER_INVALID')
            del self._offers[tool]
            return self._install_result(tool, pin)

    def install_batch(self, items, *, consent=False):
        """Consume the whole reviewed selection at confirmation, not after each download."""
        if (not isinstance(items, list) or not 1 <= len(items) <= len(PINS)
                or any(not isinstance(item, dict) or not _regulated_identifier(item.get('tool'))
                       or item['tool'] not in PINS for item in items)
                or len({item['tool'] for item in items}) != len(items)):
            raise ProvisionError('TOOL_SELECTION')
        if consent is not True:
            return [self.install(item['tool'], item.get('nonce'), consent=False) for item in items]
        if not self._windows_x64():
            raise ProvisionError('AUTOMATIC_WINDOWS_X64_ONLY')
        with self._guard:
            now = time.monotonic()
            approved = []
            for item in items:
                tool = item['tool']
                pin = dict(PINS[tool])
                if not self._valid_offer(self._offers.get(tool), item.get('nonce'), pin, now):
                    raise ProvisionError('OFFER_INVALID')
                approved.append((tool, pin))
            # Validate everything before consuming any grant or doing any installation.
            for tool, _ in approved:
                del self._offers[tool]
            results = []
            for tool, pin in approved:
                status = self.status(tool)
                if status['state'] == 'READY':
                    results.append({**status, 'reason':'ALREADY_READY'})
                elif status['state'] == 'MISSING':
                    results.append(self._install_result(tool, pin))
                else:
                    results.append(self._result(tool, 'FAILED', 'SELECTION_CHANGED'))
            # Retry only a still-missing tool with a transient transport failure.
            # A validated sibling is never fetched again; a hash or other validation failure is final.
            for i, (tool, pin) in enumerate(approved):
                if results[i].get('reason') != 'DOWNLOAD_TRANSIENT':
                    continue
                status = self.status(tool)
                if status['state'] == 'MISSING':
                    results[i] = self._install_result(tool, pin)
                elif status['state'] == 'READY':
                    results[i] = {**status, 'reason':'ALREADY_READY'}
                else:
                    results[i] = self._result(tool, 'FAILED', 'SELECTION_CHANGED')
            return results

    def link(self, tool, path, *, confirmed=False):
        if confirmed is not True:
            return self._result(tool, 'DECLINED', 'NO_CONSENT')
        try:
            tool = self._tool(tool)
            if platform.system() == 'Windows' and not self._windows_x64():
                return self._result(tool, 'UNSUPPORTED', 'PLATFORM_UNSUPPORTED')
            with self._guard:
                checked = self._probe(tool, Path(path))
                self._save(tool, {**checked, 'origin':'manual'})
                self._offers.pop(tool, None)
            return self._result(tool, 'READY', 'PROBE_OK', **checked, origin='manual')
        except ProvisionError as error:
            return self._result(tool, 'FAILED', str(error))
        except (OSError, TypeError, ValueError, subprocess.SubprocessError):
            return self._result(tool, 'FAILED', 'PROBE_OR_CONFIG_FAILED')
