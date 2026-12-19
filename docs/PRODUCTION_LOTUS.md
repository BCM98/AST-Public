# AST: xưởng tạo tài sản và preset hồ sen
## Luồng Map 3D cổ trang bán hiện thực · Đào Nguyên (cài sẵn)

Mở **Studio → Map 3D cổ trang bán hiện thực · Đào Nguyên 50 m** hoặc **Xưởng sáng tạo → Map**. Liên Trì có sân đất và lưới 50 × 50 m (1 m/ô), cầu gỗ, hồ sen, đào và thông. Núi xa chỉ là phông cảnh; tuyến S/G là phép thử lưới, không phải chứng nhận va chạm. Chế độ 512 m vẫn có lối vào riêng và xuất cảnh thử cho Unity. Bản 50 m chưa xuất cảnh Unity.

Từ nguồn: `python launcher.py map3d-preview --output den-dao-nguyen` (tương đương `--preset dao-nguyen`). Chạy `python den-dao-nguyen/serve-preview.py`. Các tên `lotus` (36 × 32), `lotus50`, `lotus512` và `--demo` tiếp tục được hỗ trợ.

Màu, ánh sáng, sương, nước, mật độ cây, mức chất lượng và seed ở **examples/map3d/dao-nguyen.art.json** được nạp từ tệp cục bộ khi mở Liên Trì/Thung Lũng. Nhấn **Áp lại Đào Nguyên** để khôi phục mỹ thuật mà không đổi lưới, S/G, hoặc góc máy. Qua **Preset mỹ thuật**, xuất JSON để mang sang máy khác. Mức Cao dùng phản chiếu; nếu máy chậm có thể chọn Cân bằng. Không cần tải asset, tài khoản hay ảnh tham chiếu ngoài.

Từ **AST Studio → Xưởng sáng tạo**: Map là trình xem/chỉnh có dựng 3D bằng Three.js; VFX là tác giả hiệu ứng hạt, SFX tổng hợp âm thanh và xuất WAV, UI thiết kế HUD. Đây là bốn công cụ tạo nội dung riêng, không phải kết quả “đã đạt” của năm workflow kiểm định.

## Dựng bản offline
```sh
python launcher.py map3d-preview --preset lotus --output my-lotus
cd my-lotus
python serve-preview.py
```
Mở địa chỉ 127.0.0.1 được in ra. Trong map, chọn **Xưởng sáng tạo** để mở toàn bộ nhóm công cụ. Không cần CDN, tài khoản, API key hoặc engine game. Dùng WebGL2 cho bản đồ. **F** ẩn/hiện giao diện; phím **Esc** khôi phục.
Chất lượng **Cao** dùng GLSL riêng, normal gợn, màu dựa trên độ sâu đáy, Fresnel và render target phản chiếu cảnh thật. **Cân bằng** giữ shader nhưng chỉ ước lượng phản xạ bầu trời, không render phản xạ hình học. **Nhẹ** dùng vật liệu Phong dựng sẵn, ít cây/cỏ và tắt bóng đổ. Không phải chất lượng hoặc tốc độ đảm bảo trên mọi GPU.
`ast.scene/1` là cấu hình cảnh riêng: preset `lotus`, seed 0–2147483647, mức chi tiết, cường độ gợn và tốc độ nước (0–2). Có thể tải xuống, mở lại và chỉnh tiếp. Code mở rộng trong `ui/map3d/quality-{water,land,bridge,foliage}.mjs`; không cần ảnh mẫu gốc, không tải tài nguyên ngoài.
`ast.map3d/1` lưu logic lưới; preset Hồ Sen dùng khung cố định 36×32 ô một mét, đầu cầu ở hàng 8 và 26. Có thể nhập bản đồ khác cùng kích thước, bảo toàn S/G và tuyến bước bốn hướng. Tệp style và map là hai tệp riêng. Không nhận các mesh/art tự do, chưa có rigid-body hay điều khiển nhân vật. Báo cáo CLI là ảnh chụp khi đóng gói, cần build lại sau khi đổi JSON để có báo cáo mới.
## Đầu ra khác
- VFX: xem và thay đổi hiệu ứng, xuất/mở preset JSON.
- SFX: bấm mới phát âm; lưu PCM WAV và cấu hình preset để tạo lại.
- UI: chỉnh HUD và xuất tệp do trình chỉnh cung cấp. Không thay thế UI editor của Unity/Godot.
Công cụ thực nghiệm không sửa main/release; chưa kiểm bộ cài Windows/macOS.

### Tham vấn hình ảnh
Trong Map chọn **Tham vấn hình ảnh**, chuyển Nhẹ/Cân bằng/Cao và thử Bờ sen/Mặt cầu. Các lệnh vẽ và tam giác được đọc từ Three.js cho một khung đang vẽ (có thể gồm bóng hoặc pass phản chiếu), không phải số tam giác duy nhất hoặc nhìn thấy. CPU p50/p90 tính thời gian gửi lệnh vẽ, không phải thời gian GPU hoặc FPS. Thông số sương, ánh sáng, cây, nước, vị trí/điểm nhìn và các gợi ý duyệt hình phải được so tại cùng góc và kích thước. Không có điểm “đẹp”. Phong cách cảnh hiện là thủ tục stylized; không hứa ngang ảnh tham chiếu.

### Bàn giao Unity (thử nghiệm)
Trong Sửa bản đồ chọn **Gửi sang Unity**, hoặc dùng nút tại xưởng âm thanh để chuyển WAV vừa tổng hợp. Xem [hướng dẫn](UNITY_BRIDGE.md) trước khi chọn thư mục và xác nhận. Nút quy hoạch cũ chỉ gửi bố cục và mốc; WAV có luồng riêng. Nút **Xuất cảnh 3D cho Unity** trong lưới 512 m lấy địa hình, cầu, một số đá/cọc/cây, collider đất khô/cầu và dữ liệu, nhưng không chuyển shader GLSL, texture, VFX hay HUD. Unity Editor native: NOT_RUN.


### Preset hình ảnh lưu được
Mở **Preset hình ảnh** ở góc đang muốn giữ, chỉnh seed/mật độ cây, ánh sáng, sương, gợn nước và ống kính rồi chọn **Lưu preset Đào Nguyên · cổ trang bán hiện thực**. AST tải tệp `.ast-art.json` (bản chính để dùng lại sau lần chạy hoặc trên máy khác) và lưu danh sách nhanh tối đa 12 preset trên địa chỉ trình duyệt hiện tại nếu được phép. Nhấn **Áp dụng preset** hoặc **Nhập preset JSON** trên Hồ Sen hoặc Đào Nguyên 512 m. Đánh dấu **Giữ góc nhìn hiện tại** để chỉ lấy phong cách, không di chuyển máy quay. Góc dành riêng cho thung lũng (ví dụ Toàn thung lũng) tự giữ máy quay đích khi nhập vào Hồ Sen 36 m. Preset gốc vẫn giữ góc đã lưu cho lần dùng trên map 512 m. Tệp ghi `ast.map3d.art/1`, bản tạo hình `lotus-art/2`, bộ vật liệu, tier, seed, density, lighting, fog, water và camera thực. Không ghi lưới, va chạm, điểm S/G, WAV hay đường dẫn bên ngoài. Phần lớn hình học thủ tục có thể tái tạo khi giữ cùng phiên bản; pixel, tốc độ, ánh sáng cuối còn tùy bộ dựng. Không cam kết tái tạo ảnh thật hay template bất kỳ.


### Dựng Map · Thung Lũng Đào Nguyên 512 × 512 mét
Trong **AST Studio → Dựng Map** chọn bản 512 m. Từ mã nguồn có thể chạy `python launcher.py map3d-preview --preset lotus512 --output dao-nguyen-512`, sau đó `python dao-nguyen-512/serve-preview.py`. Phạm vi X/Z là −240 đến +272 mét: 64×64 ô, 8 m mỗi ô, *không* phải 512×512 ô. Cảnh ngoài gồm các khu địa hình/chặng ngắm, trung tâm là hồ sen dựng chi tiết cao hơn; không phải 262.144 đối tượng và không có chứng nhận chạy game. Nút khám phá chuyển giữa các camera thực cách nhau hàng trăm mét. **Sửa bản đồ** sửa lưới ngữ nghĩa, lưu/mở JSON và định vị camera tại ô. Tuyến là 4 hướng trên lưới, không phải thử va chạm 3D; bố cục trang trí không tự sinh lại từ mọi chướng ngại trên lưới. Nút quy hoạch cũ chỉ chuyển lưới đang sửa, gốc tọa độ, Spawn, Goal và tuyến; nút **Xuất cảnh 3D cho Unity** bàn giao thêm mesh và collider như trên.


### Chuyển gói sang máy khác
Chuyển **nguyên thư mục đã xuất**, rồi chạy `python serve-preview.py --verify` trong đó. Công cụ đối chiếu SHA-256 của mọi tệp được kê trong `map-report.json` (gồm JavaScript, các giấy phép, dữ liệu và trình phục vụ) mà không kết nối mạng hay mở cổng. `MISMATCH` liệt kê tên tệp thiếu hoặc sai; hãy sao chép lại từ bản xuất ban đầu. Bản kê không tự ký, không kiểm nguồn phát hành hay chứng minh chất lượng hình ảnh. Để thay đổi cảnh, xuất lại từ công thức hoặc nhập preset trong giao diện, không sửa bản kê bằng tay.
