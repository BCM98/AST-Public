"""Real launcher contracts for the separate 512 m map preset."""
from collections import deque
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "examples/map3d/lotus512.json"
CONFIG = "examples/map3d/viewer-config.json"
RECIPE = "examples/map3d/lotus512.json"


def run(*args):
    return subprocess.run([sys.executable, "-I", "-B", "-X", "utf8", "launcher.py",
                           "map3d-preview", *map(str, args)], cwd=ROOT, text=True,
                          encoding="utf-8", capture_output=True, timeout=60)


class World512(unittest.TestCase):
    def test_cli_uses_real_512_resources_and_verified_hashes(self):
        with tempfile.TemporaryDirectory() as d:
            stage = Path(d) / "scene"
            r = run("--preset", "lotus512", "--output", stage)
            self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
            self.assertEqual(json.loads(r.stdout)["world_size_m"], [512, 512])
            report = json.loads((stage / "map-report.json").read_text("utf-8"))
            self.assertEqual(report["world_bounds_m"], {"min": [-240, -240], "max": [272, 272]})
            self.assertEqual([report["columns"], report["rows"], report["cell_size"]], [64, 64, 8])
            self.assertEqual(report["spawn"], [-12, 0, 220])
            self.assertEqual(report["goal"], [140, 0, -172])
            self.assertEqual(report["colliders"], [])
            self.assertEqual(report["runtime_check"], "NOT_RUN")
            self.assertEqual(report["route_check"], "PASS_GRID")
            self.assertEqual(report["collision_check"], "NOT_RUN")
            self.assertEqual(len(report["route"]) - 1, 68)
            self.assertEqual([i for i in report["route"] if i[1] in (31, 32, 33)],
                             [[32, 33], [32, 32], [32, 31]])
            self.assertEqual(json.loads((stage / CONFIG).read_text("utf-8")),
                             {"schema": "ast.map3d.viewer/1", "world": "lotus512", "recipe": "lotus512.json"})
            self.assertEqual((stage / RECIPE).read_bytes(), (stage / "examples/map3d/demo.json").read_bytes())
            for filename, digest in report["sha256"].items():
                self.assertEqual(hashlib.sha256((stage / filename).read_bytes()).hexdigest(), digest)
            for k in ("quality-world512.mjs", "quality-grid512.mjs", "quality-grid512.css"):
                self.assertTrue((stage / "ui/map3d" / k).is_file())

    def test_blocked_bridge_reports_blocked_but_remains_editable(self):
        o = json.loads(SOURCE.read_text("utf-8"))
        self.assertEqual(o["grid"][32][32], ".")
        o["grid"][32] = o["grid"][32][:32] + "#" + o["grid"][32][33:]
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            recipe = d / "blocked.json"
            recipe.write_text(json.dumps(o, ensure_ascii=False), encoding="utf-8")
            stage = d / "scene"
            r = run(recipe, "--preset", "lotus512", "--output", stage)
            self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
            self.assertEqual(json.loads(r.stdout)["route_check"], "BLOCKED_GRID")
            self.assertEqual(json.loads((stage / RECIPE).read_text("utf-8"))["grid"], o["grid"])

    def test_each_named_sector_has_traversable_grid_cells(self):
        rows = json.loads(SOURCE.read_text("utf-8"))["grid"]
        start = (28, 57)
        visited, queue = {start}, deque([start])
        while queue:
            x, z = queue.popleft()
            for a, b in [(x-1,z),(x+1,z),(x,z-1),(x,z+1)]:
                if 0<=a<64 and 0<=b<64 and (a,b) not in visited and rows[b][a] != "#":
                    queue.append((a,b))
                    visited.add((a,b))
        for x,z in [(-141,-133),(126,-111),(-138,147),(148,144)]:
            self.assertIn(((x+240)//8, (z+240)//8), visited, (x,z))

    def test_legacy_bundles_do_not_switch_to_512(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            lotus = d / "lotus"
            r = run("--preset", "lotus", "--output", lotus)
            self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
            self.assertEqual(json.loads((lotus / CONFIG).read_text("utf-8"))["world"], "lotus")
            self.assertIsNotNone(json.loads((lotus / "map-report.json").read_text("utf-8"))["colliders"][0])
            self.assertTrue((lotus / RECIPE).is_file())
            plain = d / "plain"
            r = run("--demo", "--output", plain)
            self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
            self.assertFalse((plain / CONFIG).exists())
            self.assertNotIn("world_size_m", json.loads(r.stdout))

    def test_mismatched_recipe_refused(self):
        with tempfile.TemporaryDirectory() as d:
            stage = Path(d) / "bad"
            r = run(ROOT/"examples/map3d/lotus.json", "--preset", "lotus512", "--output", stage)
            self.assertEqual(r.returncode, 2, r.stderr + r.stdout)
            self.assertFalse(stage.exists())
