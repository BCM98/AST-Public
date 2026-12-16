import importlib.util
from hashlib import sha256
import json
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

RECIPE = Path(__file__).resolve().parents[1]/"recipe"
sys.path.insert(0,str(RECIPE))
from install_release import deploy
from release_layout import LayoutError, atomic_file, read_pointer, sha, verify_payload, member


class Cases(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name).resolve()
        self.root = self.home/"app-root"
        self.link = self.home/"AST Studio.lnk"
        self.user_data = self.home/"AST_WORK"/"profile"/"prefs.json"
        self.user_data.parent.mkdir(parents=True)
        self.user_data.write_bytes(b'{"keep":true}')
        self.n = self.payload("1.3.0")
        self.next = self.payload("1.3.1")

    def payload(self,v):
        root = self.home/("payload-"+v)
        nodes = {"app/VERSION":v.encode(), "app/launcher.py":v.encode(), "runtime/python.exe":b"PE",
                 "release_dispatch.py":b"Python anchor", "release_layout.py":b"Python layout"}
        for name,body in nodes.items():
            p = root/name
            p.parent.mkdir(parents=True,exist_ok=True)
            p.write_bytes(body)
        return root,{name:{"size":len(body),"sha256":sha256(body).hexdigest()} for name,body in nodes.items()}

    def activate(self, payload, upgrade=False):
        path, inv = payload
        return deploy(path,self.root,self.link,b"trusted bootstrap shortcut",
                      path.name.removeprefix("payload-"),inv,upgrade)

    def test_install_update_retain_config_and_previous_bytes(self):
        self.activate(self.n)
        old = self.root/"versions"/"1.3.0"
        s = sha(self.link)
        marker=self.root/"activity.lock"
        self.assertTrue(marker.is_file())
        d = self.activate(self.next,True)
        self.assertEqual(d["anchor"], "1.3.0")
        self.assertEqual(d["active"], "1.3.1")
        self.assertEqual(d["previous"], "1.3.0")
        self.assertEqual(sha(self.link),s)
        self.assertEqual(self.user_data.read_bytes(),b'{"keep":true}')
        self.assertEqual(read_pointer(self.root),d)
        verify_payload(old,self.n[1])
        verify_payload(self.root/"versions"/"1.3.1",self.next[1])

    def test_no_quiet_bootstrap_or_downgrade(self):
        with self.assertRaises(LayoutError):
            self.activate(self.n,True)
        self.assertFalse(self.root.exists())
        self.activate(self.next)
        with self.assertRaises(LayoutError):
            self.activate(self.n,True)
        self.assertEqual(read_pointer(self.root)["active"],"1.3.1")

    def test_atomic_pointer_fault_and_exact_orphan_retry(self):
        self.activate(self.n)
        before=(self.root/"active.json").read_bytes()
        def fail(*args,**kwargs):
            raise OSError("simulated atomic promotion failure")
        with patch("install_release.atomic_file", side_effect=fail):
            with self.assertRaises(OSError):
                self.activate(self.next,True)
        self.assertEqual((self.root/"active.json").read_bytes(),before)
        self.assertEqual(self.activate(self.next,True)["active"],"1.3.1")

    def test_unrelated_file_collision_never_overwritten(self):
        self.link.write_bytes(b"not AST")
        with self.assertRaises(LayoutError):
            self.activate(self.n)
        self.assertEqual(self.link.read_bytes(),b"not AST")
        self.assertIsNone(read_pointer(self.root))
        self.link.unlink()
        self.activate(self.n)
        self.link.write_bytes(b"changed after initial setup")
        with self.assertRaises(LayoutError):
            self.activate(self.next,True)
        self.assertEqual(read_pointer(self.root)["active"],"1.3.0")

    def test_changed_payload_and_extra_dll_do_not_activate(self):
        self.activate(self.n)
        for name in ("app/VERSION","runtime/new.dll"):
            p=self.next[0]/name
            before=p.read_bytes() if p.exists() else None
            p.write_bytes(b"changed")
            with self.assertRaises(LayoutError):
                self.activate(self.next,True)
            if before is None:p.unlink()
            else:p.write_bytes(before)
        self.assertEqual(read_pointer(self.root)["active"],"1.3.0")

    def test_wrong_nested_directory_and_unsafe_names(self):
        root,inv=self.next
        (root/"runtime"/"unknown").mkdir()
        with self.assertRaises(LayoutError):
            verify_payload(root,inv)
        for p in ("../bad","runtime\\dll","//SERVER/program","/absolute","inst/CON.txt","app/e.exe:bad",
                  "app//a","../a.dll","name. ","."):
            with self.assertRaises(LayoutError):
                member(p)

    def test_untrusted_partial_stage_is_not_reused(self):
        self.activate(self.n)
        new=self.root/"versions"/"1.3.1"
        new.mkdir()
        (new/"surprise.dll").write_bytes(b"keep untouched")
        with self.assertRaises(LayoutError):
            self.activate(self.next,True)
        self.assertEqual((new/"surprise.dll").read_bytes(),b"keep untouched")
        self.assertEqual(read_pointer(self.root)["active"],"1.3.0")
