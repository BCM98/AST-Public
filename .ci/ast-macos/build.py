"""Build an unsigned, self-contained AST macOS preview from exactly one public revision."""
import hashlib
import io
import os
from pathlib import Path, PurePosixPath
import platform
import plistlib
import stat
import struct
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile

RECIPE = Path(__file__).resolve().parent
REV = "116602931e6e0e04e11085ebcb608da0a4b39e9a"
TREE = "8e0f28af41682d37f576591e4269d2464e1cb953"
VERSION = "1.2.0-preview.2"
GITHUB = "https://github.com/astral-sh/python-build-standalone/releases/download/20261211/"
PYPI = "https://files.pythonhosted.org/packages/"
DEPS = {
    "arm64": [
        (GITHUB + "cpython-3.12.16%2B20261211-aarch64-apple-darwin-install_only_stripped.tar.gz",
         "3bd0bed8be496ce15ab7cd4e6d0426a43d72c238c3e101a618f078b8204ce937"),
        (PYPI + "39/4b/f2ed53d83aa44ac19599ac0a54897f867fafb95f406980d1e24083f8cbe3/pillow-13.0.0-cp312-cp312-macosx_11_0_arm64.whl",
         "fc481f742ccda20e9ed760b8f978dff50f2a4e9bc253ac167fb0a05b0783ef52"),
        (PYPI + "80/c4/f5af4c1ca8c1eeb2e92ccca14ce8effdeec651d5ab6053c589b074eda6e1/psutil-7.2.2-cp36-abi3-macosx_11_0_arm64.whl",
         "1a7b04c10f32cc88ab39cbf606e117fd74721c831c98a27dc04578deb0c16979"),
    ],
    "x86_64": [
        (GITHUB + "cpython-3.12.16%2B20261211-x86_64-apple-darwin-install_only_stripped.tar.gz",
         "d09ad35535460dab4e0138ff7773c6d28694efa012898b5ae82d278e9d6f157d"),
        (PYPI + "7a/b8/58d79332229482eb0d27c82973850808c19d37e5bdc14443d3417bd373f5/pillow-13.0.0-cp312-cp312-macosx_10_13_x86_64.whl",
         "67c8d44ad89fa7eb88de5d6ef6199b1e03dd24974f85a67639fc8badb801fe79"),
        (PYPI + "e7/36/5ee6e05c9bd427237b11b3937ad82bb8ad2752d72c6969314590dd0c2f6e/psutil-7.2.2-cp36-abi3-macosx_10_9_x86_64.whl",
         "ed0cace939114f62738d808fdcecd4c869222507e266e574799e9c0faa17d486"),
    ]
}
ZIG = {
    ("Linux", "x86_64"): (
        PYPI + "9d/ef/494f128ea7ec3345850bbd75d2cb7b987006fb5601c37543e8fa83e5e3d4/ziglang-0.14.1-py3-none-manylinux_2_12_x86_64.manylinux2010_x86_64.musllinux_1_1_x86_64.whl",
        "6eb9d4d759b292c83810dbee2e9e8e3fbfbf01d864e6e9811bae711fd74e1c2f"),
    ("Darwin", "arm64"): (
        PYPI + "16/a8/6989b2d0f61f6b33ec7f711b48089fc9d1a53787ce657e81b0b941d22f59/ziglang-0.14.1-py3-none-macosx_12_0_arm64.whl",
        "eae7d46746b8e80a4d1a8369b09f7a6aace973ee39207b1b63cfb6bb086e84dc"),
    ("Darwin", "x86_64"): (
        PYPI + "fa/15/ff2df54335b247df74776a65904a704402904fd503fc185d386e0b03f27c/ziglang-0.14.1-py3-none-macosx_12_0_x86_64.whl",
        "7b880229c41e822c0388318de89dffe034a146ce44a7342b7e74b167329a67b9"),
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify(condition, reason):
    if not condition:
        raise ValueError(reason)


def fetch(pin, assets):
    url, sha = pin
    cached = assets / url.rsplit("/", 1)[-1]
    if cached.exists():
        data = cached.read_bytes()
    else:
        with urllib.request.urlopen(url, timeout=100) as src:
            verify(src.url.startswith("https://"), "Not https")
            data = src.read(120_000_000)
    verify(digest(data) == sha, "Bad upstream digest: " + cached.name)
    return io.BytesIO(data)


def compile_launcher(arch, assets):
    with tempfile.TemporaryDirectory(prefix="ast-build-") as folder:
        temp = Path(folder).resolve()
        with zipfile.ZipFile(fetch(ZIG[(platform.system(), platform.machine())], assets)) as wheel:
            wheel.extractall(temp)
        zig = temp / "ziglang" / "zig"
        zig.chmod(0o755)
        (temp / "AST.c").write_bytes((RECIPE / "AST.c").read_bytes())
        target = ("aarch64" if arch == "arm64" else arch) + "-macos.12.0"
        env = dict(PATH="/usr/bin:/bin", HOME=str(temp), TMPDIR=str(temp),
                   ZIG_GLOBAL_CACHE_DIR=str(temp / "global"), ZIG_LOCAL_CACHE_DIR=str(temp / "local"))
        subprocess.run([str(zig), "cc", "-target", target, "-std=c11", "-D_DARWIN_C_SOURCE",
                        "-Os", "-s", "-fno-ident", "-Wall", "-Werror", "AST.c", "-o", "AST"],
                       cwd=temp, env=env, check=True, timeout=120)
        return (temp / "AST").read_bytes()


def check_native(data, arch, executable=False):
    magic, cpu, _, kind, count = struct.unpack_from("<IIIII", data)
    verify(magic == 0xfeedfacf and cpu == (0x0100000c if arch == "arm64" else 0x01000007),
           "Wrong Mach-O architecture")
    verify(not executable or kind == 2, "Not a Mach-O executable")
    offset, signed = 32, False
    for _ in range(count):
        cmd, length = struct.unpack_from("<II", data, offset)
        if cmd == 29:
            signed = True
        if cmd == 50:
            host, minimum = struct.unpack_from("<II", data, offset + 8)
            verify(host == 1 and minimum <= 0x0c0000, "Unexpected platform")
        offset += length
    verify(arch != "arm64" or signed, "Missing Apple Silicon code directory")


def build(repo, assets, output, arch):
    files = {}
    def add(path, data, executable=False):
        verify(not PurePosixPath(path).is_absolute() and ".." not in PurePosixPath(path).parts
               and path not in files and "\\" not in path, "Invalid archive path")
        files[path] = (data, 0o755 if executable else 0o644)
    def git(*args):
        return subprocess.check_output(["git", "-C", str(repo), *args])
    verify(git("rev-parse", REV + "^{tree}").strip().decode() == TREE, "Wrong Git tree")
    base = "AST.app/Contents/"
    res = base + "Resources/"
    with tarfile.open(fileobj=io.BytesIO(git("archive", "--format=tar", REV)), mode="r:") as archive:
        for f in archive:
            if f.isfile():
                add(res + "app/" + f.name, archive.extractfile(f).read())
    verify(len(files) == 73 and files[res+"app/VERSION"][0].strip().decode() == VERSION, "Wrong AST source")
    add(base+"Info.plist", plistlib.dumps(dict(
        CFBundleDisplayName="AST Studio", CFBundleName="AST", CFBundleExecutable="AST", CFBundleIconFile="AST.icns",
        CFBundleIdentifier="io.github.bcm98.ast.preview", CFBundleInfoDictionaryVersion="6.0",
        CFBundlePackageType="APPL", CFBundleShortVersionString="1.2.0", CFBundleVersion="120.2",
        LSMinimumSystemVersion="12.0", LSUIElement=True,
        NSHumanReadableCopyright="AST Preview | Apache-2.0; third-party software under separate terms.")))
    add(base+"MacOS/AST", compile_launcher(arch, assets), True)
    add(res+"start.py", (RECIPE/"start.py").read_bytes())
    icon = (RECIPE / "AST.icns").read_bytes()
    verify(icon[:4] == b"icns" and len(icon) == int.from_bytes(icon[4:8], "big"), "Invalid icon")
    verify(digest(icon) == "e6618e8beef9b5a04316c82b708f426acc9b54a9583207556cbe6b48d5cb8a1e", "Unexpected icon")
    add(res + "AST.icns", icon)
    mark = (RECIPE / "AST.svg").read_bytes()
    verify(digest(mark) == "983cf4f1e459d5f754349da7443efffa70152d97dd2ec0d0e44086bee1a7abb8", "Unexpected logo")
    svg = mark.decode("utf8")
    svg = svg[svg.index("<svg"):].strip()
    page = files[res+"app/ui/index.html"][0].decode("utf8")
    verify(page.count("<header><div><h1") == 1, "Unknown header")
    page = page.replace("<header><div><h1", '<header><div><span class="ast-logo" aria-hidden="true">' + svg + '</span><h1')
    style = files[res+"app/ui/style.css"][0].decode("utf8") + """
header>div{display:grid;grid-template-columns:4rem 1fr;column-gap:.86rem;flex:1 1 auto}
.ast-logo{display:block;grid-row:1/3;align-self:center;width:4rem;height:4rem}
.ast-logo svg{width:100%;height:100%;display:block}
header h1{line-height:1.1;letter-spacing:-.025em;font-size:2.15rem}
header>div>p{font-size:.94rem;line-height:1.4;margin:.18rem 0 0;color:#b4c9d9}
@media(max-width:670px){header{align-items:flex-start;flex-wrap:wrap}header h1{font-size:1.85rem}}
"""
    add(res+"studio.html", page.encode("utf8"))
    add(res+"studio.css", style.encode("utf8"))
    python, pillow, psutil = DEPS[arch]
    with tarfile.open(fileobj=fetch(python, assets), mode="r:gz") as runtime:
        for f in runtime:
            path = f.name
            if not f.isfile():
                continue
            if path.startswith("python/lib/python3.12/"):
                if "/site-packages/" in path or "/ensurepip/" in path or "/__pycache__/" in path:
                    continue
            elif path not in ("python/bin/python3.12", "python/lib/libpython3.12.dylib") and not path.startswith("python/licenses/"):
                continue
            if path.endswith(("_tkinter.cpython-312-darwin.so", ".pyc", ".a")):
                continue
            add(res+path, runtime.extractfile(f).read(), path.endswith(("/python3.12",".so",".dylib")))
    for dep in (pillow, psutil):
        with zipfile.ZipFile(fetch(dep, assets)) as wheel:
            for member in wheel.infolist():
                if not member.is_dir():
                    add(res+"python/lib/python3.12/site-packages/"+member.filename, wheel.read(member),
                        member.filename.endswith((".so", ".dylib")))
    native = 0
    for name, (data, mode) in files.items():
        if mode == 0o755:
            check_native(data, arch, name.endswith(("/AST","/python3.12")))
            native += 1
    verify(native > 20, "Incomplete runtime")
    add("READ-ME.txt", (RECIPE/"ReadMe.txt").read_bytes())
    add(res+"BUILD.txt", ("AST " + VERSION + " / " + arch + "\nSource: https://github.com/BCM98/AST-Public/commit/" +
          REV + "\nTree: " + TREE + "\n" + "\n".join(h+"  "+url for url,h in DEPS[arch])+"\n").encode())
    manifest = "".join(f"{digest(d)}  {k}\n" for k,(d,m) in sorted(files.items())).encode()
    add("SHA256SUMS.txt",manifest)
    verify(len({k.casefold() for k in files}) == len(files), "Case-insensitive path collision")
    dest = output / ("AST-"+VERSION+"-macOS-"+arch+"-Preview.zip")
    with zipfile.ZipFile(dest, "x") as z:
        for path, (data, mode) in sorted(files.items()):
            meta = zipfile.ZipInfo(path, date_time=(2026,12,16,0,0,0))
            meta.create_system = 3
            meta.external_attr = (stat.S_IFREG | mode) << 16
            z.writestr(meta, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=7)
    print(arch, "files",len(files),"native",native, "sha256-files", digest(manifest),
          "sha256-zip",digest(dest.read_bytes()), "bytes",dest.stat().st_size)
    return dest


if __name__ == "__main__":
    build(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4])
