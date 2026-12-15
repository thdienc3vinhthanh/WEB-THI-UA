# Security Specification - Hệ thống Quản lý Nề nếp & Thi đua THPT Vĩnh Thạnh

## 1. Data Invariants
1. **Phân tách dữ liệu công khai thi đua và dữ liệu quản trị/tài khoản**: Người dùng Chế độ Bình thường (học sinh, giáo viên xem công khai để đối chiếu) được đọc cấu hình công khai (`settings`), danh sách lớp (`classes`), tuần thi đua (`weeks`), chủ điểm (`weekly_themes`), danh mục lỗi (`violation_types`), phong trào (`activities`), kết quả thi đua (`weekly_results` cả tạm thời lẫn đã công bố) và dữ liệu ghi nhận thi đua/vi phạm (`students`, `violations`, `lesson_records`, `cleaning_records`, `activity_participation`, `bonus_records`) để xem xếp hạng tạm thời và xuất tất cả mẫu Excel đối chiếu. Tuyệt đối không truy cập được tài khoản, lời mời, giáo viên, phản hồi nội bộ và nhật ký (`teachers`, `users`, `staff_invites`, `admins`, `teacher_feedbacks`, `audit_logs`, `import_logs`), đồng thời mọi thao tác ghi/sửa/xóa đều chỉ dành cho Admin.
2. **Phân quyền Giáo viên chủ nhiệm (GVCN Scoping)**: Tài khoản có vai trò `gvcn` chỉ được gửi phản hồi (`teacher_feedbacks`) cho lớp mình phụ trách với `status == 'pending'`, xem phản hồi của chính mình, và không có quyền ghi/sửa/xóa dữ liệu thi đua hoặc vi phạm.
3. **Chống tự leo thang đặc quyền (No Self-Escalation)**: Không cho phép người dùng tự ý tạo/sửa `role` thành `admin` hoặc thay đổi `assignedClassIds` trên `users/{uid}` trừ khi khớp đúng tài liệu `staff_invites/{emailKey}` do Admin tạo sẵn hoặc chính tài khoản đó đã là Admin.
4. **Tính toàn vẹn ID & Dung lượng (ID & Payload Bounds)**: Mọi document ID phải khớp `^[a-zA-Z0-9_\-]+$` và `<= 128` ký tự; mọi trường chuỗi có giới hạn độ dài rõ ràng; không chấp nhận trường lạ (shadow fields) thông qua `keys().hasOnly(...)` và `affectedKeys().hasOnly(...)`.
5. **Nhật ký kiểm toán bất biến (Immutable Audit Logs)**: Mọi thao tác tạo, sửa, xóa, khôi phục, tổng kết đều ghi vào `audit_logs`, và không ai (kể cả Admin) có thể sửa hoặc xóa `audit_logs`.

## 2. The "Dirty Dozen" Payloads (Kiểm thử từ chối quyền)
1. **Unauthenticated Users List**: Khách vãng lai gọi `list` hoặc `get` trên `/users` -> `PERMISSION_DENIED`.
2. **Unauthenticated Staff Invites Read**: Khách vãng lai gọi `list` trên `/staff_invites` -> `PERMISSION_DENIED`.
3. **Unauthenticated Teachers Read**: Khách vãng lai đọc `/teachers` -> `PERMISSION_DENIED`.
4. **Unauthenticated Violation Write**: Khách vãng lai cố tình `create` hoặc `update` trên `/violations` -> `PERMISSION_DENIED`.
5. **Cross-Class GVCN Feedback Spoof**: GVCN lớp `10A1` tạo `/teacher_feedbacks` cho lớp `11A1` -> `PERMISSION_DENIED`.
6. **GVCN Mutation Attempt**: GVCN cố tình `create` hoặc `update` trên `/violations` hoặc `/weekly_results` -> `PERMISSION_DENIED`.
7. **Self-Role Escalation**: Người dùng đăng nhập tự ghi `/users/{uid}` với `role: 'admin'` khi không có `staff_invites` -> `PERMISSION_DENIED`.
8. **Unverified Email Admin Spoof**: Tài khoản có `email_verified: false` cố gắng truy cập quyền Admin -> `PERMISSION_DENIED`.
9. **Shadow Field Injection**: Ghi `/violations/{id}` kèm trường lạ `hackedFlag: true` -> `PERMISSION_DENIED`.
10. **ID Poisoning Attack**: Ghi document với ID chứa ký tự đặc biệt hoặc chuỗi dài > 128 ký tự (`"a".repeat(200)`) -> `PERMISSION_DENIED`.
11. **Oversized String DoW Attack**: Ghi `/teacher_feedbacks` với `message` dài 50.000 ký tự -> `PERMISSION_DENIED`.
12. **Audit Log Tampering**: Cố tình gọi `update` hoặc `delete` trên `/audit_logs/{logId}` -> `PERMISSION_DENIED`.
