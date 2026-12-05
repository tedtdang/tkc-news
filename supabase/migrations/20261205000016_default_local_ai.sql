-- Mặc định không còn dùng key AI của quản trị viên: tắt key chung.
-- Tài khoản chưa tự chọn hãng AI sẽ dùng AI chạy trong trình duyệt (tải mô hình về máy).
update public.app_settings set shared_owner = null, updated_at = now() where id = 1;
