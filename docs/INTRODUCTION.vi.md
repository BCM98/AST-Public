# AST là gì?

**AST (AI Shared Toolkit) là bộ điều phối dùng chung, giúp tối ưu cách dùng hạn mức AI bằng cách chia rõ luồng và giao việc lặp lại cho công cụ cục bộ.** Nó dành cho nhóm dùng nhiều tác nhân hoặc phần mềm trong cùng một dự án, khi việc khó không chỉ là tạo tài nguyên mà còn là biết đúng bản nào, kiểm bằng cách nào và ai làm tiếp.

## Từ yêu cầu đến đầu ra dùng được

Ví dụ nhóm muốn làm lại một khu vực trong game. Một tác nhân chốt tài liệu và ảnh tham chiếu, một tác nhân dựng mô hình trong phần mềm 3D, tác nhân khác tích hợp vào engine. AST không tự dựng khu vực đó. Nó giúp chia rõ từng phần, gắn file nguồn với mã băm, cho chạy bước kiểm lưới hay kiểm ảnh có hỗ trợ, rồi lưu kết quả theo mã tác vụ. Người kiểm mở game thật để chạy qua khu vực, so ảnh trước–sau cùng góc và xác định hiện tượng nào còn lỗi.

Cùng mô hình đó dùng được khi làm UI, VFX, ánh sáng hoặc hậu kỳ. Tác nhân chọn đúng skill, bàn giao file cùng thông số kiểm. Người sau không cần hỏi lại đã dùng ảnh nào hoặc tạo lại đầu ra đã có, nếu kết quả còn nguyên và cùng đầu vào.

## AST giúp dùng hạn mức ở đúng việc thế nào?

1. Chia rõ việc: ai quyết định, công cụ nào chạy bước nào, đầu vào và điều kiện nghiệm thu là gì.
2. Với việc có kết quả xác định như tính SHA-256, kiểm alpha, đếm tam giác và đối chiếu đầu ra, chạy công cụ cục bộ thay vì hỏi mô hình cho từng tệp.
3. Ghi điểm tiếp tục và biên bản. Khi đầu vào, thiết lập, phiên bản và đầu ra đều khớp, dùng lại kết quả đã xác minh. Thiếu điều kiện thì dừng đúng bước; giao lại cho con người khi cần quyền.
4. Dùng AI ở phần cần suy luận: chọn phương án, xử lý lỗi mới hoặc đọc chênh lệch có ý nghĩa. Không gửi cả kho log nếu biên bản và lỗi liên quan đã đủ.

Cách làm này không nâng hạn mức, không lách quyền và chưa chứng minh mức giảm quota cho từng công cụ AI. Muốn nói giảm bao nhiêu phải đo lượt gọi hoặc lượng token thực trên cùng loại việc; số giây chạy cache là số đo khác.

## Công cụ, skill và luồng không phải một

- **Công cụ** là phần mềm hoặc thư viện dùng ở một bước. Danh mục giải thích công dụng và luồng liên quan. Thấy một công cụ trong danh mục không có nghĩa AST đã cài hay gọi được nó.
- **Skill** là hướng dẫn thao tác và nghiệm thu để một tác nhân dùng đúng công cụ, từ chuẩn bị nguồn đến kiểm đầu ra. Tích hợp skill với một client AI cụ thể cần khả năng và phê duyệt của client đó.
- **Luồng** là công việc AST thực sự nhận và chạy trong bản đang mở. Tìm bằng `list-workflows` và kiểm bằng mẫu thật; không biến hướng dẫn hoặc một mục cũ thành tính năng đã có.

Danh mục gốc có 47 mục toolbox, gồm cả phần mềm, thư viện, bộ tích hợp, hồ sơ AI và mục chưa tìm thấy. Ngoài ra có 111 mục skill tham chiếu: 9 gắn luồng AST, 28 có mã liên kết, 74 là tài liệu; chỉ 9 thư mục skill AST nguyên bản. Các số này không cho biết máy người dùng cài được bao nhiêu công cụ hay luồng nào sẵn sàng. Bản Public khởi đầu có hai quy trình chạy được ở phạm vi kiểm kỹ thuật: **PNG/JPEG** và **GLB**. Lấy trạng thái của các quy trình còn lại từ bản được đóng gói và kiểm thử, không đếm số tên trong danh mục để suy ra sức làm việc của engine.

## Thiếu gì, người dùng quyết định gì?

Bảng công cụ nên cho thấy **mỗi mục dùng làm gì, luồng nào cần, máy có đúng phiên bản chưa, và cách xử lý thiếu**. Người dùng có thể chọn cách liên kết bản đã cài, tải từng công cụ được hỗ trợ, hoặc duyệt cùng lúc một danh sách cụ thể nếu bản dùng có cài theo nhóm. Nhóm cài được tự động, mục cần cài tay và mục không hỗ trợ nền tảng phải tách rõ. Từ chối một mục không ngăn luồng khác đã đủ điều kiện.

Sau khi kiểm nguồn, cài hoặc liên kết, AST cần chạy một tác vụ mẫu và xác minh đầu ra. Đó mới là **sẵn sàng cho tác nhân AI dùng luồng này**, không phải AI đã đăng nhập, mọi skill đã cài hay mọi đầu ra đã đẹp. Nếu chỉ muốn làm quen, hãy [thử kiểm một ảnh](../README.md) trước, rồi đọc [POM](AI_AGENT_GUIDE.md) cho cách giao việc và giữ bằng chứng.


**Ứng viên 1.2:** 40 mục chính, có thể xem 47 dòng nguồn. Đã nối kiểm ảnh, GLB, skin, chuyển động xương và tra định danh C#. Bảng Toolbox không gọi AI. Cài từ AST chỉ hỗ trợ hai gói đã ghim trên Windows x64 sau xác nhận; chưa chạy Windows native bản 1.2.
