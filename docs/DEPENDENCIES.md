# Phụ thuộc của AST Public

Bảng này phân biệt bộ cài công khai [1.2.0-preview.2-main.1](https://github.com/BCM98/AST-Public/releases/tag/v1.2.0-preview.2-main.1) từ mã nguồn `2489c613` và các bước chạy bản mã nguồn. Những thay đổi mới trên nhánh khác không tự đi vào bộ cài đã phát hành.

| Thành phần | Windows 10/11 x64 (.exe) | macOS 12+ Apple Silicon / Intel (ZIP) | Linux |
| --- | --- | --- | --- |
| Python 3.12 | Đóng gói CPython **3.12.10** | Đóng gói CPython **3.12.16** | Không có bộ cài native công khai; dùng Python **3.12** riêng với bản mã nguồn |
| Pillow và psutil | Đóng gói **13.0.0** và **7.2.2** | Đóng gói **13.0.0** và **7.2.2** | Cài từ `requirements.txt` vào môi trường Python riêng |
| SQLite có FTS5 | Kiểm FTS5 của Python đi kèm | Kiểm FTS5 của Python đi kèm | Kiểm SQLite của Python đang dùng có FTS5 để dùng `search`, `index` và `plan --query` |
| Three.js **r187** và GLTFLoader | Đi kèm, kiểm theo mã băm | Đi kèm, kiểm theo mã băm | Đi kèm mã nguồn, không cần npm |
| Node.js **≥22.0.0** | Không đi kèm; có thể duyệt tải **26.15.0** trong Studio hoặc liên kết bản cục bộ | Không đi kèm; cài và liên kết bản cục bộ | Không đi kèm; cài và liên kết bản cục bộ |
| Ripgrep **≥15.2.0** | Không đi kèm; có thể duyệt tải **15.2.0** trong Studio hoặc liên kết bản cục bộ | Không đi kèm; cài và liên kết bản cục bộ | Không đi kèm; cài và liên kết bản cục bộ |

Cấu hình đóng gói: [Windows](https://github.com/BCM98/AST-Public/blob/2489c613cb99a301d9af2c935c3bd024bde66cf9/packaging/ast/vendor-inputs.json), [macOS](https://github.com/BCM98/AST-Public/blob/2489c613cb99a301d9af2c935c3bd024bde66cf9/packaging/ast/MACOS-PREVIEW.txt). Windows ARM64 và 32-bit không có bộ cài này và không được bộ quản lý công cụ AST hỗ trợ. Không dùng chế độ tải Windows cho Mac hoặc Linux.

- `WF-IMAGE` dùng Python và Pillow; không cần cài Node.js hay Ripgrep.
- `WF-GLB`, `WF-CHARACTER` và `WF-ANIMATION` dùng Node.js với thư viện Three.js đi kèm.
- `WF-GAMEPLAY` dùng Ripgrep để tra định danh trong tệp C# đã chọn.
- Các mục tham khảo như Blender hoặc Unity không phải công cụ AST tải. Các mục này không ngăn những luồng đã đủ phụ thuộc chạy.

## Map cổ trang Đào Nguyên

Cảnh, shader, Three.js và preset mặc định được đóng cùng AST. Map 3D dùng trình duyệt có WebGL2; không cần cài Node, Ripgrep, Blender hay Unity để mở hai cảnh mẫu. Hai công cụ rời Node và Ripgrep phục vụ các luồng kiểm GLB và tìm định danh C# như bảng trên. Nếu hệ điều hành thiếu trình duyệt hoặc driver đồ họa, AST không chỉnh driver hay tắt bảo vệ hệ thống.

## Chạy từ mã nguồn

Bản mã nguồn trên cả ba hệ điều hành không chứa Python, Pillow hay psutil. Xem `requirements.txt` trong bản nguồn đã xác minh. Dùng Python 3.12 và một môi trường riêng do bạn quản lý; chỉ chạy bước pip nếu bạn đồng ý tải gói từ nguồn tin cậy. Không dùng pip để sửa môi trường bên trong bộ cài AST.

```sh
# macOS / Linux; chạy từ thư mục chứa requirements.txt
python3.12 -m venv ../ast-venv
../ast-venv/bin/python -m pip install -r requirements.txt
../ast-venv/bin/python -I -B -X utf8 launcher.py doctor
```

```powershell
# Windows; chạy từ thư mục chứa requirements.txt
py -3.12 -m venv ..\ast-venv
..\ast-venv\Scripts\python.exe -m pip install -r requirements.txt
..\ast-venv\Scripts\python.exe -I -B -X utf8 launcher.py doctor
```

## Duyệt một nhóm công cụ trên Windows x64

Trong Studio 1.2, mục **Công cụ và phụ thuộc** hiển thị ngay danh sách gói còn thiếu, phiên bản, URL, dung lượng và SHA-256. Nhấn **Đồng ý tải, cài và kiểm tra tất cả gói trên** để cài đúng danh sách đó bằng một lần bấm. Nếu gói hoặc thông tin đã đổi khi bấm, AST không tải; hãy xem lại danh sách mới. Không đổi PATH, không mở trình cài toàn máy, không duyệt thay cho một danh sách tương lai. Gói có sẵn không phải tải lần nữa. Nếu cần, vẫn có thể chọn riêng từng công cụ.

Setup và lúc mở Studio không tự tải Node.js hoặc Ripgrep. Khi cần, dùng mục **Cài đặt** để mở danh sách những công cụ đang thiếu mà AST hỗ trợ tải. Có thể xem cả nhóm cần thiết hoặc chọn riêng. Hộp duyệt ghi rõ từng gói, phiên bản, dung lượng, SHA-256, URL và phạm vi cài cho người dùng hiện tại. **Một lần xác nhận chỉ áp dụng cho đúng danh sách đang hiển thị.** Nếu hủy, đóng hoặc để đề nghị hết hạn trước khi xác nhận, không có lượt tải nào được phép. Gói đã duyệt vẫn được kiểm dung lượng, mã băm và khả năng chạy. Sau lượt đầu, AST tự kiểm lại và có thể thử lại một lần với đúng gói đã duyệt còn thiếu nếu gặp lỗi truyền tải tạm thời; không cần duyệt lại từng mục. Không thử lại khi sai mã băm, sai kích thước, sai kiến trúc hoặc không còn đủ điều kiện. Xem kết quả từng mục sau khi xong. Không đưa URL, gói ngoài danh sách, hay công cụ cài tay vào bước duyệt này.

## Liên kết công cụ đã cài

Nếu AST không tự nhận bản tương thích đang có, tải và kiểm riêng theo tài liệu chính thức của [Node.js](https://nodejs.org/en/download) và [Ripgrep](https://github.com/BurntSushi/ripgrep/releases). Tra đúng kiến trúc và kiểm nhà phát hành. Liên kết bằng đường dẫn tuyệt đối đến tệp nhị phân thật (`node` / `rg`, hoặc `node.exe` / `rg.exe` trên Windows), không chọn alias, symlink hoặc script bọc. Lệnh liên kết không tải phần mềm; cờ xác nhận cho phép AST chạy kiểm tra phiên bản và ghi nhận đúng tệp đã chọn.

Dùng dòng lệnh đúng theo cách bạn cài AST:

```text
# Bản mã nguồn, trong môi trường Python đã chuẩn bị:
python -I -B -X utf8 launcher.py tool-link --tool node --source "<đường dẫn tuyệt đối>" --confirm-link
# Gói Windows đã cài (chạy từ thư mục cài):
AST-Preview.cmd tool-link --tool rg --source "<đường dẫn tuyệt đối>" --confirm-link
# Gói macOS trong /Applications:
/Applications/AST.app/Contents/MacOS/AST tool-link --tool node --source "<đường dẫn tuyệt đối>" --confirm-link
```

Thay `node` bằng `rg` theo công cụ bạn cần. Kết quả `READY` của công cụ không thay cho kết quả của luồng. Sau khi cài hoặc liên kết, chạy tự kiểm riêng luồng cần dùng (`self-test --workflow WF-GLB` hoặc `self-test --workflow WF-GAMEPLAY`). Chỉ báo sẵn sàng khi kiểm được đầu ra. Bản unsigned preview không tự cập nhật AST; nếu hệ điều hành từ chối chạy, giữ nguyên cơ chế bảo vệ.
