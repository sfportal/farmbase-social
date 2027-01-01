# Cài đặt FarmBase Social trên Cloudflare

Hướng dẫn cho người không viết code. Làm một lần, sau đó mỗi lần cập nhật nhánh `main` là trang tự triển khai.

## 1. Cơ sở dữ liệu D1

Không cần tạo mới. Hệ thống dùng chung D1 `farmbase` của website farmbase.vn (gói Cloudflare miễn phí chỉ cho tối đa 10 D1). Mọi bảng của FarmBase Social có tiền tố `social_`, không đụng bảng của website.

Khi nâng gói Workers Paid sau này, có thể chuyển sang D1 riêng.

## 2. Tạo Worker và nối GitHub

Đã làm: Worker `farmbase-social` trong tài khoản Cloudflare có website farmbase.vn, địa chỉ mặc định `https://farmbase-social.sfportal.workers.dev`.

1. Cloudflare → **Workers & Pages → Create → Import a repository**, chọn `sfportal/farmbase-social`, nhánh `main`.
2. Lệnh build để trống. Lệnh deploy:
   ```
   npx wrangler d1 migrations apply DB --remote && npx wrangler deploy
   ```
   Lệnh này tạo bảng trong D1 rồi đăng bản mới.
3. Gắn tên miền riêng nếu muốn, ví dụ `social.farmbase.vn` (Worker → Settings → Domains & Routes).

## 3. Nhập biến bí mật

Worker → **Settings → Variables and Secrets → Add**, chọn loại **Secret**:

| Tên | Giá trị |
| --- | --- |
| `ADMIN_EMAIL` | Email tài khoản Chủ hệ thống đầu tiên |
| `ADMIN_INITIAL_PASSWORD` | Mật khẩu tạm cho lần đăng nhập đầu (hệ thống bắt đổi ngay) |
| `TOKEN_KEY` | Một chuỗi ngẫu nhiên dài từ 32 ký tự, dùng để mã hóa mã truy cập Fanpage. Không đổi sau khi đã kết nối Fanpage |
| `FB_APP_SECRET` | App Secret của app Facebook "FarmBase Fanpage" (Meta for Developers → Cài đặt ứng dụng → Thông tin cơ bản) |
| `GOOGLE_CLIENT_SECRET` | Client secret của OAuth client Google (mục 4b), để đăng video lên kênh YouTube. Không có thì mục Kênh YouTube báo chưa cài đặt |

Không gửi các giá trị này qua chat hoặc email, và không ghi vào repo (repo đang công khai).

Tài khoản Chủ hệ thống chỉ được tạo một lần, khi cơ sở dữ liệu chưa có tài khoản nào. Sau đó đổi `ADMIN_INITIAL_PASSWORD` không còn tác dụng.

## 4. Cấu hình app Facebook

Trong app "FarmBase Social" (ID 1683859133415974):

1. Thêm sản phẩm hoặc trường hợp sử dụng **Đăng nhập Facebook** nếu chưa có.
2. Ở **Valid OAuth Redirect URIs**, thêm địa chỉ:
   ```
   https://<tên miền của trang>/api/fb/callback
   ```
   Trang **Fanpage** trong hệ thống hiện đúng địa chỉ cần chép.
3. Ở **Cài đặt → Thông tin cơ bản**, điền **App Domains** là tên miền của trang.

4. **Webhook (hộp thư):** trong trường hợp sử dụng Messenger và Page, mục **Webhooks**, điền Callback URL `https://<tên miền>/api/fb/webhook` và Verify token. Cả hai hiện ở trang **Fanpage** của hệ thống (mục "Cài đặt nhận tin nhắn, bình luận", chỉ Chủ hệ thống xem được). Đăng ký trường `messages`, `message_echoes` (Messenger) và `feed` (Page). Sau đó bấm **Cập nhật** ở từng Trang để Trang gửi tin về hệ thống.

## 4b. Cấu hình Google Cloud cho kênh YouTube (mục "Kênh YouTube")

1. Vào https://console.cloud.google.com, tạo hoặc chọn một dự án (có thể dùng chung dự án đang có khóa `YOUTUBE_API_KEY`).
2. **APIs & Services → Library**: bật **YouTube Data API v3**.
3. **Google Auth Platform → Branding** (màn hình xin quyền): loại người dùng **External**, tên ứng dụng "FarmBase Social", email hỗ trợ, tên miền của trang.
4. **Data Access**: thêm phạm vi `https://www.googleapis.com/auth/youtube`.
5. **Audience**: bấm **Publish app** để chuyển sang **In production**. Nếu để **Testing**, Google tự hủy quyền sau 7 ngày và phải kết nối lại kênh mỗi tuần. Ứng dụng chưa qua xác minh của Google vẫn dùng được cho dưới 100 tài khoản, màn hình đăng nhập hiện cảnh báo "Google chưa xác minh ứng dụng này": bấm **Nâng cao → Đi tới FarmBase Social**.
6. **Clients → Create client**, loại **Web application**. Ở **Authorized redirect URIs** thêm:
   ```
   https://<tên miền của trang>/api/yt/callback
   ```
   Trang **Kênh YouTube** của hệ thống (Chủ hệ thống) hiện đúng địa chỉ cần chép.
7. Chép **Client ID** vào biến thường `GOOGLE_CLIENT_ID` (Worker → Settings → Variables, loại Text) và **Client secret** vào biến bí mật `GOOGLE_CLIENT_SECRET`.
8. Trong hệ thống: **Kênh YouTube → Kết nối kênh YouTube**, đăng nhập Google, chọn kênh (kể cả kênh thương hiệu). Mỗi lần kết nối thêm một kênh. Sau đó chọn Fanpage gắn với kênh để nhân viên của Trang đó soạn video.

Chế độ riêng tư bắt buộc: từ 2020, video tải qua API từ dự án chưa qua đợt kiểm tra tuân thủ (audit) của YouTube bị khóa ở chế độ riêng tư. Theo lịch sử thay đổi của YouTube Data API, hạn chế này đã được bỏ. Nên đăng thử một video ở chế độ "Không công khai" trước. Nếu YouTube Studio báo video bị khóa riêng tư, Chủ hệ thống gửi biểu mẫu "YouTube API Services - Audit and Quota Extension" trong Google Cloud để được gỡ (cũng là nơi xin tăng hạn mức).

Hạn mức: mỗi dự án Google có 10.000 đơn vị mỗi ngày (tính lại lúc 14h00 giờ Việt Nam). Mỗi video tải lên tốn khoảng 100 đến 1.600 đơn vị tùy thời điểm Google tính, đọc số liệu tốn 1 đến 3 đơn vị. Muốn đăng nhiều hơn thì xin tăng hạn mức trong Google Cloud.

## 5. Dùng lần đầu

1. Mở trang, đăng nhập bằng `ADMIN_EMAIL` và mật khẩu tạm, đặt mật khẩu mới.
2. Vào **Fanpage → Kết nối Fanpage**, đăng nhập Facebook, chọn các Trang cần quản lý.
3. Vào **Nhân viên → Thêm nhân viên**: nhập email, vai trò, Fanpage được giao. Hệ thống hiện mật khẩu tạm một lần để gửi riêng cho nhân viên.

## 6. Cài lên điện thoại

- **Android:** mở trang bằng Chrome, menu ⋮ → "Cài đặt ứng dụng".
- **iPhone:** mở bằng Safari, nút Chia sẻ → "Thêm vào Màn hình chính".
