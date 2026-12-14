# HƯỚNG DẪN XUẤT MÃ NGUỒN & TRIỂN KHAI LÊN FIREBASE HOSTING (GÓI SPARK MIỄN PHÍ)

Website **Hệ thống Quản lý Nề nếp và Thi đua Học sinh — Trường THPT Vĩnh Thạnh** là ứng dụng web tĩnh (SPA React + Vite), kết nối trực tiếp với **Firebase Authentication** và **Cloud Firestore** qua **Firestore Security Rules**.  
Toàn bộ chức năng không sử dụng Cloud Run, Cloud Functions hay API trả phí, hoàn toàn chạy miễn phí trên **Firebase Spark Plan** (không cần bật Cloud Billing, không cần thẻ ngân hàng).

---

## BƯỚC 1: CHUẨN BỊ MÃ NGUỒN & CÔNG CỤ TRÊN MÁY TÍNH

1. Tải mã nguồn về máy tính từ AI Studio (**Download / Export ZIP** hoặc đẩy lên GitHub rồi `git clone`).
2. Giải nén thư mục dự án (nếu tải ZIP).
3. Cài đặt **Node.js LTS** (từ v20 trở lên): https://nodejs.org
4. Mở Terminal / PowerShell tại thư mục gốc của dự án và cài đặt thư viện + Firebase CLI:
   ```bash
   npm install
   npm install -g firebase-tools
   ```
5. Đăng nhập tài khoản Google quản lý Firebase:
   ```bash
   firebase login
   ```

---

## BƯỚC 2: CHỌN PHƯƠNG ÁN TRIỂN KHAI

### Phương án A: Triển khai trực tiếp trên dự án Firebase hiện tại (Giữ nguyên 100% dữ liệu đã lưu)
*Áp dụng nếu dự án `gen-lang-client-0415588358` đang ở gói Spark hoặc chưa gắn Billing và bạn muốn giữ nguyên toàn bộ dữ liệu học sinh, vi phạm, tuần thi đua hiện có.*

1. Trong thư mục dự án đã cấu hình sẵn `.firebaserc` (`gen-lang-client-0415588358`) và `firebase.json` (trỏ đúng database `ai-studio-49acad49-48b7-4043-83e2-4ad1a5da245f`).
2. Build website bản chính thức:
   ```bash
   npm run build
   ```
3. Xuất bản Firestore Rules và Firebase Hosting:
   ```bash
   firebase deploy --only firestore,hosting
   ```
4. Sau khi hoàn tất, Firebase CLI sẽ trả về đường dẫn web chính thức dạng:
   - `https://gen-lang-client-0415588358.web.app`
   - `https://gen-lang-client-0415588358.firebaseapp.com`

---

### Phương án B: Tạo một dự án Firebase Spark mới hoàn toàn (Không cần Billing / Không thẻ)
*Áp dụng nếu bạn muốn tạo một dự án Firebase riêng thuộc tài khoản Google của nhà trường/cá nhân (hoàn toàn miễn phí trên gói Spark).*

1. **Sao lưu dữ liệu cũ (nếu cần giữ lại dữ liệu đã nhập):**
   - Đăng nhập Admin trên web hiện tại -> vào mục **12. Cài đặt hệ thống** -> tab **Sao lưu, Khôi phục & Nhật ký** -> bấm **Sao lưu toàn bộ (JSON)** để tải file `.json` về máy.
2. **Tạo dự án Firebase Spark mới:**
   - Truy cập https://console.firebase.google.com -> **Create a project** (tắt Google Analytics nếu muốn gọn) -> giữ nguyên gói **Spark (No-cost)**.
   - Vào **Build -> Authentication -> Get started**:
     - Bật phương thức **Google** (chọn Email hỗ trợ).
     - Bật phương thức **Email/Password**.
   - Vào **Build -> Firestore Database -> Create database**:
     - Chọn khu vực gần Việt Nam như `asia-southeast1` (Singapore), chọn chế độ **Production mode**, giữ tên database mặc định `(default)`.
   - Vào **Project Settings -> Your apps -> Add app -> Web (`</>`)** để lấy thông số `firebaseConfig`.
3. **Cập nhật 3 file cấu hình trong mã nguồn:**
   - Mở `firebase-applet-config.json`: thay các giá trị `projectId`, `appId`, `apiKey`, `authDomain`, `storageBucket`, `messagingSenderId`, và đổi `"firestoreDatabaseId": "(default)"`.
   - Mở `.firebaserc`: thay `"default": "MA_DU_AN_MOI_CUA_BAN"`.
   - Mở `firebase.json`: đổi `"database": "(default)"` (trong mục `"firestore"`).
4. **Build và xuất bản:**
   ```bash
   npm run build
   firebase deploy --only firestore,hosting
   ```
5. **Khôi phục dữ liệu (nếu đã sao lưu ở bước 1):**
   - Mở website mới (`https://MA_DU_AN_MOI.web.app`), bấm **Đăng nhập** bằng tài khoản Admin `th_dien.c3vinhthanh@cantho.edu.vn`.
   - Vào **12. Cài đặt hệ thống -> Sao lưu, Khôi phục & Nhật ký -> Khôi phục từ JSON** và chọn file `.json` đã tải ở bước 1.

---

## BƯỚC 3: KIỂM TRA SAU KHI XUẤT BẢN

1. Truy cập địa chỉ `.web.app` để kiểm tra chế độ **Bình thường** (xem bảng xếp hạng công khai, không lộ họ tên học sinh).
2. Thử **Đăng nhập** bằng Google (`th_dien.c3vinhthanh@cantho.edu.vn`) để kiểm tra quyền Admin và dữ liệu.
3. Nếu sau này gắn **tên miền riêng của trường** (Custom Domain trên Firebase Hosting — miễn phí SSL), nhớ thêm tên miền đó vào **Firebase Console -> Authentication -> Settings -> Authorized domains** để đăng nhập Google hoạt động bình thường.

## HẠN MỨC MIỄN PHÍ GÓI SPARK THAM KHẢO
- **Firebase Hosting:** 10 GB lưu trữ, ~10 GB/tháng băng thông.
- **Firebase Authentication:** 50.000 người dùng hoạt động/tháng (Google & Email/Password miễn phí).
- **Cloud Firestore:** 1 GiB lưu trữ, 50.000 lượt đọc/ngày, 20.000 lượt ghi/ngày, 20.000 lượt xóa/ngày.
