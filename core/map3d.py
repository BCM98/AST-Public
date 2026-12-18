"""Portable, engine-neutral AST map recipes, routes and collision metadata."""

import json
import math
from collections import deque
from pathlib import Path

SCHEMA = "ast.map3d/1"
METADATA_SCHEMA = "ast.map3d.metadata/1"
MAX_RECIPE_BYTES = 32 * 1024
MAX_SIDE = 64
MIN_CELL_SIZE = 0.01
MAX_CELL_SIZE = 100
_FIELDS = {"schema", "name", "cell_size", "grid"}
_TILES = frozenset("#.SG")
# Fixed tie-break: north, east, south, west in row/column coordinates.
_STEPS = ((0, -1), (1, 0), (0, 1), (-1, 0))


def _strict_object(items):
    result = {}
    for key, value in items:
        if key in result:
            raise ValueError("Map JSON có khóa lặp: " + key)
        result[key] = value
    return result


def _reject_constant(value):
    raise ValueError("Map JSON không hỗ trợ số " + value)


def load_recipe(path):
    """Read and validate a regular UTF-8 JSON recipe; return normalized data."""
    path = Path(path)
    if not path.is_file():
        raise ValueError("Cần tệp công thức map JSON")
    with path.open("rb") as file:
        raw = file.read(MAX_RECIPE_BYTES + 1)
    if len(raw) > MAX_RECIPE_BYTES:
        raise ValueError("Công thức map vượt 32 KiB")
    try:
        recipe = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=_strict_object,
                            parse_constant=_reject_constant)
    except (UnicodeError, json.JSONDecodeError, RecursionError) as exc:
        raise ValueError("Công thức map phải là JSON UTF-8 hợp lệ") from exc
    if type(recipe) is not dict or set(recipe) != _FIELDS:
        raise ValueError("Công thức map cần đúng các khóa schema, name, cell_size và grid")
    if recipe["schema"] != SCHEMA:
        raise ValueError("Schema công thức map phải là " + SCHEMA)
    name = recipe["name"]
    if (type(name) is not str or not 1 <= len(name) <= 80 or name != name.strip()
            or any(ord(c) < 32 or 127 <= ord(c) <= 159 or 0xD800 <= ord(c) <= 0xDFFF
                   for c in name)):
        raise ValueError("Tên map cần 1–80 ký tự in được, không thừa khoảng trắng đầu và cuối")
    cell_size = recipe["cell_size"]
    # Range-check large integers before converting them to float.
    if type(cell_size) not in (int, float) or not MIN_CELL_SIZE <= cell_size <= MAX_CELL_SIZE:
        raise ValueError("cell_size phải là số hữu hạn từ 0.01 đến 100 mét")
    if not math.isfinite(cell_size):
        raise ValueError("cell_size phải là số hữu hạn từ 0.01 đến 100 mét")
    grid = recipe["grid"]
    if type(grid) is not list or not 1 <= len(grid) <= MAX_SIDE:
        raise ValueError("Map cần từ 1 đến 64 hàng")
    if any(type(row) is not str or not 1 <= len(row) <= MAX_SIDE for row in grid):
        raise ValueError("Mỗi hàng map cần từ 1 đến 64 ô ký tự")
    if any(len(row) != len(grid[0]) for row in grid):
        raise ValueError("Map phải là lưới chữ nhật")
    if any(not _TILES.issuperset(row) for row in grid):
        raise ValueError("Ô map chỉ nhận #, ., S hoặc G")
    if sum(row.count("S") for row in grid) != 1 or sum(row.count("G") for row in grid) != 1:
        raise ValueError("Map cần đúng một điểm S và một điểm G")
    return dict(schema=SCHEMA, name=name, cell_size=float(cell_size), grid=grid)


def _marker(grid, symbol):
    return next((row.index(symbol), z) for z, row in enumerate(grid) if symbol in row)


def find_route(recipe):
    """Shortest non-diagonal passable route, including both ends, or None."""
    grid = recipe["grid"]
    start, goal = _marker(grid, "S"), _marker(grid, "G")
    cols, rows = len(grid[0]), len(grid)
    queue = deque([start])
    previous = {start: None}
    while queue:
        current = queue.popleft()
        if current == goal:
            route = []
            while current is not None:
                route.append(list(current))
                current = previous[current]
            return route[::-1]
        x, z = current
        for dx, dz in _STEPS:
            nx, nz = x + dx, z + dz
            step = (nx, nz)
            if (0 <= nx < cols and 0 <= nz < rows and grid[nz][nx] != "#"
                    and step not in previous):
                previous[step] = current
                queue.append(step)
    return None


def map_metadata(recipe, route):
    """Describe local metres, route, and axis-aligned blockout colliders."""
    grid, size = recipe["grid"], recipe["cell_size"]
    cols, rows = len(grid[0]), len(grid)
    colliders = [{"kind": "ground", "min": [0, -0.1 * size, 0],
                  "max": [cols * size, 0, rows * size]}]
    for z, row in enumerate(grid):
        for x, tile in enumerate(row):
            if tile == "#":
                colliders.append({"kind": "wall", "cell": [x, z],
                                  "min": [x * size, 0, z * size],
                                  "max": [(x + 1) * size, size, (z + 1) * size]})

    def center(symbol):
        x, z = _marker(grid, symbol)
        return [(x + 0.5) * size, 0, (z + 0.5) * size]

    return {"schema": METADATA_SCHEMA, "name": recipe["name"], "cell_size": size,
            "grid": list(grid), "columns": cols, "rows": rows, "units": "m",
            "origin": [0, 0, 0], "axes": {"column": "+X", "row": "+Z", "up": "+Y"},
            "colliders": colliders, "spawn": center("S"), "goal": center("G"), "route": route}
