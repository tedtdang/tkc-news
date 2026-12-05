-- Sửa tin trong nhóm: nội dung do người dùng tự viết/chỉnh (chỉ áp dụng cho tin trong nhóm này).
alter table public.news_group_items
  add column content text check (content is null or length(content) <= 50000),
  add column edited_at timestamptz;
