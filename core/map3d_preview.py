"""Build a self-contained, loopback-only Three.js map editor bundle."""
import argparse
import hashlib
import json
from pathlib import Path

from .map3d import find_route, load_recipe, map_metadata

ROOT = Path(__file__).resolve().parents[1]
RECIPE = "examples/map3d/demo.json"
ASSETS = (
    "LICENSE", "NOTICE",
    "ui/map3d/index.html", "ui/map3d/styles.css", "ui/map3d/viewer.mjs",
    "vendor/three/LICENSE", "vendor/three/build/three.core.js",
    "vendor/three/build/three.module.js",
)
LOTUS_ASSETS = (
    'ui/map3d/quality-wetland512.mjs',
    'ui/map3d/quality-preset.mjs',
    'ui/map3d/quality-art-controls.mjs',

    'ui/production/hud.css',
    'ui/production/hud-runtime.css',
    'ui/production/index.css',
    'ui/production/sfx.css',
    'ui/production/unity.css',
    'ui/production/vfx.css',
    'ui/map3d/quality-advisor.css',

    'ui/map3d/quality-metrics.mjs',
    'ui/map3d/quality-advisor.mjs',
    'ui/map3d/quality-guidance.mjs',

    'ui/production/unity.html',
    'ui/production/unity.mjs',
    'unity/Editor/ASTBridgeImporter.cs',
    'unity/Runtime/ASTMapWalkTest.cs',
    'ui/map3d/quality-unity-scene.mjs',
    'docs/UNITY_BRIDGE.md',

    'ui/production/index.html',
    'ui/production/vfx.html',
    'ui/production/vfx.mjs',
    'ui/production/sfx.html',
    'ui/production/sfx.mjs',
    'ui/production/hud.html',
    'ui/production/hud.mjs',

    'ui/map3d/quality.html',
    'ui/map3d/quality.css',
    'ui/map3d/quality-viewer.mjs',
    'ui/map3d/quality-water.mjs',
    'ui/map3d/quality-land.mjs',
    'ui/map3d/quality-bridge.mjs',
    'ui/map3d/quality-foliage.mjs',
    'ui/map3d/quality-world512.mjs',
    'ui/map3d/quality-grid512.mjs',
    'ui/map3d/quality-grid512.css',
    'examples/map3d/lotus.json',
    'examples/map3d/lotus-style.json',
    'examples/map3d/lotus512.json',
    'examples/map3d/lotus50.json',
    'examples/map3d/dao-nguyen.art.json',
    'examples/map3d/lotus512-profile.json',
)
LOTUS_RECIPE = "examples/map3d/lotus.json"
LOTUS512_RECIPE = "examples/map3d/lotus512.json"
LOTUS_STYLE = "examples/map3d/lotus-style.json"
LOTUS512_STYLE = "examples/map3d/lotus512-profile.json"
VIEWER_CONFIG = "examples/map3d/viewer-config.json"
WORLD_ORIGIN = (-240, -240)
WORLD_SIZE = (512, 512)

GUIDE = """AST Map 3D · local Three.js editor

Run from this folder:
    python serve-preview.py
Open the printed http://127.0.0.1 address in a browser with WebGL2.
Stop the server with Ctrl+C. No CDN, API keys or internet required.
Check the exported files before opening the scene: python serve-preview.py --verify
Use the edit controls and download the updated recipe as JSON.
Open that JSON in the editor to continue; edits are not saved automatically.

Visual preview and four-direction grid route only.
Visual decoration is not a physics collider. Engine runtime is not tested.
"""


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True,
                      separators=(",", ":"), allow_nan=False).encode("utf-8") + b"\n"


def bundle(recipe_path, output, *, preset=None):
    recipe = load_recipe(recipe_path)
    if preset not in (None, "lotus", "lotus512", "lotus50"):
        raise ValueError("Unknown map preset")
    large = preset == "lotus512"
    dimensions = (len(recipe["grid"][0]), len(recipe["grid"]), recipe["cell_size"])
    if preset == "lotus" and dimensions != (36, 32, 1):
        raise ValueError("Lotus landscape requires 36 by 32 cells of one metre")
    if large and dimensions != (64, 64, 8):
        raise ValueError("Lotus 512 requires a 64 by 64 grid of eight-metre cells")
    compact = preset == "lotus50"
    if compact and dimensions != (50, 50, 1):
        raise ValueError("Lotus 50 requires 50 by 50 cells of one metre")
    route = find_route(recipe)
    metadata = map_metadata(recipe, route)
    if large or compact:
        xmin, zmin = WORLD_ORIGIN if large else (-7,-9)
        width, depth = WORLD_SIZE if large else (50,50)
        metadata.update(
            origin=[xmin, 0, zmin],
            world_size_m=[width, depth],
            world_bounds_m={"min": [xmin, zmin], "max": [xmin + width, zmin + depth]},
            # Intentionally withhold a flat ground collision mesh for this landscape.
            # The editor validates grid routing only, not terrain or bridge physics.
            colliders=[],
            collision_check="NOT_RUN",
        )
        for point in (metadata["spawn"], metadata["goal"]):
            point[0] += xmin
            point[2] += zmin
    data = {name: (ROOT / name).read_bytes() for name in ASSETS}
    if preset:
        data.update({n:(ROOT / n).read_bytes() for n in LOTUS_ASSETS})
    canonical = encode(recipe)
    metadata.update(
        route_check="PASS_GRID" if route is not None else "BLOCKED_GRID",
        runtime_check="NOT_RUN",
        sha256={RECIPE: hashlib.sha256(canonical).hexdigest()},
    )
    data.update({
        RECIPE: canonical,
        "map-report.json": encode(metadata),
        "serve-preview.py": (ROOT / "core/map3d_server.py").read_bytes(),
        "START-HERE.txt": GUIDE.encode("utf-8"),
    })

    if preset:
        active = LOTUS512_RECIPE if large else ("examples/map3d/lotus50.json" if compact else LOTUS_RECIPE)
        style = LOTUS512_STYLE if large or compact else LOTUS_STYLE
        data[active] = canonical
        if large:
            data[style] = (ROOT / style).read_bytes()
        data[VIEWER_CONFIG] = encode({
            "schema": "ast.map3d.viewer/1",
            "world": preset,
            "recipe": Path(active).name,
        })
        metadata["sha256"][active] = hashlib.sha256(canonical).hexdigest()
        metadata["style_schema"] = "ast.scene/1"
        if compact or large:
            style_file = "examples/map3d/dao-nguyen.art.json"
            metadata["art_preset"] = {"file": style_file, "schema": "ast.map3d.art/1",
                                      "scope": "appearance_only", "included": True}
            metadata["sha256"][style_file] = hashlib.sha256(data[style_file]).hexdigest()
        metadata["sha256"][style] = hashlib.sha256(data[style]).hexdigest()
        metadata["sha256"][VIEWER_CONFIG] = hashlib.sha256(data[VIEWER_CONFIG]).hexdigest()
        data["map-report.json"] = encode(metadata)
        if large:
            data["START-HERE.txt"] += "\nTrình xem 512 × 512 m dùng lưới tác nghiệp 64 × 64, 8 m/ô. Gói trình xem không chạy vật lý. Trong Sửa bản đồ, Xuất cảnh 3D cho Unity tạo ZIP riêng có collider cho địa hình khô và cầu, không phải cho nước.\n".encode("utf-8")
        data["START-HERE.txt"] += "\nHồ Sen Đào Nguyên · chọn Cao để xem phản chiếu GLSL, Cân bằng để giảm tải. Phím F ẩn/hiện giao diện. Bấm Sửa bản đồ để chỉnh lưới hoặc tải lại JSON. Không phải game có vật lý. Mở Xưởng sáng tạo để làm VFX, SFX hoặc HUD. Gửi sang Unity chuyển quy hoạch 512 m không collider hoặc blockout có va chạm của map nhỏ, và WAV; không chuyển shader hay art. Cần tự cài trình nhập Editor; Unity native chưa được chạy xác minh.\n".encode("utf-8")

    # Bind the complete offline kit, not just its recipe/profile. The report itself
    # is excluded to avoid a self-reference. This is not a signature or an art test.
    metadata["bundle_integrity"] = {
        "schema": "ast.map3d.bundle-integrity/1",
        "sha256": {name: hashlib.sha256(content).hexdigest()
                   for name, content in data.items() if name != "map-report.json"},
    }
    data["map-report.json"] = encode(metadata)

    # Don't follow a symlink at the output root or replace an existing folder.
    try:
        output.mkdir()
    except FileExistsError as exc:
        raise ValueError("Choose a new output folder; that path already exists") from exc

    written = []
    created_dirs = [output]
    try:
        for name, content in data.items():
            dst = output / name
            missing = []
            parent = dst.parent
            while parent != output and not parent.exists():
                missing.append(parent)
                parent = parent.parent
            for directory in reversed(missing):
                directory.mkdir()
                created_dirs.append(directory)
            with dst.open("xb") as stream:
                written.append(dst)
                stream.write(content)
    except OSError:
        for dst in reversed(written):
            try:
                dst.unlink()
            except OSError:
                pass
        for directory in reversed(created_dirs):
            try:
                directory.rmdir()
            except OSError:
                pass
        raise
    result = {"state": "DONE", "output": str(output),
              "route_check": metadata["route_check"], "runtime_check": "NOT_RUN",
              "open": "python serve-preview.py"}
    if large or compact:
        result.update(world_size_m=metadata["world_size_m"],
                      world_bounds_m=metadata["world_bounds_m"])
    return result


def main(argv):
    parser = argparse.ArgumentParser(
        prog="AST map3d-preview", description="Build a local Three.js map editor bundle")
    parser.add_argument("recipe", type=Path, nargs="?")
    parser.add_argument("--demo", action="store_true", help="use the bundled mountain temple")
    parser.add_argument("--output", type=Path, required=True, help="a new output folder")
    parser.add_argument("--preset", choices=("dao-nguyen", "lotus50", "lotus512", "lotus"), help="build the preinstalled period-fantasy garden (dao-nguyen / lotus50: 50m, lotus512: 512m, lotus: legacy garden)")
    args = parser.parse_args(argv)
    if not args.recipe and not args.demo and not args.preset:
        args.preset = "dao-nguyen"
    if args.preset == "dao-nguyen":
        args.preset = "lotus50"
    if args.demo and (args.recipe is not None or args.preset is not None):
        parser.error("--demo cannot be combined with a custom recipe or preset")
    try:
        default = {"lotus": LOTUS_RECIPE, "lotus512": LOTUS512_RECIPE, "lotus50":"examples/map3d/lotus50.json"}.get(args.preset, RECIPE)
        result = bundle(args.recipe or ROOT / default, args.output, preset=args.preset)
    except (OSError, ValueError) as exc:
        print(encode({"state": "BLOCKED", "error": str(exc)[:240]}).decode("utf-8"), end="")
        return 2
    print(encode(result).decode("utf-8"), end="")
    return 0
