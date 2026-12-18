"""Build a self-contained, loopback-only Three.js map editor bundle."""
import argparse
import hashlib
import json
from pathlib import Path

from .map3d import find_route, load_recipe, map_metadata

ROOT = Path(__file__).resolve().parents[1]
RECIPE = "examples/map3d/demo.json"
ASSETS = (
    "ui/map3d/index.html", "ui/map3d/styles.css", "ui/map3d/viewer.mjs",
    "vendor/three/LICENSE", "vendor/three/build/three.core.js",
    "vendor/three/build/three.module.js",
)
GUIDE = """AST Map 3D · local Three.js editor

Run from this folder:
    python serve-preview.py
Open the printed http://127.0.0.1 address in a browser with WebGL2.
Stop the server with Ctrl+C. No CDN, API keys or internet required.
Use the edit controls and download the updated recipe as JSON.
Open that JSON in the editor to continue; edits are not saved automatically.

Visual preview and four-direction grid route only.
Visual decoration is not a physics collider. Engine runtime is not tested.
"""


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True,
                      separators=(",", ":"), allow_nan=False).encode("utf-8") + b"\n"


def bundle(recipe_path, output):
    recipe = load_recipe(recipe_path)
    route = find_route(recipe)
    metadata = map_metadata(recipe, route)
    data = {name: (ROOT / name).read_bytes() for name in ASSETS}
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
    return {"state": "DONE", "output": str(output),
            "route_check": metadata["route_check"], "runtime_check": "NOT_RUN",
            "open": "python serve-preview.py"}


def main(argv):
    parser = argparse.ArgumentParser(
        prog="AST map3d-preview", description="Build a local Three.js map editor bundle")
    parser.add_argument("recipe", type=Path, nargs="?")
    parser.add_argument("--demo", action="store_true", help="use the bundled mountain temple")
    parser.add_argument("--output", type=Path, required=True, help="a new output folder")
    args = parser.parse_args(argv)
    if (args.recipe is None) == (not args.demo):
        parser.error("provide a recipe path or --demo, not both")
    try:
        result = bundle(ROOT / RECIPE if args.demo else args.recipe, args.output)
    except (OSError, ValueError) as exc:
        print(encode({"state": "BLOCKED", "error": str(exc)[:240]}).decode("utf-8"), end="")
        return 2
    print(encode(result).decode("utf-8"), end="")
    return 0
