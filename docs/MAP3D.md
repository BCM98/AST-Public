# AST Map 3D · Three.js offline

Tạo bộ xem và chỉnh bố cục từ recipe mẫu:

```sh
python -I -B -X utf8 launcher.py map3d-preview --demo --output map-preview
cd map-preview
python serve-preview.py
```

Mở địa chỉ `http://127.0.0.1` mà lệnh in ra bằng trình duyệt hỗ trợ WebGL 2. Không cần CDN hay Internet. Chọn **Nền**, **Tường**, **Bắt đầu**, **Đích** rồi nhấp ô trên bản đồ. Bấm **Mặt bằng** để nhìn rõ lưới; kéo và cuộn để xem phối cảnh. Nút **Lộ trình** hiện đường ngắn nhất; trạng thái đường luôn cập nhật khi sửa. **Tải JSON** lưu recipe mới; **Mở recipe JSON** để chỉnh tiếp. Không tự ghi đè bản đã tải.

Tạo từ recipe riêng bằng cách thay `--demo` bằng đường dẫn JSON:

```json
{"schema":"ast.map3d/1","name":"den-da-may","cell_size":1,"grid":["#####","#S.G#","#####"]}
```

Lưới chữ nhật, tối đa 64 × 64 ô; `#` tường, `.` nền, đúng một `S` và một `G`. `cell_size` là mét; cột tăng theo +X, hàng theo +Z, +Y lên trên. Đường đi chỉ xét bốn hướng. Chế độ Three.js là công cụ bố cục và xem cảnh, không phải bằng chứng cho va chạm hoặc khả năng chơi trong engine game. Đền, núi, cây và đèn là trang trí, không tham gia phép kiểm đường. Chưa xuất mô hình GLB ở bước này.

Trong bản nguồn có tính năng này, mở Studio như thường lệ rồi chọn **Map 3D** từ bảng điều khiển. Bản tải công khai cũ không có mục đó. `map-report.json` là ảnh chụp dữ liệu lúc tạo bộ xem, không tự cập nhật khi chỉnh trong trình duyệt. Muốn lấy báo cáo mới, tạo bộ xem từ recipe vừa tải.
