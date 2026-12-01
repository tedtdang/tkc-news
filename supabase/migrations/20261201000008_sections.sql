-- Chuyên mục: kênh có thể là một chuyên mục của trang báo; mỗi bài ghi chuyên mục để lọc.

alter table public.sources
  add column site text,          -- địa chỉ trang báo gốc (để nhóm các chuyên mục của cùng một trang)
  add column section text;       -- tên chuyên mục; null = cả trang
alter table public.articles add column category text;

-- Tạo lại danh sách tin và các hàm lọc, thêm cột/bộ lọc chuyên mục.
drop function if exists public.mark_filtered_read(text, uuid, text, timestamptz, timestamptz, text, boolean);
drop function if exists public.feed_stats(text, uuid, text, timestamptz, timestamptz, text, boolean);
drop function if exists public.filtered_feed(text, uuid, text, timestamptz, timestamptz, text, boolean);
drop view if exists public.my_feed;

create view public.my_feed
with (security_invoker = true)
as
select
  f.source_id,
  f.article_id,
  f.first_seen_at,
  f.is_read,
  f.saved,
  s.name   as source_name,
  s.topic  as topic,
  coalesce(s.section, a.category) as category,
  a.url,
  a.host,
  a.title,
  a.summary,
  a.image_url,
  a.published_at,
  coalesce(a.published_at, f.first_seen_at) as ts
from public.feed_items f
join public.sources s  on s.id = f.source_id
join public.articles a on a.id = f.article_id
where f.user_id = auth.uid();
grant select on public.my_feed to authenticated;

create or replace function public.filtered_feed(
  p_q        text        default null,
  p_source   uuid        default null,
  p_topic    text        default null,
  p_from     timestamptz default null,
  p_to       timestamptz default null,
  p_status   text        default 'all',
  p_media    boolean     default false,
  p_category text        default null
)
returns setof public.my_feed
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select *
  from public.my_feed m
  where (p_source is null or m.source_id = p_source)
    and (p_topic is null or p_topic = '' or m.topic = p_topic)
    and (p_category is null or p_category = '' or m.category = p_category)
    and (p_from is null or m.ts >= p_from)
    and (p_to is null or m.ts < p_to)
    and (p_status = 'all'
         or (p_status = 'unread' and not m.is_read)
         or (p_status = 'read' and m.is_read)
         or (p_status = 'saved' and m.saved))
    and (not p_media or m.image_url is not null)
    and (p_q is null or p_q = ''
         or extensions.unaccent(lower(m.title || ' ' || coalesce(m.summary, '') || ' ' || m.url))
            like '%' || extensions.unaccent(lower(p_q)) || '%');
$$;

create or replace function public.feed_stats(
  p_q        text        default null,
  p_source   uuid        default null,
  p_topic    text        default null,
  p_from     timestamptz default null,
  p_to       timestamptz default null,
  p_status   text        default 'all',
  p_media    boolean     default false,
  p_category text        default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with f as (
    select * from public.filtered_feed(p_q, p_source, p_topic, p_from, p_to, p_status, p_media, p_category)
  )
  select jsonb_build_object(
    'total',  (select count(*) from f),
    'unread', (select count(*) from f where not is_read),
    'saved',  (select count(*) from f where saved),
    'by_source', coalesce((
      select jsonb_agg(x order by x.total desc, x.name)
      from (
        select source_id, max(source_name) as name, count(*) as total,
               count(*) filter (where not is_read) as unread
        from f
        group by source_id
      ) x
    ), '[]'::jsonb)
  );
$$;

create or replace function public.mark_filtered_read(
  p_q        text        default null,
  p_source   uuid        default null,
  p_topic    text        default null,
  p_from     timestamptz default null,
  p_to       timestamptz default null,
  p_status   text        default 'all',
  p_media    boolean     default false,
  p_category text        default null
)
returns integer
language sql
volatile
security invoker
set search_path = public
as $$
  with t as (
    select source_id, article_id
    from public.filtered_feed(p_q, p_source, p_topic, p_from, p_to, p_status, p_media, p_category)
    where not is_read
  ),
  u as (
    update public.feed_items fi
    set is_read = true, read_at = now()
    from t
    where fi.source_id = t.source_id and fi.article_id = t.article_id
    returning 1
  )
  select count(*)::integer from u;
$$;

-- Các chuyên mục đang có trong danh sách tin của người dùng (cho bộ lọc).
create or replace function public.feed_categories()
returns table (category text, total bigint)
language sql
stable
security invoker
set search_path = public
as $$
  select category, count(*) from public.my_feed where category is not null group by category order by count(*) desc, category;
$$;

revoke execute on function public.filtered_feed(text, uuid, text, timestamptz, timestamptz, text, boolean, text) from public, anon;
revoke execute on function public.feed_stats(text, uuid, text, timestamptz, timestamptz, text, boolean, text) from public, anon;
revoke execute on function public.mark_filtered_read(text, uuid, text, timestamptz, timestamptz, text, boolean, text) from public, anon;
revoke execute on function public.feed_categories() from public, anon;
grant execute on function public.filtered_feed(text, uuid, text, timestamptz, timestamptz, text, boolean, text) to authenticated, service_role;
grant execute on function public.feed_stats(text, uuid, text, timestamptz, timestamptz, text, boolean, text) to authenticated, service_role;
grant execute on function public.mark_filtered_read(text, uuid, text, timestamptz, timestamptz, text, boolean, text) to authenticated, service_role;
grant execute on function public.feed_categories() to authenticated, service_role;
