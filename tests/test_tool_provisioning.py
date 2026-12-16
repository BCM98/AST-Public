"""Tests offline; never call official download, installer, or Windows subprocess."""
import hashlib
import json
from pathlib import Path
import shutil
import struct
import tempfile
import unittest
from unittest.mock import patch

from core.tool_provisioning import ToolProvisioner, ProvisionError, PINS, _detect_pe, NoRedirect


def pe(machine=0x8664, bits=0x20b):
    head=bytearray(96)
    head[:2]=b'MZ'; head[64:68]=b'PE\0\0'
    struct.pack_into('<I',head,60,64)
    struct.pack_into('<H',head,68,machine)
    struct.pack_into('<H',head,86,2)
    struct.pack_into('<H',head,88,bits)
    return bytes(head)


GREEN = pe()
OTHER = pe(0xAA64)


class StageWindowsFixture(ToolProvisioner):
    """Production orchestration; fixture hooks only for Windows detection, transport and native version."""
    def __init__(self, home, payload=GREEN, *, reject_health=False, reject_final=False):
        super().__init__(home, discover=lambda _:[])
        self.downloads=[]; self.probes=[]; self.payload=payload
        self.reject_health=reject_health; self.reject_final=reject_final

    def _windows_x64(self): return True

    def _download(self, pin, dest):
        self.downloads.append(pin['url']); dest.write_bytes(self.payload)

    def _probe(self, tool, path, *, exact=None, pin_sha=None):
        self.probes.append(Path(path)); _detect_pe(Path(path))
        if self.reject_health or self.reject_final and '.ast-stage-' not in str(path):
            raise ProvisionError('HEALTH_CHECK_FAILED')
        version='26.15.0'
        if exact and exact!=version: raise ProvisionError('VERSION_INCOMPATIBLE')
        digest=hashlib.sha256(Path(path).read_bytes()).hexdigest()
        if pin_sha and pin_sha!=digest: raise ProvisionError('EXECUTABLE_SHA_CHANGED')
        return {'path':str(path), 'version':version, 'sha256':digest}


class ProvisionChecks(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix='ast-tool-fixture-')
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name); self.home=self.root/'ast-home'
        self.p=dict(PINS['node'], bytes=len(GREEN), max_bytes=len(GREEN), sha256=hashlib.sha256(GREEN).hexdigest())
        self.fix=patch.dict(PINS, {'node':self.p}); self.fix.start(); self.addCleanup(self.fix.stop)

    def test_missing_offer_and_decline_are_no_disk_no_network_no_probe(self):
        app=StageWindowsFixture(self.home)
        self.assertEqual(app.status('node')['state'],'MISSING')
        offer=app.offer('node'); self.assertTrue(offer['requires_consent'])
        self.assertEqual(offer['scope'],'per-user')
        self.assertEqual(offer['url'],self.p['url'])
        self.assertFalse(self.home.exists())
        self.assertEqual(app.install('node', offer['nonce'])['state'],'DECLINED')
        self.assertEqual(app.install('node', offer['nonce'], consent=True)['reason'],'OFFER_INVALID')
        self.assertFalse(self.home.exists()); self.assertFalse(app.downloads); self.assertFalse(app.probes)

    def test_consent_is_boolean_and_offer_is_platform_tool_and_time_bound(self):
        app=StageWindowsFixture(self.home)
        offer=app.offer('node'); other=StageWindowsFixture(self.home)
        self.assertEqual(other.install('node',offer['nonce'],consent=True)['reason'],'OFFER_INVALID')
        self.assertEqual(app.install('node','中'*43,consent=True)['reason'],'OFFER_INVALID')
        self.assertEqual(app.install('blender',offer['nonce'],consent=True)['reason'],'UNKNOWN_TOOL')
        with patch('core.tool_provisioning.time.monotonic',return_value=10**10):
            self.assertEqual(app.install('node',offer['nonce'],consent=True)['reason'],'OFFER_INVALID')
        self.assertEqual(app.install('node',offer['nonce'],consent=1)['state'],'DECLINED')
        self.assertFalse(self.home.exists()); self.assertFalse(app.downloads)

    def test_non_windows_auto_unsupported(self):
        app=ToolProvisioner(self.home,discover=lambda _:[])
        with patch.object(app, '_windows_x64', return_value=False):
            self.assertEqual(app.offer('node')['state'],'UNSUPPORTED')
            self.assertEqual(app.install('node','n'*43,consent=True)['state'],'UNSUPPORTED')
        self.assertFalse(self.home.exists())

    def test_windows_non_native_amd64_unsupported(self):
        app=ToolProvisioner(self.home,discover=lambda _:[])
        with patch('core.tool_provisioning.platform.system',return_value='Windows'), patch('core.tool_provisioning.platform.machine',return_value='ARM64'):
            self.assertEqual(app.status('node')['state'],'UNSUPPORTED')
            self.assertEqual(app.offer('node')['reason'],'PLATFORM_UNSUPPORTED')
        self.assertFalse(self.home.exists())

    def test_wrong_artifact_hash_never_runs_and_leaves_no_link(self):
        app=StageWindowsFixture(self.home,GREEN[:-1]+b'x')
        result=app.install('node',app.offer('node')['nonce'],consent=True)
        self.assertEqual(result['reason'],'DOWNLOAD_SHA_MISMATCH'); self.assertFalse(app.probes)
        self.assertEqual(app.downloads,[self.p['url']]); self.assertFalse(app.config.exists())
        self.assertEqual(list((self.home/'tools'/'node').iterdir()),[])

    def test_wrong_machine_even_with_correct_artifact_hash(self):
        app=StageWindowsFixture(self.home,OTHER)
        self.p['sha256']=hashlib.sha256(OTHER).hexdigest()
        r=app.install('node',app.offer('node')['nonce'],consent=True)
        self.assertEqual(r['reason'],'WRONG_ARCHITECTURE'); self.assertFalse(app.config.exists())
        self.assertEqual(list((self.home/'tools'/'node').iterdir()),[])

    def test_health_check_fails_before_and_after_promotion(self):
        for fail in ('stage','final'):
            with self.subTest(fail=fail):
                app=StageWindowsFixture(self.root/fail,reject_health=fail=='stage',reject_final=fail=='final')
                self.assertEqual(app.install('node',app.offer('node')['nonce'],consent=True)['reason'],'HEALTH_CHECK_FAILED')
                self.assertFalse(app.config.exists()); self.assertEqual(list((app.home/'tools'/'node').iterdir()),[])

    def test_good_fixture_requires_probe_links_only_this_user_and_cannot_replay(self):
        app=StageWindowsFixture(self.home)
        offer=app.offer('node')
        result=app.install('node',offer['nonce'],consent=True)
        self.assertEqual(result['state'],'READY'); self.assertEqual(result['origin'],'vendor')
        checked=Path(result['path']); self.assertTrue(checked.is_relative_to(self.home/'tools'))
        self.assertEqual(len(app.probes),2)
        self.assertEqual(json.loads(app.config.read_text())['node']['sha256'],self.p['sha256'])
        self.assertEqual(app.install('node',offer['nonce'],consent=True)['reason'],'OFFER_INVALID')
        self.assertFalse(app.offer('node')['requires_consent'])
        restarted=StageWindowsFixture(self.home)
        self.assertEqual(restarted.status('node')['state'],'READY')
        checked.write_bytes(GREEN+b'x')
        self.assertEqual(restarted.status('node')['reason'],'EXECUTABLE_SHA_CHANGED')
        self.assertFalse(restarted.downloads)

    @unittest.skipIf(__import__('os').name=='nt','Unix shell imitation fixture')
    def test_manual_refuses_script_named_node_even_when_confirmed(self):
        app=ToolProvisioner(self.home,discover=lambda _:[])
        path=self.root/'node'
        path.write_text('#!/bin/sh\nprintf "v24.24.0\\n"\n',encoding='utf-8')
        path.chmod(0o700)
        self.assertEqual(app.link('node',path)['state'],'DECLINED')
        self.assertEqual(app.link('node',path,confirmed=True)['reason'],'WRONG_EXECUTABLE')
        self.assertFalse(self.home.exists())
        sym=self.root/'alias'; sym.symlink_to(path)
        self.assertEqual(app.link('node',sym,confirmed=True)['reason'],'PATH_NOT_LOCAL')
    @unittest.skipUnless(shutil.which('node'),'Cloud provisioned Node not present')
    def test_real_cloud_node_preexisting_no_write(self):
        real=Path(shutil.which('node')).resolve(strict=True)
        app=ToolProvisioner(self.home,discover=lambda _: [real])
        status=app.status('node')
        self.assertEqual(status['state'],'READY'); self.assertEqual(status['origin'],'system')
        self.assertRegex(status['sha256'],r'^[0-9a-f]{64}$'); self.assertFalse(self.home.exists())
        self.assertFalse(app.offer('node')['requires_consent'])

    def test_redirect_denied(self):
        with self.assertRaisesRegex(ProvisionError,'DOWNLOAD_REDIRECT'):
            NoRedirect().redirect_request(None,None,301,'redirect',{},'https://example.com')


if __name__ == '__main__':
    unittest.main(verbosity=2)


class RipgrepRedirectTests(unittest.TestCase):
    def test_real_cdn_routes_and_no_second_hop(self):
        from urllib.request import Request
        from core.tool_provisioning import PinnedAssetRedirect
        for suffix in ("", "-2e65be"):
            url = ("https://release-assets.githubusercontent.com/github-production-release-asset"
                   + suffix + "/53631945/23f3f0ef-c6f5-49c2-b661-9ef1bb2bd61d?fixture=yes")
            source = PINS["rg"]["url"]
            handler = PinnedAssetRedirect(source)
            self.assertEqual(handler.redirect_request(Request(source), None, 302, "", {}, url).full_url, url)
            with self.assertRaises(ProvisionError):
                handler.redirect_request(Request(source), None, 302, "", {}, url)

    def test_cdn_lookalikes_denied(self):
        from urllib.request import Request
        from core.tool_provisioning import PinnedAssetRedirect
        src = PINS["rg"]["url"]
        url = ("https://release-assets.githubusercontent.com/github-production-release-asset/"
               "53631945/23f3f0ef-c6f5-49c2-b661-9ef1bb2bd61d")
        for bad in (url.replace("https:", "http:"), url+"#out", url.replace("53631945", "999"),
                    url+"/..", url.replace(".com/", ".com.evil.invalid/"), url.replace(".com/", ".com:88/"),
                    url.replace("https://", "https://user@"), url.replace("asset/", "asset-anything/")):
            with self.assertRaises(ProvisionError):
                PinnedAssetRedirect(src).redirect_request(Request(src), None, 302, "", {}, bad)
        with self.assertRaises(ProvisionError):
            PinnedAssetRedirect(PINS["node"]["url"]).redirect_request(
                Request(PINS["node"]["url"]), None, 302, "", {}, url)
