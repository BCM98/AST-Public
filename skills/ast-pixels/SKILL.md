---
name: ast-pixels
description: WF-IMAGE operating notes for the AST source preview.
---

# WF-IMAGE

Pin an approved PNG/JPEG. Check dimensions, RGBA SHA and alpha; do not infer UI or art approval.

Run `python -I -B -X utf8 launcher.py self-test --workflow WF-IMAGE` after required tools are verified. For an approved copy, register its exact SHA and run the explicit workflow. Validate its receipt before handing off. Do not report external AI linkage.
