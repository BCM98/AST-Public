# AST → Unity: gói map ngoại tuyến

**Phạm vi.** Bản thử chuyển blockout theo mét, các khối va chạm, điểm xuất phát/đích, tuyến lưới và tối đa một WAV PCM. Không chuyển vật liệu, hiệu ứng GLSL hay hình ảnh Three.js. Waypoint không phải NavMesh. Gói không chứa mã chạy, package, VFX hoặc giao diện Unity. Chưa chạy Unity Editor/Play Mode trong môi trường kiểm thử này.

## Gửi và nhập

1. Tạo thư mục `ASTInbox` **cạnh** `Assets` trong dự án Unity (không đặt bên trong `Assets`). Trong AST mở **Gửi map sang Unity**. Chọn JSON đã lưu từ trình chỉnh map, hoặc để trống dùng Hồ Sen Đào Nguyên. Chọn đúng chế độ lưới, nhập mã gói và WAV nếu cần. Bấm **Xem trước**.
2. Trên trình duyệt có hỗ trợ chọn thư mục, **Chọn ASTInbox và gửi**, chọn đúng thư mục của dự án và xác nhận. AST tạo đúng một thư mục con mới với hậu tố riêng. Nếu không có nút, tải ZIP và giải nén vào một thư mục con riêng của `ASTInbox`. Không sử dụng mạng.
3. Một lần trong mỗi dự án, tự chép **mã C# Editor do AST cung cấp, sau khi đọc/kiểm tra**, từ `unity/Editor/ASTBridgeImporter.cs` vào `Assets/Editor/ASTBridgeImporter.cs`. Không chép mã từ thư mục gói. Mở **Tools → AST → Import Map Packet**. Chọn thư mục con trong `ASTInbox`, soát tên dự án, đường dẫn đích và mã kiểm, rồi bấm nhập.
4. Mở `Assets/ASTBridge/<id>/` và kéo `Scene.prefab` vào scene muốn dùng. Riêng chế độ map phẳng và hồ nhỏ có BoxCollider, cùng Transform Spawn, Goal, và các waypoint. AudioSource tùy chọn gắn tại Spawn, tắt Play On Awake; gọi phát âm trong logic hiện có. Trình nhập không đưa bộ điều khiển nhân vật vào game, không đổi cảnh hiện tại, project settings hoặc packages.

Mỗi `id` được tạo mới, không ghi đè. Cùng gói đã nhập cho kết quả không đổi; sửa map rồi nhập thì đặt mã mới. Nếu việc nhập bị lỗi giữa chừng, thư mục sinh một phần có thể còn lại để anh kiểm tra; trình nhập không tự xóa hoặc thay asset.

## Quy hoạch 512 m

Trong trình dựng map 512 m, **Gửi sang Unity** chuyển lưới đang sửa, không lấy lại map mẫu. Ở trang gửi cũng có thể chọn JSON và chế độ **Quy hoạch 512 m**. Gói mới dùng `ast.unity.plan/1`: 64×64 ô 8 m, góc dưới theo trục X/Z là (−240, −240), biên đối diện (272, 272). Gói giữ nguyên từng ô, tọa độ tâm, Spawn, Goal và tuyến bốn hướng từ trình sửa; nếu tuyến bị chặn thì danh sách waypoint rỗng.

Prefab chỉ gồm **các dải phẳng hiển thị ô đi được, không collider** và các điểm mốc ở Y=0. Ô # để trống; đây không phải cao độ thật, địa hình, mặt cầu có vật lý hay bản chuyển GLSL, nước, cây và ánh sáng. Phải cập nhật trình nhập ASTBridgeImporter.cs nếu đang dùng bản cũ; bản cũ từ chối schema mới thay vì đoán sai. Việc gửi không tự nhập vào Unity; bản đã nhập không bị ghi đè.

## Mô hình và giới hạn

- `ast.unity.scene/1` là dữ liệu JSON, mét, +X ngang lưới, +Z theo hàng, +Y lên. Tối đa 64×64 ô và 4.096 khối, tọa độ hữu hạn. Mỗi dải ô đi được được gộp thành một mặt nền hoặc mặt cầu. `Hồ sen` có dải nước riêng, không sinh tấm nền cả hồ. Lối lên mặt cầu có bậc tối đa 0,12 m. Tâm cầu S→G dựa trên lưới, không xác nhận vật lý.
- `Map phẳng`: # là khối tường. `Hồ sen`: # ở dải hồ ngoài hành lang cầu là khoảng trống; đặt # trong hành lang cầu tạo tường chặn. Đặt ô đi được trên dải hồ cố ý tạo một đoạn sàn mới. Có thể xuất công thức bị chặn để kiểm tra, tuyến rỗng trong gói.
- WAV RIFF PCM 16/24-bit, 8–48 kHz, mono/stereo, tối đa 8 MiB. SHA-256 được kiểm tra trước xác nhận và lại khi nhập. Không hỗ trợ MP3/OGG, tạo âm thanh hay tải thư viện ngoài.
- Nếu dùng scene nhập thật, nghiệm thu tối thiểu: Unity biên dịch công cụ, nhập vào dự án trống, thử lại một lần không ghi đè, xác nhận nhân vật của anh đi qua cầu, gặp tường, rơi ở mép nước, tải được âm nền, và cảnh/project ngoài thư mục đích không bị sửa. Báo cáo AST không thay thế bước này.
