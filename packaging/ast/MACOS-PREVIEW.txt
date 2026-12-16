AST Studio 1.2.0-preview.2 · macOS 12+ · BCM98
Bản thử nghiệm / Preview / 预览版

VI — arm64 dành cho Apple Silicon, x86_64 dành cho Intel. Giải nén, kéo AST.app
vào Ứng dụng rồi mở. Chưa ký Developer ID và chưa được Apple công chứng. Nếu
Gatekeeper chặn, không tắt bảo vệ; hãy đợi bản có chữ ký. Không yêu cầu mật khẩu.
Giao diện mở trong trình duyệt mặc định, chỉ trên máy này. Dùng nút Thoát AST
ở cuối trang để dừng máy chủ nội bộ. Chỉ đóng thẻ trình duyệt chưa dừng AST.
Giữ ~/AST-Workspace khi đổi phiên bản. Xóa ứng dụng không xóa thư mục này.
Kiểm ảnh có sẵn; ba luồng GLB cần Node.js 22+; tìm ký hiệu cần Ripgrep 15.2+.
Bản Mac không tự tải công cụ hoặc cập nhật. Không tự cấp quyền tài khoản AI.

EN — Choose arm64 for Apple Silicon or x86_64 for Intel. Extract the ZIP, move AST.app
to Applications and open it. No Developer ID signature or Apple notarization.
If Gatekeeper blocks launch, leave security enabled and wait for a signed build.
The UI opens in your default browser on this computer only. Quit AST from the
footer to stop its local service. Closing a tab alone does not stop the service.
Your data lives separately in ~/AST-Workspace. Replacing AST.app preserves it.
Image inspection is built in. The three GLB workflows require Node.js 22+,
and symbol search needs Ripgrep 15.2+. No automatic updates, tool downloads or
AI account access on macOS. CLI: /Applications/AST.app/Contents/MacOS/AST doctor

简体中文 — Apple 芯片请选择 arm64，英特尔请选择 x86_64。解压后将 AST.app 放入“应用程序”。
此预览版没有开发者 ID 签名，也未经 Apple 公证。如系统阻止启动，请保留安全设置并等待签名版本。
使用默认浏览器打开本地界面。请点击页面底部的退出按钮，仅关闭网页不会停止本地服务。
数据保存在 ~/AST-Workspace。图片检查可直接使用。GLB 检查需要 Node.js 22+；
代码搜索需要 Ripgrep 15.2+。不会自动下载工具、更新或连接 AI 账户。

License scope: the source-only notice in Contents/Resources/app applies to
the unchanged AST source tree, not this app bundle. AST and its launcher:
Apache-2.0 (app/LICENSE, app/NOTICE). Three.js: app/vendor/three/LICENSE.
Bundled runtime: CPython 3.12.16 via Astral Python Build Standalone (reduced;
no pip, headers, test caches or optional Tk backend), Pillow 13.0.0 and psutil 7.2.2.
See Contents/Resources/BUILD.txt for exact URLs and hashes. Python license:
Contents/Resources/python/lib/python3.12/LICENSE.txt; wheel licenses are under
site-packages/pillow-*.dist-info/licenses/ and psutil-*.dist-info/LICENSE. Node.js and Ripgrep are not bundled.
