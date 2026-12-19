# AST · AI Shared Toolkit

**Bộ điều phối dùng chung cho tác nhân AI, giúp tối ưu cách dùng hạn mức bằng cách chia rõ luồng và không làm lại việc đã được kiểm.**

AST chia công việc theo vai trò, đầu vào, công cụ và tiêu chí kiểm. Công cụ cục bộ đảm nhiệm việc lặp lại như băm tệp, đếm tam giác, kiểm alpha và xác minh đầu ra. AST lưu điểm tiếp tục, biên bản từng tác vụ và tái dùng kết quả còn nguyên khi chạy cùng đầu vào. Chỉ đưa lên mô hình những điểm cần sáng tạo, lựa chọn hoặc phân tích lỗi mới. Cách này nhắm giảm lượt gọi AI thừa; không tăng, lách hay cam kết tiết kiệm một mức hạn mức cụ thể.

**English:** A shared workflow coordinator for AI agents. Give each role a clear task, run repeatable checks locally, and reserve model calls for decisions that need them. Reuse verified results without claiming increased AI quotas. [English introduction](docs/INTRODUCTION.en.md)

**简体中文：** 面向 AI 智能体的共享流程协调工具。明确分工，在本地完成可重复检查，复用已验证的结果，把模型调用留给需要判断的任务。不增加或绕过 AI 使用额度。[简体中文介绍](docs/INTRODUCTION.zh-Hans.md)

[Giới thiệu đầy đủ](docs/INTRODUCTION.vi.md) · [POM cho tác nhân AI](docs/AI_AGENT_GUIDE.md) · [Luồng và skill sản xuất](docs/WORKFLOW_SKILLS.md)

## AST 1.2 · Preview 3: map cổ trang bán hiện thực

Mở **Studio → Map 3D** và chọn cảnh Đào Nguyên. Preset mỹ thuật (ánh sáng, sương, nước, mật độ cây và seed) đi kèm ứng dụng; có thể lưu ra JSON để dùng lại cho map khác mà không ghi đè bố cục. Có cảnh hồ sen **50 × 50 m** và bản đồ **512 × 512 m**. Đồ họa là cảnh Three.js/WebGL2 dựng thật, không phải ảnh AI hoặc cam kết ảnh thật.

Trong Studio trên Windows x64, nút cài các thành phần còn thiếu áp dụng cho danh sách đã hiện trên màn hình. Python, Pillow, psutil và Three.js đã nằm trong bộ cài; chỉ Node.js và Ripgrep cần tải nếu còn thiếu. Không tự cài công cụ ngoài danh sách, không yêu cầu quyền quản trị, không tự đăng nhập hay gắn sao GitHub. Người muốn ủng hộ có thể mở trang dự án và chọn **Star** trên GitHub, hoặc ẩn lời mời.

## Tải AST

| Phiên bản | Tệp tải |
| --- | --- |
| 1.2.0-preview.2 | [Tải ZIP mã nguồn](https://codeload.github.com/BCM98/AST-Public/zip/2489c613cb99a301d9af2c935c3bd024bde66cf9) |

### Bộ cài công khai 1.2.0-preview.2 (ảnh chụp mã nguồn `2489c613`)

| Nền tảng | Tải trực tiếp |
| --- | --- |
| Windows x64 | [Tải bộ cài .exe](https://github.com/BCM98/AST-Public/releases/download/v1.2.0-preview.2-main.1/AST-1.2.0-preview.2-Windows-x64-Branded-Setup.exe) |
| macOS Apple Silicon (ARM64) | [Tải ZIP](https://github.com/BCM98/AST-Public/releases/download/v1.2.0-preview.2-main.1/AST-1.2.0-preview.2-macOS-arm64-Preview.zip) |
| macOS Intel (x86_64) | [Tải ZIP](https://github.com/BCM98/AST-Public/releases/download/v1.2.0-preview.2-main.1/AST-1.2.0-preview.2-macOS-x86_64-Preview.zip) |

**Các bộ cài trên không được dựng từ HEAD hiện tại của `main`.** Chúng chưa có thay đổi mở trình duyệt từ lối tắt ở các commit sau; kết quả kiểm thử của bộ cài đã phát hành không xác nhận những thay đổi mới. Muốn xem mã nguồn mới hơn, mở [nhánh `main`](https://github.com/BCM98/AST-Public/tree/main).

**Bản thử chưa ký số, không phải bản ổn định.** Tự cập nhật chưa bật. Xem SHA-256, phạm vi kiểm thử và lưu ý cài đặt tại [trang phát hành](https://github.com/BCM98/AST-Public/releases/tag/v1.2.0-preview.2-main.1).

## AST có gì?

**Chia luồng → chạy công cụ → kiểm và lưu → tiếp tục hoặc chuyển người duyệt.** Mỗi luồng có chủ việc, điều kiện chạy, đầu ra và điểm dừng. Nếu thiếu công cụ hoặc gặp lỗi ngoài hướng dẫn, đánh dấu bị chặn và giữ bằng chứng, không tự gọi đi gọi lại mô hình.

| Thành phần | Dùng để làm gì? |
| --- | --- |
| **Danh mục công cụ** | Xem công cụ dùng vào việc gì, thuộc luồng nào, và phân biệt thứ đã phát hiện, đang thiếu, phải cài tay hoặc được hỗ trợ cài từ AST. |
| **Skill cho tác nhân** | Hướng dẫn chia việc, chọn đúng công cụ, bảo vệ nguồn, kiểm và bàn giao. Có tài liệu skill không có nghĩa là đã cài vào mọi tác nhân hoặc AST tự chạy được luồng đó. |
| **Luồng chạy được** | Dùng đúng phiên bản, kiểm đầu vào, chạy từng tác vụ và đối chiếu đầu ra. Các lệnh kiểm tra tự động chỉ xác nhận phần kỹ thuật đã khai báo. |
| **Điểm lưu và bằng chứng** | Giữ mã tác vụ, SHA-256, biên bản, log và kết quả có thể kiểm lại; chỉ tái dùng cache nếu còn nguyên. |

AST hữu ích khi các tác nhân cùng làm **map, UI, VFX, ánh sáng và hậu kỳ**. Các công đoạn dựng cảnh, thiết kế giao diện và chạy game vẫn diễn ra trong công cụ chuyên dụng của dự án. AST không mặc định mở Unity, dựng toàn bộ game, tạo ảnh AI hay đăng nhập các dịch vụ AI thay người dùng.

### Mức hỗ trợ của bản Public

Kiểm kê AST 1.0.0 gốc có **47 mục toolbox** (gồm chương trình, thư viện, bộ tích hợp, hồ sơ AI và mục chưa tìm thấy) và **111 mục skill tham chiếu**: 9 skill gắn luồng AST, 28 mục có mã liên kết, 74 mục tài liệu. Có **9 thư mục skill AST nguyên bản**. Đây là số mục danh mục, không phải số phần mềm cài được hay số luồng tự động. Dùng `list-tools` và `list-workflows` của chính bản đang mở để biết nó thực sự cung cấp gì. [Luồng và skill](docs/WORKFLOW_SKILLS.md) phân biệt đường chạy Public, chức năng nguồn gốc và cách dùng tham khảo.

Bản xem trước 1.2 hiển thị **40 mục chính**; bật **Xem 47 dòng danh mục gốc** để thấy Blender Python riêng và sáu chỗ trống. Năm luồng thực thi trong bản xem trước:

| Luồng | Đầu vào và đầu ra | Giới hạn |
| --- | --- | --- |
| `WF-IMAGE` | PNG/JPEG → kích thước, vùng alpha, dải RGBA và SHA-256 pixel | Không tạo ảnh hay tách nền |
| `WF-GLB` | GLB → kiểm cấu trúc/lưới, tam giác, UV và tài nguyên nhúng | Không tạo rig, giảm lưới, dựng cảnh hoặc duyệt chất lượng vật liệu |
| `WF-CHARACTER` | GLB → kiểm dữ liệu khớp và trọng số trước chuẩn hóa | Không gắn xương hoặc chứng nhận rig sản xuất |
| `WF-ANIMATION` | GLB → kiểm clip và lấy mẫu chuyển động xương | Không tạo animation, mô phỏng hoặc duyệt chuyển động |
| `WF-GAMEPLAY` | Tệp C# → tìm định danh và dòng có khớp bằng Ripgrep | Không sửa, biên dịch, quét toàn dự án hoặc chạy Unity |

Python 3.12, Pillow, psutil và Three.js tạo phần nền. Ba luồng GLB cần Node.js ≥22; tra ký hiệu C# cần Ripgrep ≥15.2.0. [Bảng phụ thuộc theo hệ điều hành](docs/DEPENDENCIES.md) tách bộ đã đóng gói, công cụ tải sau khi duyệt và công cụ phải tự cài. Studio dùng tiếng Việt, English và 简体中文.

## Tạo bố cục map 3D

Bản nguồn nhánh này có **Map 3D** trong bảng điều khiển Studio để xem và chỉnh ô ngay bằng Three.js. Có thể tạo một bộ chỉnh map dùng ngoại tuyến bằng lệnh `map3d-preview`; tải và mở lại recipe JSON để tiếp tục. [Mở hướng dẫn Map 3D](docs/MAP3D.md). Chỉ xác nhận tuyến đi trên lưới, chưa chứng nhận va chạm hay khả năng chơi trong game. Các link bộ cài hiện tại chưa có tính năng này.

## Thử một tác vụ nhỏ

Với bản nguồn đã xác minh, [chuẩn bị Python 3.12 riêng và cài các gói trong `requirements.txt`](docs/DEPENDENCIES.md#chạy-từ-mã-nguồn) trước khi chạy lệnh dưới đây. `AST_HOME`, nếu đặt, là đường dẫn tuyệt đối có quyền ghi nằm ngoài mã nguồn. Kiểm ảnh không cần Node.js hoặc Ripgrep.

```sh
python -I -B -X utf8 launcher.py version
python -I -B -X utf8 launcher.py init
python -I -B -X utf8 launcher.py toolbox
python -I -B -X utf8 launcher.py self-test --workflow WF-IMAGE
python -I -B -X utf8 launcher.py ui
```

Mở địa chỉ cục bộ được in trên cùng máy; không chia sẻ URL phiên hoặc mở UI ra Internet. Chọn mẫu hoặc bản sao tài nguyên được phép dùng. Khi thiếu công cụ, đọc công dụng, luồng cần nó và nguồn chính thức trước khi quyết định tải. Trên Windows x64, thao tác cài theo nhóm chỉ yêu cầu duyệt một lần cho đúng danh sách gói đã hiển thị; không tự tải khi mở ứng dụng. Mục cài tay hoặc không hỗ trợ vẫn báo riêng. Chỉ hiện **“Sẵn sàng cho tác nhân AI”** đối với luồng đã tự kiểm chạy thật và xác minh đầu ra.

`REVIEW_REQUIRED` là cần người xem kết quả, không phải duyệt mỹ thuật. Công bố kiểm thử, bộ cài, nền tảng và tiết kiệm hạn mức chỉ theo bằng chứng của từng bản. Xem [giấy phép](LICENSE) và [thông báo bên thứ ba](THIRD_PARTY_NOTICES.md). AST và XCE là hai sản phẩm độc lập.

## Cập nhật AST trên Windows x64

Trong Studio, **Cập nhật AST** tách hai lựa chọn mặc định tắt: tự tải bản ổn định và tự cài sau khi thoát. Kiểm tra thủ công không tự cho phép cài. Chỉ dùng chữ ký phát hành đã xác minh. **Bản Preview 2 và Preview 3 chưa gắn khóa của nhà phát hành**: các lựa chọn bị vô hiệu, không kiểm tra mạng hay tự chạy tệp. Bản trước chưa có bộ kết nối cần nâng cấp lần đầu bằng tay. [Quy trình xác minh và phát hành](docs/UPDATES.md).

## Xưởng sáng tạo cục bộ
Dựng bản đồ **Đào Nguyên 512 × 512 mét** (64 × 64 ô × 8 m); chỉnh hồ sen GLSL, lưu preset hình ảnh, làm VFX, tổng hợp SFX và thiết kế HUD. Dùng **Tham vấn hình ảnh** để xem lệnh vẽ và tam giác gửi thật, không phải điểm thẩm mỹ. Bàn giao Unity hỗ trợ map nhỏ, quy hoạch 512 m, cảnh mesh 512 m và WAV; chưa chạy Editor native. Xem [hướng dẫn chạy bản nguồn](docs/PRODUCTION_LOTUS.md). Không có trong bộ cài Preview 2.

**Thử ngay từ bản nguồn** (cần Python; trình xem dùng WebGL2):
```sh
python launcher.py map3d-preview --preset lotus512 --output dao-nguyen-512
python dao-nguyen-512/serve-preview.py --verify
python dao-nguyen-512/serve-preview.py
```
Dùng một thư mục đầu ra mới. Lệnh thứ hai kiểm tra các tệp của gói offline và thoát, không mở cổng; `PASS` chỉ xác nhận dữ liệu khớp bản kê, không xác nhận mỹ thuật, tốc độ hay chữ ký phát hành. Lệnh cuối in địa chỉ mở trên cùng máy.


### Bàn giao cảnh 3D thật sang Unity
Trong map 512 m, mở **Sửa bản đồ → Xuất cảnh 3D cho Unity**. ZIP chứa địa hình từ mesh Three.js, cầu gỗ, một số đạo cụ, dữ liệu lưới, điểm đầu/đích và các giá trị điều khiển theo mét. Cầu và đất khô có collider riêng; nước không có collider. Sau khi tự cài trình nhập và bộ Playtest một lần, giải nén ZIP vào ASTInbox rồi chọn gói trong Unity để tạo cảnh thử mới; không ghi lên scene đang mở. Shader GLSL, texture và phần lớn cây cỏ không được chuyển nguyên vẹn. [Cách cài và phạm vi bàn giao](docs/UNITY_BRIDGE.md). Unity Editor native chưa chạy kiểm chứng.
