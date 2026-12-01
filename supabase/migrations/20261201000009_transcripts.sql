-- Lời thoại video YouTube: lưu lại để chạy nhiều kỹ năng mà không phải lấy lại.
alter table public.articles
  add column transcript text,
  add column transcript_source text check (transcript_source in ('captions', 'gemini'));
