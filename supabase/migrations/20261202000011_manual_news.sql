-- Dán tin từ ngoài vào: mỗi mẩu tin thành một bài trong danh sách của người dùng,
-- thuộc một kênh "nhập tay" (không quét), và tùy chọn ghi luôn vào Kết quả.

alter table public.articles add column body text;  -- toàn văn của tin dán tay

create or replace function public.import_manual_news(
  p_items       jsonb,          -- [{ "title": "...", "body": "...", "url": "..." }]
  p_source_name text,           -- tên nguồn, ví dụ "Facebook · Báo X"
  p_topic       text default null,
  p_mode        text default 'processed'  -- 'processed' = vào Kết quả, 'saved' = vào Tin đã lưu
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  src_id uuid;
  src_name text := coalesce(nullif(btrim(p_source_name), ''), 'Nhập tay');
  it jsonb;
  art_id bigint;
  link text;
  n int := 0;
begin
  if uid is null then raise exception 'Chưa đăng nhập'; end if;
  if p_mode not in ('processed', 'saved') then raise exception 'p_mode không hợp lệ'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Không có tin nào'; end if;
  if jsonb_array_length(p_items) > 200 then raise exception 'Tối đa 200 tin mỗi lần'; end if;

  -- Kênh nhập tay theo tên nguồn (mỗi tên một kênh), không bao giờ được quét.
  select id into src_id from public.sources
  where user_id = uid and url = 'manual://' || md5(lower(src_name));
  if src_id is null then
    insert into public.sources (user_id, name, url, topic, enabled, method)
    values (uid, src_name, 'manual://' || md5(lower(src_name)), nullif(btrim(p_topic), ''), true, 'auto')
    returning id into src_id;
  end if;

  for it in select * from jsonb_array_elements(p_items) loop
    continue when coalesce(btrim(it->>'title'), '') = '' and coalesce(btrim(it->>'body'), '') = '';
    link := nullif(btrim(it->>'url'), '');
    if link is not null and link !~* '^https?://' then link := null; end if;

    insert into public.articles (url, host, title, summary, body, published_at, category)
    values (
      coalesce(link, 'manual://' || gen_random_uuid()::text),
      'nhập tay',
      left(coalesce(nullif(btrim(it->>'title'), ''), left(it->>'body', 120)), 300),
      left(it->>'body', 500),
      it->>'body',
      now(),
      'Nhập tay'
    )
    on conflict (url) do update set body = coalesce(excluded.body, articles.body)
    returning id into art_id;

    insert into public.feed_items (source_id, article_id, user_id, saved, is_read)
    values (src_id, art_id, uid, p_mode = 'saved', p_mode = 'processed')
    on conflict (source_id, article_id) do update set saved = feed_items.saved or excluded.saved;

    if p_mode = 'processed' then
      insert into public.ai_results (user_id, article_id, source_name, title, url, skill_name, output, status)
      values (uid, art_id, src_name,
              left(coalesce(nullif(btrim(it->>'title'), ''), left(it->>'body', 120)), 300),
              coalesce(link, ''), 'Dán từ ngoài', coalesce(it->>'body', ''), 'done');
    end if;
    n := n + 1;
  end loop;

  return jsonb_build_object('imported', n, 'source_id', src_id);
end;
$$;
revoke execute on function public.import_manual_news(jsonb, text, text, text) from public, anon;
grant execute on function public.import_manual_news(jsonb, text, text, text) to authenticated;
