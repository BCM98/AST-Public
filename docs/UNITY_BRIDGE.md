# AST → Unity: gói map ngoại tuyến

**Phạm vi.** AST có ba chế độ: xuất cảnh 3D của bản 512 m để làm nền cho Unity, xuất lưới quy hoạch 512 m, và blockout map nhỏ. Mốc S/G và tuyến không thay cho NavMesh. ZIP chỉ chứa dữ liệu, không chứa script hoặc package; chưa xác nhận Unity Editor/Play Mode trên môi trường này.

## Gửi và nhập

1. Tạo thư mục `ASTInbox` **cạnh** `Assets` trong dự án Unity (không đặt bên trong `Assets`). Trong AST mở **Gửi map sang Unity**. Chọn JSON đã lưu từ trình chỉnh map, hoặc để trống dùng Hồ Sen Đào Nguyên. Chọn đúng chế độ lưới, nhập mã gói và WAV nếu cần. Bấm **Xem trước**.
2. Trên trình duyệt có hỗ trợ chọn thư mục, **Chọn ASTInbox và gửi**, chọn đúng thư mục của dự án và xác nhận. AST tạo đúng một thư mục con mới với hậu tố riêng. Nếu không có nút, tải ZIP và giải nén vào một thư mục con riêng của `ASTInbox`. Không sử dụng mạng.
3. Một lần trong mỗi dự án, tự chép công cụ từ **mã nguồn AST tin cậy**, sau khi đọc/kiểm tra: `unity/Editor/ASTBridgeImporter.cs` vào `Assets/Editor/ASTBridgeImporter.cs`. **Chỉ nếu cần cảnh đi thử**, chép thêm `unity/Runtime/ASTMapWalkTest.cs` vào `Assets/ASTBridgeRuntime/ASTMapWalkTest.cs` (ngoài thư mục Editor). Nếu đã cài bridge cũ, thay bản cũ thay vì thêm một bản trùng tên. Không chép mã từ thư mục gói. Mở **Tools → AST → Import Map Packet**. Chọn thư mục con trong `ASTInbox`, soát tên dự án, đường dẫn đích và mã kiểm, rồi bấm nhập.
4. Mở `Assets/ASTBridge/<id>/` và kéo `Scene.prefab` vào scene muốn dùng. Riêng chế độ map phẳng và hồ nhỏ có BoxCollider, cùng Transform Spawn, Goal, và các waypoint. AudioSource tùy chọn gắn tại Spawn, tắt Play On Awake; gọi phát âm trong logic hiện có. Trình nhập không đổi cảnh đang làm, project settings hoặc packages. Bộ điều khiển thử (nếu chọn) chỉ được thêm vào cảnh thử riêng của gói 3D, không nằm trong prefab chính.

Mỗi `id` được tạo mới, không ghi đè. Nhập lại cùng gói với cùng lựa chọn không ghi đè tài sản. Gói 3D phân biệt bản sửa theo mã nội dung; gói cũ đặt ID mới khi thay đổi. Nếu việc nhập bị lỗi giữa chừng, thư mục sinh một phần có thể còn lại để anh kiểm tra; trình nhập không tự xóa hoặc thay asset.

## Cảnh 3D 512 m và chế độ đi thử

1. Trong **Sửa bản đồ** của world 512 m, chọn **Xuất cảnh 3D cho Unity**. Giải nén hai tệp `manifest.json` và `scene.json` vào một thư mục con riêng của `ASTInbox` rồi chọn nó trong menu nhập. Đây là lựa chọn khác nút **Gửi quy hoạch 512 m sang Unity**. Không thêm tệp vào thư mục gói.
2. Gói `ast.unity.scene/2` lưu tam giác thật của địa hình, cầu, nước và một phần vật trang trí bằng mét, giữ nguyên tọa độ X/Y/Z, Spawn/Goal có cao độ lấy từ bề mặt xuất. Vật liệu phẳng với màu mặc định thay cho shader, texture và ánh sáng Three.js; không chuyển GLSL, phản xạ hoặc cỏ/cây chuyển động. Không phải bản chuyển hình ảnh 1:1. Gói 3D hiện không kèm WAV, VFX, UI hoặc NavMesh.
3. Prefab dùng mesh va chạm riêng cho nền khô, sàn cầu/lối lên và các vật cản lưới được chuyển. Nước chỉ hiển thị, không đỡ nhân vật ở mặt nước; vật trang trí không mặc nhiên có collider. Lưới cũ và tuyến bốn hướng là dữ liệu tham khảo, không chứng minh đường đi vật lý.
4. Để đi thử, bật **Create separate optional Playtest.unity** khi nhập rồi mở `Playtest.unity` riêng và bấm **Play**. **WASD/mũi tên** để đi, **Q/E** xoay góc nhìn, **Space** để nhảy, **R** để trở về Spawn. Bộ thử dùng hệ thống nhập phím Unity hiện có; không tự bật hoặc cài thêm. `Scene.prefab` không chứa controller/camera thử, dễ kéo vào dự án thật.
5. Kiểm thử trên bản sao dự án trước: import và mở đúng cảnh thử riêng, kiểm tra đi đất → cầu → đất, thử vật cản mới, rời mép hồ và trở về Spawn, rồi nhập lại cùng ZIP. Kiểm tra cảnh/asset đang dùng bên ngoài thư mục đích không đổi. Báo cáo ngoài Unity không thay thế bước này.

## Quy hoạch 512 m

Trong trình dựng map 512 m, **Gửi quy hoạch 512 m sang Unity** chuyển lưới đang sửa, không lấy lại map mẫu. Ở trang gửi cũng có thể chọn JSON và chế độ **Quy hoạch 512 m**. Gói mới dùng `ast.unity.plan/1`: 64×64 ô 8 m, góc dưới theo trục X/Z là (−240, −240), biên đối diện (272, 272). Gói giữ nguyên từng ô, tọa độ tâm, Spawn, Goal và tuyến bốn hướng từ trình sửa; nếu tuyến bị chặn thì danh sách waypoint rỗng.

Prefab chỉ gồm **các dải phẳng hiển thị ô đi được, không collider** và các điểm mốc ở Y=0. Ô # để trống; đây không phải cao độ thật, địa hình, mặt cầu có vật lý hay bản chuyển GLSL, nước, cây và ánh sáng. Phải cập nhật trình nhập ASTBridgeImporter.cs nếu đang dùng bản cũ; bản cũ từ chối schema mới thay vì đoán sai. Việc gửi không tự nhập vào Unity; bản đã nhập không bị ghi đè.

## Mô hình và giới hạn

- `ast.unity.scene/1` là dữ liệu JSON, mét, +X ngang lưới, +Z theo hàng, +Y lên. Tối đa 64×64 ô và 4.096 khối, tọa độ hữu hạn. Mỗi dải ô đi được được gộp thành một mặt nền hoặc mặt cầu. `Hồ sen` có dải nước riêng, không sinh tấm nền cả hồ. Lối lên mặt cầu có bậc tối đa 0,12 m. Tâm cầu S→G dựa trên lưới, không xác nhận vật lý.
- `Map phẳng`: # là khối tường. `Hồ sen`: # ở dải hồ ngoài hành lang cầu là khoảng trống; đặt # trong hành lang cầu tạo tường chặn. Đặt ô đi được trên dải hồ cố ý tạo một đoạn sàn mới. Có thể xuất công thức bị chặn để kiểm tra, tuyến rỗng trong gói.
- WAV RIFF PCM 16/24-bit, 8–48 kHz, mono/stereo, tối đa 8 MiB. SHA-256 được kiểm tra trước xác nhận và lại khi nhập. Không hỗ trợ MP3/OGG, tạo âm thanh hay tải thư viện ngoài.
- Nếu dùng scene nhập thật, nghiệm thu tối thiểu: Unity biên dịch công cụ, nhập vào dự án trống, thử lại một lần không ghi đè, xác nhận nhân vật của anh đi qua cầu, gặp tường, rơi ở mép nước, tải được âm nền, và cảnh/project ngoài thư mục đích không bị sửa. Báo cáo AST không thay thế bước này.
