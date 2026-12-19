"""Read allowlisted files from an explicitly pinned Git commit and tree."""
import re
import subprocess
from pathlib import Path

def collect(repo, rev, tree):
    git=lambda *args: subprocess.check_output(["git","-C",str(repo),*args])
    if not all(re.fullmatch("[a-f0-9]{40}",s) for s in (rev,tree)):
        raise ValueError("Full Git SHAs required")
    if git("rev-parse",rev+"^{commit}").decode().strip()!=rev or git("rev-parse",rev+"^{tree}").decode().strip()!=tree:
        raise ValueError("Git identity mismatch")
    allowed=set(Path(__file__).with_name("runtime-paths.txt").read_text(encoding="ascii").splitlines())
    allowed_changes={"docs/BRANDING.md", "tools/build_brand_icons.py",
                     ".github/workflows/ast-12-candidate.yml",
                     "docs/images/dao-nguyen-50m-bo-sen.webp"}
    files={}
    for entry in git("ls-tree","-rz",rev).split(bytes([0])):
        if not entry:
            continue
        meta, raw=entry.split(bytes([9]),1)
        mode, kind, oid=meta.decode().split()
        name=raw.decode("ascii")
        if name in allowed_changes or name.startswith("packaging/ast/"):
            continue
        if name not in allowed or mode not in ("100644","100755") or kind!="blob":
            raise ValueError("Review runtime path: " + name)
        files[name]=git("cat-file","blob",oid)
    if set(files)!=allowed or files["VERSION"].strip()!=b"1.2.0-preview.3":
        raise ValueError("Review changed runtime paths/version")
    if files["ui/index.html"].count(b'class="brand-title"')!=1:
        raise ValueError("Missing reviewed branding")
    return files
