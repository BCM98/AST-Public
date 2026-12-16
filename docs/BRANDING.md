# AST branding

The Launcher HTML contains the canonical app mark. The setup icon derives from that mark plus the reviewed download badge. Runtime CSP, network access and permissions do not change.

Build release resources in a new directory (Inkscape CLI and Pillow required):
```sh
python3 -B tools/build_brand_icons.py --output ../ast-icons
```

The builder checks each asset against the reviewed SHA-256. Do not commit generated binary assets, unreviewed output, or signing keys.
- Windows packaging: use `ast-setup.ico` for MUI_ICON and `ast.ico` for MUI_UNICON and the installed shortcut. Add the per-user DisplayIcon and its uninstall cleanup. The icons grant no trust or signature.
- Mac packaging: copy `AST.icns` into the app's Contents/Resources and set CFBundleIconFile to `AST.icns`. Mount no external files. Recompute the bundle's inventory.

## Rebuild the unsigned preview

Main holds the approved graphics and the build recipes. Build in a fresh
directory outside the source, using the reviewed icon outputs above. Packaging
never publishes or touches an existing local install. Dependencies and artwork
are hash-pinned. The Git tree and runtime allowlist reject unexpected inputs;
review uninstall entries when changing application files.

    rev=$(git rev-parse HEAD)
    tree=$(git rev-parse 'HEAD^{tree}')
    python3 -B packaging/ast/build_windows.py --repo . --revision "$rev" --tree "$tree" --icons ../ast-icons --output ../ast-win
    python3 -B packaging/ast/build_macos.py --repo . --revision "$rev" --tree "$tree" --icons ../ast-icons --assets ../ast-vendor --output ../ast-arm64 --arch arm64
    python3 -B packaging/ast/build_macos.py --repo . --revision "$rev" --tree "$tree" --icons ../ast-icons --assets ../ast-vendor --output ../ast-intel --arch x86_64

Use Linux x86_64 with dpkg-deb for Windows packaging. The macOS packager uses
hash-pinned Zig and vendor dependencies on Linux x86_64 or macOS. A build is
not a native compatibility test. Re-test every new asset; signing, Apple
notarization and signed automatic updating remain separate release gates.

## Launch the packaged Studio

The Windows Start shortcut and the macOS app icon open the default browser
after the local Studio listener is ready. Windows also opens the Studio when
AST-Preview.cmd is launched without arguments. For automation or manual launch,
the explicit UI command (ui or ui --no-open-browser) still prints the address
without starting a browser. Use the loopback address only on the same device.
