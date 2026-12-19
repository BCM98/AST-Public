"""Entry point QA for repeatable offline map preview bundles."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
RECIPE = "examples/map3d/demo.json"
FILES = {
    "LICENSE", "NOTICE",
    "map-report.json", RECIPE, "serve-preview.py", "START-HERE.txt",
    "ui/map3d/index.html", "ui/map3d/styles.css", "ui/map3d/viewer.mjs",
    "vendor/three/build/three.core.js", "vendor/three/build/three.module.js",
    "vendor/three/LICENSE",
}

class Map3DPreviewTests(unittest.TestCase):
    def setUp(self):
        td = tempfile.TemporaryDirectory(prefix="ast-map-preview-")
        self.addCleanup(td.cleanup)
        self.tmp = Path(td.name).resolve()
        self.recipe = {"schema": "ast.map3d/1", "name": "Đền đá thử",
                       "cell_size": 2, "grid": ["S#..", ".#.#", "...G"]}

    def start(self, args, home, code):
        p = subprocess.run(
            [sys.executable, "-I", "-B", "-X", "utf8", str(ROOT / "launcher.py"),
             "map3d-preview", *args],
            cwd=ROOT, env={**os.environ, "AST_HOME": str(self.tmp / home)},
            capture_output=True, text=True, timeout=30)
        self.assertEqual(p.returncode, code, (p.stdout, p.stderr))

    def cli(self, recipe, output, *, home="workspace", code=0):
        src = self.tmp / (output.name + ".json")
        raw = json.dumps(recipe, ensure_ascii=False).encode("utf-8") if isinstance(recipe, dict) else recipe
        src.write_bytes(raw)
        self.start([str(src), "--output", str(output)], home, code)
        self.assertEqual(src.read_bytes(), raw)

    def test_portable_offline_bundle_and_grid_route_are_repeatable(self):
        a, b = self.tmp / "bundle-a", self.tmp / "bundle-b"
        self.cli(self.recipe, a, home="home-a")
        self.cli(self.recipe, b, home="home-b")
        for directory in (a, b):
            self.assertEqual({p.relative_to(directory).as_posix()
                              for p in directory.rglob("*") if p.is_file()}, FILES)
        for name in FILES:
            data = (a / name).read_bytes()
            self.assertTrue(data, name)
            self.assertEqual(data, (b / name).read_bytes(), name)
            if name.startswith("vendor/") or name in {"LICENSE", "NOTICE"}:
                self.assertEqual(data, (ROOT / name).read_bytes(), name)
        recipe = (a / RECIPE).read_bytes()
        self.assertEqual(json.loads(recipe), self.recipe)
        report = json.loads((a / "map-report.json").read_bytes())
        self.assertEqual(report["schema"], "ast.map3d.metadata/1")
        self.assertEqual((report["columns"], report["rows"]), (4, 3))
        self.assertEqual(report["axes"], {"column": "+X", "row": "+Z", "up": "+Y"})
        self.assertEqual((report["spawn"], report["goal"]), ([1, 0, 1], [7, 0, 5]))
        self.assertEqual(report["route"], [[0, 0], [0, 1], [0, 2], [1, 2], [2, 2], [3, 2]])
        self.assertEqual((report["route_check"], report["runtime_check"]),
                         ("PASS_GRID", "NOT_RUN"))
        self.assertEqual(report["sha256"][RECIPE], hashlib.sha256(recipe).hexdigest())
        walls = {tuple(c["cell"]): c for c in report["colliders"] if c["kind"] == "wall"}
        self.assertEqual(set(walls), {(1, 0), (1, 1), (3, 1)})
        for (x, z), c in walls.items():
            self.assertEqual((c["min"], c["max"]), ([2*x, 0, 2*z], [2*x + 2, 2, 2*z + 2]))
        self.assertFalse((self.tmp / "home-a").exists())

    def test_offline_verify_checks_all_files_and_detects_a_missing_or_changed_asset(self):
        out = self.tmp / "review"
        self.cli(self.recipe, out)
        report = json.loads((out / "map-report.json").read_bytes())
        self.assertEqual(set(report["bundle_integrity"]["sha256"]), FILES - {"map-report.json"})
        def verify():
            run = subprocess.run([sys.executable, "-I", "-B", str(out / "serve-preview.py"), "--verify"],
                                 capture_output=True, timeout=10, cwd=self.tmp)
            return run.returncode, json.loads(run.stdout)
        self.assertEqual(verify(), (0, {"state": "PASS", "checked": len(FILES) - 1, "mismatches": []}))
        (out / "ui/map3d/styles.css").write_bytes(b"changed")
        (out / "vendor/three/LICENSE").unlink()
        code, result = verify()
        self.assertEqual((code, result["state"]), (1, "MISMATCH"))
        self.assertEqual(result["mismatches"], ["ui/map3d/styles.css", "vendor/three/LICENSE"])

    def test_blocked_maps_still_open_in_editor(self):
        for index, grid in enumerate((["S#G"], ["S#", "#G"])):
            with self.subTest(grid=grid):
                output = self.tmp / f"blocked-{index}"
                self.cli(dict(self.recipe, grid=grid), output)
                self.assertEqual(json.loads((output / RECIPE).read_bytes())["grid"], grid)
                report = json.loads((output / "map-report.json").read_bytes())
                self.assertIsNone(report["route"])
                self.assertEqual((report["route_check"], report["runtime_check"]),
                                 ("BLOCKED_GRID", "NOT_RUN"))

    def test_invalid_recipes_leave_no_bundle(self):
        invalid = (
            b"{", b'{"grid":[],"grid":[]}', b" "*32769,
            dict(self.recipe, schema="ast.map3d/999"),
            dict(self.recipe, grid=["SG", "S."]),
            dict(self.recipe, grid=["S.G", ".."]),
            dict(self.recipe, grid=["S?G"]),
            dict(self.recipe, grid=["S" + "." * 63 + "G"]),
            dict(self.recipe, cell_size=0),
            dict(self.recipe, cell_size=float("nan")),
        )
        for index, recipe in enumerate(invalid):
            with self.subTest(recipe=recipe):
                output = self.tmp / f"invalid-{index}"
                self.cli(recipe, output, code=2)
                self.assertFalse(output.exists())

    def test_existing_output_is_never_mutated(self):
        output = self.tmp / "existing"
        output.mkdir()
        sentinel = output / "map-report.json"
        sentinel.write_bytes(b"keep old report")
        self.cli(self.recipe, output, code=2)
        self.assertEqual(sentinel.read_bytes(), b"keep old report")
        self.assertEqual(list(output.iterdir()), [sentinel])

    def test_demo_recipe_is_buildable(self):
        output = self.tmp / "demo"
        self.start(["--demo", "--output", str(output)], "demo-home", 0)
        self.assertEqual(json.loads((output / RECIPE).read_bytes())["name"], "Đền Đá Mây")
        report = json.loads((output / "map-report.json").read_bytes())
        self.assertEqual(report["route_check"], "PASS_GRID")
