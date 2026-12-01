-- Sửa lỗi "permission denied for table ai_settings" khi lưu hãng/mô hình/giới hạn.
-- Bảng này không còn chứa key (key nằm trong ai_keys + Vault), nên cấp quyền ghi cả bảng;
-- Row Level Security vẫn chỉ cho mỗi người đọc/ghi dòng của chính mình.
grant select, insert, update on public.ai_settings to authenticated;
