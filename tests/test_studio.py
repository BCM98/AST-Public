"""Local Studio upload regressions. No browser, network or tool download needed."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from textwrap import dedent
import unittest

ROOT = Path(__file__).resolve().parents[1]
COMMON = """\
from base64 import b64encode
from hashlib import sha256
from io import BytesIO
from unittest.mock import patch

from PIL import Image
from core.base import Blocked, HOME
from core.catalog import register_asset
from core.cli import init_data
from core.ui import register_browser

init_data()

def upload(filename, data, workflow="WF-IMAGE", **options):
    return register_browser({
        "workflow": workflow,
        "filename": filename,
        "bytes": b64encode(data).decode("ascii"),
        **options,
    })

def jpeg():
    image = Image.new("RGB", (16, 16), "black")
    for y in range(8, 16):
        for x in range(8, 16):
            image.putpixel((x, y), (255, 0, 0))
    stream = BytesIO()
    image.save(stream, "JPEG")
    return stream.getvalue()
"""


class StudioUploadTests(unittest.TestCase):
    def run_studio(self, code):
        with TemporaryDirectory(prefix="ast-studio-") as folder:
            home = Path(folder).resolve() / "workspace"
            child = subprocess.run(
                [sys.executable, "-B", "-c", COMMON + dedent(code)],
                cwd=ROOT, env={**os.environ, "AST_HOME": str(home)},
                text=True, capture_output=True, timeout=30,
            )
        self.assertEqual(child.returncode, 0, (child.stdout, child.stderr))

    def test_jpeg_extensions_share_content_pin_and_cache(self):
        self.run_studio("""
            data = jpeg()
            first = upload("first.jpeg", data)
            second = upload("second.jpg", data)
            assert first["state"] == second["state"] == "REVIEW_REQUIRED", (first, second)
            assert second["cache_hits"] == 1, second
            assets = list((HOME / "inputs").glob("Upload*"))
            assert len(assets) == 1 and assets[0].suffix == ".jpg", assets
        """)

    def test_existing_jpeg_pin_keeps_its_path_and_scope(self):
        self.run_studio("""
            data = jpeg()
            digest = sha256(data).hexdigest()
            label = "Upload" + digest[:20]
            legacy = HOME / "inputs" / (label + ".jpeg")
            legacy.write_bytes(data)
            register_asset(label, legacy, "BrowserImport", digest, "evidence", internal=True)

            receipt = upload("same.jpg", data)
            assert receipt["state"] == "REVIEW_REQUIRED", receipt
            assert list((HOME / "inputs").glob("Upload*")) == [legacy]
            try:
                upload("different-type.png", data)
            except Blocked as exc:
                assert str(exc) == "ASSET_BINDING", exc
            else:
                raise AssertionError("A different file type reused the legacy JPEG binding")
        """)

    def test_single_character_symbol_and_invalid_query(self):
        self.run_studio("""
            with patch("core.ui.execute", return_value={"state": "BLOCKED"}) as execute:
                upload("source.cs", b"int i;", "WF-GAMEPLAY", query="i")
                assert execute.call_count == 1
            for query in ("", "-", "i j", 1):
                with patch("core.ui.execute") as execute:
                    try:
                        upload("source.cs", b"int i;", "WF-GAMEPLAY", query=query)
                    except Blocked as exc:
                        assert str(exc) == "BAD_REQUEST", exc
                    else:
                        raise AssertionError(f"Invalid query accepted: {query!r}")
                    execute.assert_not_called()
        """)


class StudioViewTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Requires an existing Node application")
    def test_workflow_change_does_not_show_prior_receipt(self):
        child = subprocess.run(
            [shutil.which("node"), str(ROOT / "tests" / "test_studio_ui.cjs")],
            cwd=ROOT, text=True, capture_output=True, timeout=15,
        )
        self.assertEqual(child.returncode, 0, (child.stdout, child.stderr))
