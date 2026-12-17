"""Exercise the source launcher when Python optional search paths lack core packages."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class BootstrapTests(unittest.TestCase):
    def test_missing_package_has_actionable_error_without_side_effects(self):
        fake_import = """
import importlib.abc
import runpy
import sys

missing, launcher = sys.argv[1:3]

class MissingPackage(importlib.abc.MetaPathFinder):
    def find_spec(self, name, path=None, target=None):
        if name == missing:
            raise ModuleNotFoundError(name, name=name)

sys.meta_path.insert(0, MissingPackage())
sys.argv = [launcher, "doctor"]
runpy.run_path(sys.argv[0], run_name="__main__")
"""
        with tempfile.TemporaryDirectory(prefix="ast-bootstrap-") as directory:
            home = Path(directory).resolve() / "data"
            for module, package in (("PIL", "Pillow"), ("psutil", "psutil")):
                with self.subTest(module=module):
                    result = subprocess.run(
                        [sys.executable, "-I", "-B", "-X", "utf8", "-c",
                         fake_import, module, str(ROOT / "launcher.py")],
                        env={**os.environ, "AST_HOME": str(home)},
                        capture_output=True, encoding="utf-8", timeout=30,
                    )
                    self.assertEqual(result.returncode, 2, result.stderr)
                    self.assertIn(package, result.stderr)
                    self.assertIn("python -m pip install -r requirements.txt", result.stderr)
                    self.assertNotIn("Traceback", result.stderr)
                    self.assertFalse(home.exists())
