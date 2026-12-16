"""Use a common activity guard for all releases retained by the stable installer."""
from pathlib import Path
import os


def stable_activity_path(root: Path) -> Path:
    if os.name != "nt":
        return root / "VERSION"
    # An installed release always has .../AST-Release/versions/X.Y.Z/app/VERSION.
    # Resolve and validate the OS profile root independently of environment.
    # The import is fixed and comes from this approved release itself.
    if (root.name == "app" and root.parent.parent.name == "versions"
            and root.parent.parent.parent.name == "AST-Release"):
        from release_layout import APPDIR, known_folder, plain, version
        version(root.parent.name)
        expected = known_folder(0x001c) / APPDIR
        plain(expected, file=False)
        if root.parent.parent.parent != expected:
            raise OSError("unexpected AST release root")
        return plain(expected / "activity.lock", file=True)
    return root / "VERSION"
