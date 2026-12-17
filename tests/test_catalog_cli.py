from hashlib import sha256
import json
import os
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


if __name__ == "__main__":
    unittest.main()
