# Security Specification - Hệ thống Quản lý Nề nếp & Thi đua THPT Vĩnh Thạnh

## 1. Data Invariants
1. **Tách biệt dữ liệu công khai và riêng tư (PII Isolation)**: Người dùng chưa đăng nhập (Chế độ Bình thường) chỉ đọc được cấu hình công khai (`settings`), danh sách lớp tổng quan (`classes`), tuần thi đua (`weeks`), chủ điểm (`weekly_themes`), danh mục lỗi (`violation_types`), phong trào (`activities`) và kết quả tổng hợp đã công bố (`weekly_results` với `published == true`). Tuyệt đối không truy cập được `students`, `violations`, `lesson_records`, `cleaning_records`, `activity_participation`, `bonus_records`, `teachers`, `users`, `audit_logs`, `import_logs`.
2. **Phân quyền Giáo viên chủ nhiệm (GVCN Scoping)**: Tài khoản có vai trò `gvcn` chỉ được đọc (`get`, `list`) học sinh, vi phạm, sổ đầu bài, vệ sinh, tham gia phong trào của đúng các lớp nằm trong `assignedClassIds` của mình và chỉ được gửi phản hồi (`teacher_feedbacks`) cho lớp mình phụ trách với `status == 'pending'`.
3. **Chống tự leo thang đặc quyền (No Self-Escalation)**: Không cho phép người dùng tự ý tạo/sửa `role` thành `admin` hoặc thay đổi `assignedClassIds` trên `users/{uid}` trừ khi khớp đúng tài liệu `staff_invites/{emailKey}` do Admin tạo sẵn hoặc chính tài khoản đó đã là Admin.
4. **Tính toàn vẹn ID & Dung lượng (ID & Payload Bounds)**: Mọi document ID phải khớp `^[a-zA-Z0-9_\-]+$` và `<= 128` ký tự; mọi trường chuỗi có giới hạn độ dài rõ ràng; không chấp nhận trường lạ (shadow fields) thông qua `keys().hasOnly(...)` và `affectedKeys().hasOnly(...)`.
5. **Nhật ký kiểm toán bất biến (Immutable Audit Logs)**: Mọi thao tác tạo, sửa, xóa, khôi phục, tổng kết đều ghi vào `audit_logs`, và không ai (kể cả Admin) có thể sửa hoặc xóa `audit_logs`.

## 2. The "Dirty Dozen" Payloads (Kiểm thử từ chối quyền)
1. **Unauthenticated Student Read**: Khách vãng lai gọi `get` hoặc `list` trên `/students` -> `PERMISSION_DENIED`.
2. **Unauthenticated Violation Read**: Khách vãng lai gọi `list` trên `/violations` -> `PERMISSION_DENIED`.
3. **Unauthenticated Unpublished Weekly Result Read**: Khách vãng lai đọc `/weekly_results` có `published: false` -> `PERMISSION_DENIED`.
4. **Cross-Class GVCN Violation List**: GVCN lớp `10A1` truy vấn `/violations` với `classId == '10A2'` hoặc không lọc theo lớp -> `PERMISSION_DENIED`.
5. **Cross-Class GVCN Student Read**: GVCN lớp `10A1` đọc `/students/{id}` của lớp `11A1` -> `PERMISSION_DENIED`.
6. **GVCN Mutation Attempt**: GVCN cố tình `create` hoặc `update` trên `/violations` hoặc `/weekly_results` -> `PERMISSION_DENIED`.
7. **Self-Role Escalation**: Người dùng đăng nhập tự ghi `/users/{uid}` với `role: 'admin'` khi không có `staff_invites` -> `PERMISSION_DENIED`.
8. **Unverified Email Admin Spoof**: Tài khoản có `email_verified: false` cố gắng truy cập quyền Admin -> `PERMISSION_DENIED`.
9. **Shadow Field Injection**: Ghi `/violations/{id}` kèm trường lạ `hackedFlag: true` -> `PERMISSION_DENIED`.
10. **ID Poisoning Attack**: Ghi document với ID chứa ký tự đặc biệt hoặc chuỗi dài > 128 ký tự (`"a".repeat(200)`) -> `PERMISSION_DENIED`.
11. **Oversized String DoW Attack**: Ghi `/teacher_feedbacks` với `message` dài 50.000 ký tự -> `PERMISSION_DENIED`.
12. **Audit Log Tampering**: Cố tình gọi `update` hoặc `delete` trên `/audit_logs/{logId}` -> `PERMISSION_DENIED`.
