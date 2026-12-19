"""Independent scene-data geometry checks; these do NOT run Unity or compile C#."""
import hashlib
import json
import math
from pathlib import Path
import unittest
import zipfile


ROOT = Path(__file__).resolve().parents[1]
IMPORTER = ROOT / "unity" / "Editor" / "ASTBridgeImporter.cs"
CONTROLLER = ROOT / "unity" / "Runtime" / "ASTMapWalkTest.cs"


def collider_floors(scene, xyz):
    """Evaluate height at marker using the exported upward-facing triangle coordinates."""
    x, _, z = xyz
    for part in scene["layers"]:
        if part["name"] not in ("walkable-terrain", "walkable-deck"):
            continue
        p, indices = part["positions"], part["indices"]
        for i in range(0, len(indices), 3):
            a, b, c = [p[3*v:3*v+3] for v in indices[i:i+3]]
            bx, by, bz = (b[j] - a[j] for j in range(3))
            cx, cy, cz = (c[j] - a[j] for j in range(3))
            nx, ny, nz = by*cz - bz*cy, bz*cx - bx*cz, bx*cy - by*cx
            if ny <= 1e-6 or ny < .64 * math.sqrt(nx*nx + ny*ny + nz*nz):
                continue
            dx, dz = x-a[0], z-a[2]
            u, v = (dz*cx-dx*cz)/ny, (bz*dx-bx*dz)/ny
            if min(u, v) >= -1e-4 and u+v <= 1.0001:
                yield a[1] + u*by + v*cy


def verify_packet(path):
    with zipfile.ZipFile(path) as z:
        assert z.namelist() == ["manifest.json", "scene.json"]
        assert z.testzip() is None
        manifest, blob = json.loads(z.read("manifest.json")), z.read("scene.json")
    assert manifest["schema"] == "ast.unity.scene/2"
    assert manifest["units"] == "m" and manifest["axes"] == "x-east-y-up-z-south"
    assert manifest["winding"] == "ccw-right-handed"
    assert len(blob) <= 16*1024*1024
    assert hashlib.sha256(blob).hexdigest() == manifest["sceneSha256"]
    scene = json.loads(blob)
    assert scene["schema"] == "ast.unity.meshes/2"
    names = [part["name"] for part in scene["layers"]]
    assert {"terrain", "bridge", "walkable-terrain", "walkable-deck"}.issubset(names)
    assert set(names).issubset({"terrain", "bridge", "props", "water", "walkable-terrain", "walkable-deck", "walls"})
    assert len(names) <= 64
    assert sum(len(v["positions"]) for v in scene["layers"]) <= 3*800000
    assert sum(len(v["indices"]) for v in scene["layers"]) <= 2400000
    for item in scene["layers"]:
        p, i = item["positions"], item["indices"]
        assert len(p) >= 9 and len(p) % 3 == 0 and all(math.isfinite(x) and abs(x) <= 10000 for x in p)
        assert len(i) >= 3 and len(i) % 3 == 0 and all(type(x) is int and 0 <= x < len(p)//3 for x in i)
    for marker in (manifest["spawn"], manifest["goal"]):
        assert any(abs(h-marker[1]) <= .08 for h in collider_floors(scene, marker)), marker
    if manifest["route"]:
        assert len(manifest["route"]) >= 2
        assert manifest["route"][0]["position"] == manifest["spawn"]
        assert manifest["route"][-1]["position"] == manifest["goal"]
    return len(names), len(blob), manifest["spawn"], manifest["goal"]


class ReceiverContract(unittest.TestCase):
    def test_preserving_winding_produces_upward_support_in_exact_coordinates(self):
        v = [-1, .35, -1, -1, .35, 1, 1, .35, -1]
        layer = {"name": "walkable-deck", "positions": v, "indices": [0, 1, 2]}
        doc = {"layers": [layer]}
        self.assertEqual(list(collider_floors(doc, [0, .35, -.5])), [.35])
        self.assertEqual(list(collider_floors(doc, [2, 0, 2])), [])
        layer["indices"] = [0, 2, 1]
        self.assertEqual(list(collider_floors(doc, [0, .35, -.5])), [])

    def test_water_visual_and_create_only_boundaries_are_explicit_in_source(self):
        source = IMPORTER.read_text()
        self.assertIn('layer.name == "water"', source)
        self.assertIn('name == "walkable-terrain" || name == "walkable-deck" || name == "walls"', source)
        self.assertIn("mesh.triangles = layer.indices;", source)
        self.assertIn("FileMode.CreateNew", source)
        self.assertIn("InstalledSceneMatches(p, target, includePlaytest)", source)
        self.assertIn("PrefabUtility.InstantiatePrefab(prefab, scene)", source)
        self.assertIn("RequireNewAsset(file);", source)
        self.assertIn("TypeCache.GetTypesDerivedFrom<MonoBehaviour>()", source)
        self.assertNotIn("AddComponent<ASTMapWalkTest>", source)
        self.assertNotIn("AssetDatabase.DeleteAsset", source)
        runtime = CONTROLLER.read_text()
        self.assertIn("controller.Move(", runtime)
        self.assertIn("controller.stepOffset = .44f", runtime)


if __name__ == "__main__":
    import sys
    if len(sys.argv) == 2 and Path(sys.argv[1]).is_file():
        print("UNITY_RECEIVER_DATA_COMPATIBLE", verify_packet(Path(sys.argv[1])))
    else:
        unittest.main()
