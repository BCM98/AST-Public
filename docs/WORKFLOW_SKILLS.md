# Luồng chạy, skill và cách chia việc

## Đọc đúng cột trạng thái

- **Thực thi được trong ứng viên 1.2:** `WF-IMAGE`, `WF-GLB`, `WF-CHARACTER`, `WF-ANIMATION`, `WF-GAMEPLAY`. Dùng self-test và kiểm biên bản trên máy đang chạy. Không đánh đồng đọc skin hoặc lấy mẫu chuyển động với duyệt rig, vật liệu, mỹ thuật hoặc Unity.
- **Tham khảo từ bản gốc, không chạy trong Public 1.2:** `WF-ENVIRONMENT`, `WF-LOD`, `WF-MESH` (adapter Blender không phát hành tại đây), `WF-RECOVERY`, `WF-DAO` (không kèm tập tri thức/hồ sơ dự án).
- **Hướng dẫn cho tác nhân:** các ví dụ ở phần dưới mô tả việc cần phối hợp giữa công cụ và con người. Chúng không mở thêm lệnh, không thay plugin của engine và không tự cài skill vào AI client. Khi có skill phù hợp trong bản cài, đọc bản đang đi kèm thay vì chép file vào cấu hình toàn cục.

| AST 1.0.0 gốc | Kiểm hoặc xử lý gì | Phụ thuộc chính theo nguồn gốc |
| --- | --- | --- |
| `WF-CHARACTER` | Kiểm rig/skinning của GLB đã có | Node.js, Three.js |
| `WF-ENVIRONMENT` | Tạo biến thể tài nguyên thực vật tĩnh từ FBX rồi kiểm GLB | Blender, Node.js, Three.js |
| `WF-ANIMATION` | Đọc clip, lấy mẫu thời gian và chuyển động xương của GLB | Node.js, Three.js |
| `WF-IMAGE` | Kiểm PNG/JPEG, pixel RGBA và alpha | Python, Pillow |
| `WF-LOD` | Giảm tam giác FBX tĩnh và kiểm GLB xuất ra | Blender, Node.js, Three.js |
| `WF-GAMEPLAY` | Tra định danh trong tệp C# đã duyệt, không sửa code | Ripgrep |
| `WF-RECOVERY` | Đối chiếu dấu vân tay lỗi đã biết, không tự sửa | Python |
| `WF-DAO` | Đối chiếu dữ liệu tuyến và nhật ký Unity đã có; không khởi chạy Editor | Python |
| `WF-MESH` | Kiểm lưới, UV và vật liệu ở FBX tĩnh | Blender |

Python và psutil là phần nền đo môi trường của AST gốc. Công cụ ngoài danh sách này phải được ghi theo **danh mục đúng phiên bản** với mục đích, nhóm công việc, cách phát hiện và mức hỗ trợ cài thật; không gắn vào workflow chỉ vì tên nghe hợp. Nguồn gốc có 47 mục toolbox, 9 thư mục skill AST nguyên bản và 111 mục skill tham chiếu (9 gắn luồng, 28 gắn mã, 74 tài liệu). Không hiểu đây là số bộ cài hoặc số luồng chạy được. Mỗi job chỉ cần phụ thuộc của riêng nó.

## Playbook phối hợp sản xuất

Mỗi dòng là một **skill hướng dẫn tác nhân**. Đầu vào gồm đặc tả hoặc ảnh đã được chốt, bản sao dự án đúng quyền, quyền sử dụng tài nguyên, người duyệt và trạng thái ban đầu. Công đoạn bên ngoài AST phải được chạy trong đúng công cụ, sau đó ghi rõ đã chạy ở đâu.

| Mảng | Tác nhân sản xuất | AST hỗ trợ gì nếu có luồng phù hợp | Bằng chứng trước khi báo hoàn tất |
| --- | --- | --- | --- |
| **Map 3D** | Chốt kích thước, tuyến chơi, camera và thứ được phép chỉnh. Dựng một khu vực thử trong công cụ 3D/engine, ưu tiên giữ địa hình, lối đi và va chạm đã được khóa. | Kiểm GLB xuất thử và ảnh xem. Với bản đã kiểm riêng, có thể xử lý biến thể/LOD hoặc đối chiếu log tuyến; không suy từ kiểm asset rằng map đã chơi được. | Gameplay hoặc lượt đi thật qua tuyến, không lọt va chạm rõ ràng; ảnh trước–sau cùng camera; engine, bản build, độ phân giải và hiệu năng nếu được yêu cầu. |
| **UI** | Giữ layout, chữ, ID và kiểu nút đã chốt. Dựng trong công cụ UI của dự án và thử thao tác ở kích thước đích. | Kiểm tài nguyên PNG/JPEG, alpha và đúng bản ảnh. Không xem alpha đạt là nút bấm hoạt động. | Ảnh lúc chạy và ca click/focus/điều hướng; kiểm khung chữ, dấu tiếng Việt, CJK khi cần và các trạng thái rỗng/đang tải/lỗi. |
| **VFX** | Chốt hiệu ứng theo mốc kích hoạt, diễn tiến, tắt và tái kích hoạt. Dùng công cụ VFX của engine để test cùng nhân vật, camera và nền. | Kiểm texture hiệu ứng và lưới xuất riêng nếu phù hợp. Không tự tạo hệ hạt hay xác nhận shader/clip chỉ từ file ảnh. | Clip chạy thật ở các thời điểm đã chốt, không che hành động chính, không bị lưu vệt ngoài chủ ý; đo chi phí trên cấu hình đích nếu nhiệm vụ yêu cầu. |
| **Ánh sáng/hậu kỳ** | Khóa vật liệu, camera, môi trường và cấu hình thử. Đặt ánh sáng rồi mới thử hậu kỳ theo từng thay đổi; không dùng một lớp phủ màu để che vấn đề vật liệu. | Đối chiếu ảnh bằng SHA, kích thước và dữ liệu alpha khi cần; không tự chỉnh profile, đánh giá phục hồi bóng hoặc đo FPS. | Cặp ảnh cùng cảnh/góc/độ phân giải, ghi đúng build; ảnh bật/tắt hậu kỳ, cảnh chuyển động khi cần, kiểm vùng cháy/bệt và hiệu năng ở nền tảng được nêu. |

### Bàn giao giữa các tác nhân

`Đặc tả đã chốt → bước ngoài AST → tài nguyên có nguồn và SHA → workflow công khai phù hợp → manifest → duyệt trong đích thật`.

Dùng bản sao ngoài dự án đang hoạt động. Một người/tác nhân quản lý thay đổi cho mỗi vùng đang viết, người kiểm ưu tiên chỉ đọc. Ghi **ai đã làm gì, công cụ/phiên bản, file nào, chứng cứ đâu, mục nào chưa thử**. Không đánh giá chất lượng chỉ bằng mã băm, và không công bố quyền phân phối nếu chưa có. Xem [POM chính](AI_AGENT_GUIDE.md) và [mẫu JSON](run-evidence.template.json).

## Các hướng dẫn skill đi kèm

- [ast-rig](../skills/ast-rig/SKILL.md)
- [ast-variants](../skills/ast-variants/SKILL.md)
- [ast-clip](../skills/ast-clip/SKILL.md)
- [ast-pixels](../skills/ast-pixels/SKILL.md)
- [ast-lod](../skills/ast-lod/SKILL.md)
- [ast-symbols](../skills/ast-symbols/SKILL.md)
- [ast-errors](../skills/ast-errors/SKILL.md)
- [ast-routes](../skills/ast-routes/SKILL.md)
- [ast-mesh](../skills/ast-mesh/SKILL.md)
- [ast-glb](../skills/ast-glb/SKILL.md)
