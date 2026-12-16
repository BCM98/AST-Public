# AST · Cập nhật trên Windows x64 / Update policy

**Tiếng Việt.** Bản dựng chưa gắn khóa không tải hoặc cài bản cập nhật. Khi dùng bản đã được nhà phát hành xác thực, mở **Cập nhật AST** trong Studio để kiểm tra ngay và duyệt tải đúng phiên bản hoặc bật tự kiểm tra và tải (một lần/ngày khi Studio mở; thử lại sau một giờ nếu lỗi mạng). Mặc định cả tự tải và tự cài đều tắt. Nếu chỉ tải, xem đường dẫn và SHA-256 trong Studio. Không tự mở tệp bị chặn, không bỏ qua cảnh báo Windows.

Chỉ bật **Tự cài sau khi đóng AST** nếu muốn cấp quyền lâu dài cho các bản ổn định đã ký. Tắt tự tải cũng tắt tự cài. Lưu công việc rồi bấm **Đóng AST**: chỉ đóng thẻ trình duyệt không dừng Studio. Ứng dụng không cưỡng bức đóng tác vụ. Mở lại để kiểm tra phiên bản; nếu cập nhật không chạy, xem file `config/release-attempt.json` trong AST_HOME. Không tự thử lại gói đã bị từ chối hoặc đã chạy. Cài đặt, đầu vào và biên bản ở AST_HOME giữ nguyên; tác vụ thuộc phiên bản cũ cần hoàn thành trên bản cũ. Không kích hoạt thay cho người dùng bằng tác nhân AI.

**简体中文。** 未内置验证密钥的版本不会联网更新。两项选择默认关闭。可以只检查并下载稳定版本，也可单独授权在退出 AST 后安装。关闭浏览器标签不等于退出；请先保存工作并选择“退出 AST”。不强制结束任务，不跳过 Windows 安全警告。升级后请核对当前版本。

## Release engineering

The preview contains neither production pin nor a signed installer. Older builds without this connector must be upgraded manually once. These checks are separate from tool provisioning. No updater service, scheduled task, PAT, API key or AI call is needed. An active opt-in checks the public GitHub API while Studio is open. It sends no project, path or identity data. GitHub receives the normal network request metadata.

1. During a reviewed release build, pin a trusted RSA-3072 (e=65537) public modulus as 768 hex characters in `core/updates.py:PUBLISHER_MODULUS`. Pin the Authenticode signing certificate's SHA-256 over the DER leaf in `core/after_exit.py:PUBLISHER_CERT_SHA256` (64 lowercase hex) before enabling auto-install. Never add a private key to AST. Unpinned or unsupported builds do not contact the release service. Do not trust a key delivered by an update feed.
2. Build a first-party per-user AMD64 executable, subject it to independent release testing and sign the final binary with Windows Authenticode. For unattended mode only, ensure the signed Windows resources have ProductName AST, ProductVersion X.Y.Z and FileDescription AST-AUTO-1. The signed unattended contract is NSIS `/S /AST-UPDATE-1`, asInvoker, per user, no elevation, no extra downloads, a new version-specific directory, atomic shortcut switch only after payload verification, preservation of AST_HOME and the previous version for recovery. Do not designate the existing unsigned draft as unattended-compatible.
3. Publish a stable, non-draft current release tagged `vX.Y.Z` in BCM98/AST-Public. Include exactly one asset per required name: `AST-X.Y.Z-Windows-x64-Setup.exe`, `update.json`, and detached raw 384-byte `update.json.sig`. Use GitHub release assets with SHA-256 digests. Sign the exact final UTF-8 manifest bytes with the offline release signer, RSASSA-PKCS1-v1_5 and SHA-256. Verify independently before publishing. An OpenSSL signing workstation can use `openssl dgst -sha256 -sign <offline-key> -out update.json.sig update.json`. Key rotation requires a reviewed, independently trusted bootstrap build.
4. Example schema only (replace the example size, digest and expiry; omit `install` for a download-only release):

```json
{"schema":1,"product":"AST","version":"1.3.0","platform":"windows-x64","filename":"AST-1.3.0-Windows-x64-Setup.exe","size":123456,"sha256":"0000000000000000000000000000000000000000000000000000000000000000","expires":"2027-01-01T00:00:00Z","install":"per-user-nsis-s-v1"}
```

Only a newer stable version may stage. The app checks expiry, a signed manifest, fixed GitHub origin, version, product, architecture, SHA-256, byte count (512 MiB maximum) and image header. It rejects downgrade relative to installed and staged versions, redirect chains, unknown files and changed artifacts. It uses private partial files, preserves Windows Internet-zone metadata, and removes the previous verified package when safe. Unverified, stale, or unrelated files are not silently overwritten.

The exit helper waits for the owning process to finish, refuses active sessions or pending jobs, rechecks authorization, file integrity and Authenticode under a read-only lease, and runs at most one unattended attempt per package. No elevated token or service. An exit code is not proof of successful installation. Reopen the application and verify the version. A crash, force-quit, active worker, failed verification, or insufficient disk space can defer or prevent the update.

Tests: `python -B -m unittest discover -s tests` on Python 3.12; OpenSSL CLI is needed only for the synthetic signing tests. Those tests do not establish that any public binary, signing infrastructure or production upgrade has been validated.
