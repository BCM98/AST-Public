from hashlib import sha256
import json
import os
import sqlite3
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]


class CatalogCLITests(unittest.TestCase):
    def setUp(self):
        workspace = tempfile.TemporaryDirectory(prefix="ast-catalog-")
        self.addCleanup(workspace.cleanup)
        self.home = Path(workspace.name).resolve() / "data"
        self.env = {**os.environ, "AST_HOME": str(self.home)}
        self.ast("init")

    def ast(self, *args, status=0):
        result = subprocess.run(
            [sys.executable, "-I", "-B", "-X", "utf8", str(ROOT / "launcher.py"), *args],
            cwd=ROOT, env=self.env, text=True, capture_output=True, timeout=30,
        )
        self.assertEqual(result.returncode, status, (args, result.stdout, result.stderr))
        return json.loads(result.stdout)

    def register(self, name, suffix=".png", data=None, category="evidence", status=0):
        if data is None:
            data = (ROOT / "samples" / "sample.png").read_bytes()
        source = self.home / "inputs" / (name + suffix)
        source.write_bytes(data)
        self.ast(
            "register", "--asset", name, "--source", str(source), "--checkpoint", "Test",
            "--sha256", sha256(data).hexdigest(), "--category", category, status=status,
        )
        return source

    def job_input(self, *names, **fields):
        path = self.home / "inputs" / "job.json"
        path.write_text(json.dumps({"assets": names, **fields}), encoding="utf-8")
        return str(path)

    def test_missing_source_does_not_block_unrelated_registration_execution_or_validation(self):
        old = self.register("Old")
        old.rename(old.with_name("moved.png"))

        self.register("Good")
        good = self.job_input("Good")
        result = self.ast("run", "--workflow", "WF-IMAGE", "--input", good)
        self.assertEqual(result["state"], "REVIEW_REQUIRED")
        self.assertEqual(self.ast("validate", "--job", result["job_id"])["verified"], 1)
        selected = self.ast(
            "run", "--workflow", "WF-IMAGE", "--input", self.job_input("Old"), status=2,
        )
        self.assertEqual(selected["state"], "BLOCKED")
        # Stale pins still reserve their IDs, case-insensitively.
        self.register("old", status=2)

    def test_corrupt_registration_is_local_to_its_id(self):
        self.register("Bad")
        self.register("Good")
        (self.home / "asset_registry" / "extra" / "Bad.json").write_text("{", encoding="utf-8")

        good = self.ast("run", "--workflow", "WF-IMAGE", "--input", self.job_input("Good"))
        self.assertEqual(self.ast("validate", "--job", good["job_id"])["verified"], 1)
        self.ast("run", "--workflow", "WF-IMAGE", "--input", self.job_input("Bad"), status=2)

    def test_plan_run_enqueue_share_job_file_contract(self):
        self.register("Good")
        payload = b'{"assets":["Good"]}'
        actions = ("plan", "run", "enqueue")

        for filename, size in (("job.txt", len(payload)), ("job.json", 64 * 1024)):
            job = self.home / "inputs" / filename
            job.write_bytes(payload.ljust(size, b" "))
            for action in actions:
                with self.subTest(action=action, filename=filename, size=size):
                    err = self.ast(action, "--workflow", "WF-IMAGE", "--input", str(job), status=2)
                    self.assertEqual(err["state"], "BLOCKED")
                    self.assertIn("64 KiB", err["error"])
        self.assertFalse(list((self.home / "workspaces").glob("*/*/state.json")))

        job = self.home / "inputs" / "job.json"
        # Existing input format permits UTF-8 BOM; the size limit counts bytes.
        job.write_bytes((b"\xef\xbb\xbf" + payload).ljust(64 * 1024 - 1, b" "))
        args = ("--workflow", "WF-IMAGE", "--input", str(job))
        self.assertEqual(self.ast("plan", *args)["id"], "WF-IMAGE")
        self.assertEqual(self.ast("run", *args)["state"], "REVIEW_REQUIRED")
        self.assertEqual(self.ast("enqueue", *args)["state"], "QUEUED")

    def test_changing_selected_source_invalidates_run_and_receipt(self):
        source = self.register("Pinned")
        args = ("--workflow", "WF-IMAGE", "--input", self.job_input("Pinned"))
        first = self.ast("run", *args)
        data = source.read_bytes()
        source.write_bytes(data[:-1] + bytes([data[-1] ^ 1]))
        self.ast("validate", "--job", first["job_id"], status=2)
        self.assertEqual(self.ast("run", *args, status=2)["state"], "BLOCKED")

    def test_first_search_and_plan_initialize_index(self):
        self.register("Image")
        rows = self.ast("search", "--query", "WF-IMAGE")
        self.assertIn("WF-IMAGE", {row["id"] for row in rows})
        plan = self.ast("plan", "--query", "WF-IMAGE", "--input", self.job_input("Image"))
        self.assertEqual(plan["id"], "WF-IMAGE")

    def test_one_letter_query_can_be_queued_without_ripgrep(self):
        self.register("Code", ".cs", b"int i = 0;\n", category="code")
        good = self.ast(
            "enqueue", "--workflow", "WF-GAMEPLAY", "--input", self.job_input("Code", query="i"),
        )
        self.assertEqual(good["state"], "QUEUED")
        bad = self.ast(
            "enqueue", "--workflow", "WF-GAMEPLAY", "--input", self.job_input("Code", query="1"),
            status=2,
        )
        self.assertEqual(bad["state"], "BLOCKED")


    def search_test_assets(self):
        return [r["id"] for r in self.ast("search", "--query", "Test") if r["kind"] == "asset"]

    def test_assets_registered_after_search_are_visible_without_manual_index(self):
        self.assertEqual(self.search_test_assets(), [])
        self.register("QuartzA")
        self.register("QuartzB")
        self.assertCountEqual(self.search_test_assets(), ["QuartzA", "QuartzB"])
        self.assertCountEqual(self.search_test_assets(), ["QuartzA", "QuartzB"])
        self.ast("index")
        self.register("QuartzC")
        self.assertCountEqual(self.search_test_assets(), ["QuartzA", "QuartzB", "QuartzC"])

    def test_first_search_repairs_index_from_older_install(self):
        self.register("QuartzLegacy")
        self.ast("index")
        # Old versions had the FTS table but no freshness marker.
        (self.home / "knowledge" / "search-index-current-v1").unlink(missing_ok=True)
        with sqlite3.connect(self.home / "knowledge" / "ast.sqlite") as db:
            db.execute("DELETE FROM search WHERE kind='asset'")
        self.assertEqual(self.search_test_assets(), ["QuartzLegacy"])


if __name__ == "__main__":
    unittest.main()
