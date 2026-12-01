# TKC News

Web app đọc tin tức cho nhóm nhỏ. Mỗi người tự quản lý danh sách trang báo của mình, bấm nút là app quét tin, đếm số tin theo từng nguồn và ghi nhớ tin nào đã đọc hoặc đã lưu.

**Bước 1 (đã xong):** đăng nhập theo lời mời, kênh nguồn, quét tin, đếm tin, lọc, đánh dấu đã đọc/lưu.
**Bước 2 (đã xong):** tab "Xử lý AI": lưu tin → chạy kỹ năng (tóm tắt, dịch…) bằng API key riêng của mỗi người (Claude, Gemini, DeepSeek hoặc OpenRouter) → xem kết quả theo ngày, đánh dấu đã đọc, xóa.
**Bước 3 (đã xong):** tab "Nhóm tin": tự đặt tên nhóm, đưa tin vào nhóm từ Tin tức hoặc Xử lý AI, xem kèm kết quả AI.

## Cấu trúc

| Thư mục | Nội dung |
|---|---|
| `src/` | Giao diện web (React + TypeScript + Vite) |
| `supabase/migrations/` | Cơ sở dữ liệu: bảng, quyền truy cập riêng từng người (Row Level Security), hàm đếm/lọc tin, dọn tin cũ mỗi đêm |
| `supabase/functions/scan` | Quét tin: tự dò RSS → sitemap → đọc link trên trang |
| `supabase/functions/admin-users` | Quản trị viên tạo/xóa tài khoản, đặt lại mật khẩu |
| `supabase/functions/ai` | Lưu API key từng hãng (mã hóa trong Vault), lấy danh sách mô hình, chạy kỹ năng AI, ghi kết quả |
| `supabase/functions/bootstrap` | Tạo tài khoản quản trị viên đầu tiên (chỉ khi chưa có ai) |
| `scripts/setup.mjs` | Cài đặt toàn bộ phần máy chủ lên Supabase bằng một lệnh |
| `tests/` | Kiểm thử phần đọc RSS/sitemap/HTML |

## Cài đặt phần máy chủ

1. Tạo access token ở https://supabase.com/dashboard/account/tokens
2. Chạy:

```bash
npm install
SUPABASE_ACCESS_TOKEN=sbp_xxx node scripts/setup.mjs <project-ref> --site-url=https://<địa-chỉ-web>
```

Lệnh này chạy các file SQL, tạo secret cho lịch quét, tắt tự đăng ký, triển khai Edge Functions và ghi `.env.production` (địa chỉ Supabase + khóa công khai) cho bản web. Chạy lại nhiều lần không sao.

## Chạy và build giao diện

```bash
npm run dev        # chạy thử trên máy (cần .env.local hoặc .env.production)
npm test           # kiểm thử
npm run build      # tạo bản web trong dist/
```

## Tài khoản

- Người đầu tiên mở app sẽ tạo tài khoản **quản trị viên**.
- Quản trị viên vào **Cài đặt → Người dùng**, nhập email đồng nghiệp → app tạo mật khẩu tạm và soạn sẵn tin nhắn để gửi qua Zalo/email.
- Không ai tự đăng ký được.
