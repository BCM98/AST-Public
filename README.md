# AST 1.1 · Source Preview

**Tiếng Việt:** Bộ công cụ độc lập kiểm ảnh và GLB cục bộ, có biên bản SHA-256, cache được kiểm lại, giao diện Việt–Anh–Trung giản thể và POM cho AI Agent.
**English:** A local image and GLB verification toolkit with SHA-256 receipts, verified cache reuse, three UI languages and an operating guide for agents.
**简体中文：** 在本地检查图像和 GLB 模型，支持 SHA-256 凭据、已验证的缓存、三语界面和智能体操作指南。

| Workflow | What it does | Required |
| --- | --- | --- |
| WF-IMAGE | Reads PNG/JPEG, reports RGBA SHA-256, size, alpha bounds and channel ranges. Does not remove backgrounds. | Python 3.12, Pillow and psutil |
| WF-GLB | Checks GLB structure and geometry through Three.js, counts triangles and UV problems. Reports embedded texture/material counts, not appearance. Does not simplify meshes, certify rigs or render scenes. | Python plus native Node.js 22+; pinned Three.js r187 is included |

## Start locally

Create your own Python 3.12 virtual environment and install the pinned packages in requirements.txt. AST_HOME must be absolute and outside the source checkout; it defaults to AST-Workspace in the home directory. In PowerShell set this only for the current session if needed. No tools are downloaded on startup.

    python -I -B -X utf8 launcher.py version
    python -I -B -X utf8 launcher.py init
    python -I -B -X utf8 launcher.py self-test --workflow WF-IMAGE
    python -I -B -X utf8 launcher.py ui

Open the printed loopback URL in a browser on the same machine. Do not share the local URL or expose it over a network. Choose a language, use a built-in sample or choose a file you have permission to use, and download the verified receipt. Close with Ctrl+C. ast.cmd is a convenience wrapper for a configured environment, not an installer.

Use a detected compatible Node.js or link an already installed, trusted native binary explicitly:

    python -I -B -X utf8 launcher.py tool-status --tool node
    python -I -B -X utf8 launcher.py tool-link --tool node --source "<absolute trusted executable>" --confirm-link
    python -I -B -X utf8 launcher.py self-test --workflow WF-GLB

On compatible Windows x64 AST can offer the official pinned portable Node binary, only after a separate confirmation. Decline safely and continue using WF-IMAGE, or link a compatible local copy. No automatic offer on Linux/macOS. Actual Windows installation and RTX are **NOT RUN**. No external AI account, AST dependency on XCE, Unity, Blender, paid services or installed renderer is required.

For job JSON, private workspaces, verification and agent boundaries, see [POM](docs/AI_AGENT_GUIDE.md) and [evidence template](docs/run-evidence.template.json). REVIEW_REQUIRED retains a human review gate. Available dependencies alone do not prove readiness; a validated workflow self-test does. This version does not claim game FPS, art approval or AI quota savings.

[Apache-2.0 source](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
