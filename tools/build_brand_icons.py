#!/usr/bin/env python3
"""Build the approved AST icons from the sole logo in the Launcher HTML.
Only run at packaging time; never runs the app, contacts a service or modifies a system install.
"""

from argparse import ArgumentParser
from hashlib import sha256
import io
from pathlib import Path
import re
import struct
import subprocess
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET

from PIL import Image

AUTHORITATIVE = Path(__file__).resolve().parents[1] / 'ui/index.html'
APP = 'ast'
PINS = {
    "ast.svg": "983cf4f1e459d5f754349da7443efffa70152d97dd2ec0d0e44086bee1a7abb8",
    "ast-setup.svg": "8f62fa196d5ce6623e8d97e59c8f08c0fda8b51101b8a580850e3b7cbb837981",
    "ast.ico": "d62d3cb3ff43145b8a227b3ac8ee8191075c2d2c0d1ed5e71fbd8bf2495c93d7",
    "ast-setup.ico": "87ad7a033ac6e41c7267a7636ecb91af981eb3c5d8c8b7994a27edd89b184746",
    "AST.icns": "e6618e8beef9b5a04316c82b708f426acc9b54a9583207556cbe6b48d5cb8a1e"
}

def canonical():
    block = AUTHORITATIVE.read_text(encoding="utf-8")
    match = re.findall(r'<svg\b[^>]*>.*?</svg>', block, flags=re.S)
    if len(match) != 1:
        raise ValueError("Expected exactly one reviewed icon in the Launcher")
    ET.register_namespace("", "http://www.w3.org/2000/svg")
    node = ET.fromstring(match[0])
    node.set("width", "128")
    node.set("height", "128")
    for key in ("aria-hidden", "focusable"):
        node.attrib.pop(key, None)
    return ET.tostring(node, encoding="unicode").replace(" />", "/>")

def setup_svg(svg):
    badge = '<g transform="translate(83 83)"><rect x="-3" y="-3" width="41" height="41" rx="13" fill="#0B1928"/><rect width="35" height="35" rx="11" fill="#67E9C7"/><path d="M17.5 7.5v13m-5-5.2 5 5.5 5-5.5M9 24v4h17v-4" stroke="#0B1928" fill="none" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></g>'
    return svg.replace('<g transform="">', '<g transform="translate(9 8) scale(.79)">', 1).removesuffix("</svg>") + badge + "</svg>"

def png(svg, n):
    with TemporaryDirectory() as directory:
        dst = Path(directory) / "icon.png"
        subprocess.run(["inkscape", str(svg), "--export-type=png", "--export-width=" + str(n),
                        "--export-height=" + str(n), "--export-filename=" + str(dst)],
                       check=True, stdout=subprocess.DEVNULL)
        return dst.read_bytes()

def ico(svg):
    sizes = (16, 20, 24, 32, 40, 48, 64, 128, 256)
    headers, body = [], bytearray()
    offset = 6 + 16 * len(sizes)
    for n in sizes:
        data = png(svg, n)
        if n != 256:
            image = Image.open(io.BytesIO(data)).convert("RGBA")
            pixel = image.tobytes("raw", "BGRA", 0, -1)
            mask = bytes(((n + 31) // 32) * 4 * n)
            data = struct.pack("<IIIHHIIIIII", 40, n, n*2, 1, 32, 0, len(pixel), 0, 0, 0, 0) + pixel + mask
        headers.append(struct.pack("<BBBBHHII", n % 256, n % 256, 0, 0, 1, 32, len(data), offset))
        body.extend(data)
        offset += len(data)
    return struct.pack("<HHH", 0, 1, len(sizes)) + b"".join(headers) + body

def icns(svg):
    chunks = []
    for code, n in (("icp4",16), ("icp5",32), ("icp6",64), ("ic07",128),
                    ("ic08",256), ("ic09",512), ("ic10",1024)):
        data = png(svg, n)
        chunks.append(struct.pack(">4sI", code.encode("ascii"), len(data)+8) + data)
    body = b"".join(chunks)
    return struct.pack(">4sI", b"icns", len(body)+8) + body

def put(directory, name, data):
    actual = sha256(data).hexdigest()
    if actual != PINS[name]:
        raise ValueError(f"{name} digest mismatch: {actual}; use reviewed Inkscape/Pillow build")
    with (directory / name).open("xb") as f:
        f.write(data)


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    folder = args.output.resolve()
    folder.mkdir(parents=True, exist_ok=False)
    svg = canonical()
    put(folder, APP+".svg", svg.encode("utf-8"))
    put(folder, APP+"-setup.svg", setup_svg(svg).encode("utf-8"))
    put(folder, APP+".ico", ico(folder / (APP+".svg")))
    put(folder, APP+"-setup.ico", ico(folder / (APP+"-setup.svg")))
    put(folder, APP.upper()+".icns", icns(folder / (APP+".svg")))

if __name__ == "__main__":
    main()
