# Validation scope

This source preview exports local inspection receipts, not edited model geometry. WF-IMAGE was tested with a known synthetic image and cold/cache reads. WF-GLB was tested with the bundled synthetic ceramic GLB via real Node.js 24.24.0 and Three.js r187 on Linux: 16,796 triangles, two materials, one embedded texture entry, and 0 degenerate UV triangles in the decoded test geometry. Test files are never meant to certify a specific art style, animation rig or Unity runtime.

Chromium Cloud verified the UI in Vietnamese, English and Simplified Chinese, restored the selected language after restart, and exercised both the built-in samples and the explicit file selection routes. Receipts are verified only for the exact files/jobs observed.

Windows x64 Node provisioning was tested in offline consent/download/PE/hash/probe fixtures. No real vendor executable was installed. Windows app runtime, RTX, game integration, outer agent authentication and production art approval were not tested. The prototype for changing mesh geometry and legacy FBX optimization are not shipped in this release. Performance in other environments and AI savings were not measured.

## AST 1.2 Source Preview candidate

This source candidate adds validated sample contracts for five executable workflow IDs:
WF-IMAGE, WF-GLB, WF-CHARACTER, WF-ANIMATION and WF-GAMEPLAY. Each sample is hash-bound
to its own workflow, current dependency fingerprint, validated receipt and expected
technical result (not just subprocess exit status). Re-run self-tests after upgrades.

Cloud Linux checks cover CLI samples, verified replay, raw skin regression, UI/tool
approval/refusal fixtures and process restart. No AI provider was invoked and no
provider quota reduction was measured. Windows native installation, native
Windows tool download/activation, Authenticode and RTX: NOT RUN for 1.2.

## Packaged preview versus current source

The public `v1.2.0-preview.2-main.1` installers were built from `2489c613`.
The native results linked in that release apply to its exact installer files,
not the current source or the later browser-launch changes. Do not claim native
verification for newly built Windows or macOS installers until those exact
artifacts have been tested on the target platforms.

### Windows packaging preflight (source checkout)

Run `python -B packaging/ast/check_uninstall.py` before acquiring the Windows
vendor inputs. It verifies the exact static file and non-recursive directory
cleanup list, including child-before-parent ordering. The Windows builder runs
the same check again against the actual staged media. Neither check replaces
a standard-user install, launch, and uninstall test of the final EXE.
