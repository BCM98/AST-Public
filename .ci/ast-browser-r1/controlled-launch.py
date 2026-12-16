"""Exercise the exact packaged AST with a controlled browser callback, not a GUI test."""
import importlib.util
import io
from pathlib import Path
import sys
import unittest

root = Path(sys.argv[1]).resolve(strict=True)
if (root / "VERSION").read_text().strip() != "1.2.0-preview.2":
    raise SystemExit("Wrong AST version")
sys.path.insert(0, str(root))
spec = importlib.util.spec_from_file_location("_ast_installed_launch_fixture", root/"tests"/"test_updates.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
checks = unittest.TestSuite(module.StudioTests(name) for name in (
    "test_browser_dispatch_after_bind_using_controlled_client",
    "test_browser_failure_keeps_token_local_and_cancels_cleanly",
    "test_cli_opt_out_keeps_legacy_ui",
))
out = io.StringIO()
result = unittest.TextTestRunner(stream=out, verbosity=1).run(checks)
if not result.wasSuccessful() or result.testsRun != 3:
    raise SystemExit("Packaged controlled-dispatch regressions failed")
print("PACKAGED_CONTROLLED_DISPATCH_PASS")
