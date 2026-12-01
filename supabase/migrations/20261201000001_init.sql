-- TKC News – bước 1: người dùng, kênh nguồn, tin tức, trạng thái đọc.
-- Mỗi người chỉ thấy dữ liệu của chính mình (Row Level Security).

create extension if not exists unaccent with schema extensions;

-- ---------------------------------------------------------------------------
-- Người dùng
-- ---------------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text not null,
  is_admin    boolean not null default false,
  created_at  timestamptz not null default now()
);

-- Tài khoản đầu tiên được tạo sẽ là quản trị viên.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtext('tkc_new_user'));
  insert into public.profiles (id, email, is_admin)
  values (new.id, coalesce(new.email, ''), not exists (select 1 from public.profiles));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false);
$$;

-- ---------------------------------------------------------------------------
-- Kênh nguồn (mỗi người tự quản lý)
-- ---------------------------------------------------------------------------
create table public.sources (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name          text not null,
  url           text not null,
  topic         text,
  enabled       boolean not null default true,
  method        text not null default 'auto' check (method in ('auto', 'rss', 'sitemap', 'html')),
  feed_url      text,
  last_scan_at  timestamptz,
  last_status   text check (last_status in ('ok', 'error')),
  last_error    text,
  last_found    integer,
  created_at    timestamptz not null default now(),
  unique (user_id, url)
);
create index sources_user_idx on public.sources (user_id);

-- ---------------------------------------------------------------------------
-- Bài báo: mỗi đường link chỉ lưu một lần, dùng chung khi nhiều người cùng theo dõi.
-- ---------------------------------------------------------------------------
create table public.articles (
  id            bigint generated always as identity primary key,
  url           text not null unique,
  host          text not null,
  title         text not null,
  summary       text,
  image_url     text,
  published_at  timestamptz,
  fetched_at    timestamptz not null default now()
);

-- Tin trong danh sách của từng người, kèm trạng thái đã đọc / lưu.
create table public.feed_items (
  source_id      uuid not null references public.sources (id) on delete cascade,
  article_id     bigint not null references public.articles (id) on delete cascade,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  first_seen_at  timestamptz not null default now(),
  is_read        boolean not null default false,
  read_at        timestamptz,
  saved          boolean not null default false,
  primary key (source_id, article_id)
);
create index feed_items_user_seen_idx on public.feed_items (user_id, first_seen_at desc);
create index feed_items_article_idx on public.feed_items (article_id);

-- ---------------------------------------------------------------------------
-- Quyền truy cập
-- ---------------------------------------------------------------------------
alter table public.profiles   enable row level security;
alter table public.sources    enable row level security;
alter table public.articles   enable row level security;
alter table public.feed_items enable row level security;

create policy "profiles: xem của mình hoặc admin xem tất cả" on public.profiles
  for select to authenticated using (id = auth.uid() or public.is_admin());

create policy "sources: chỉ chủ sở hữu" on public.sources
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create policy "articles: xem bài có trong danh sách của mình" on public.articles
  for select to authenticated
  using (exists (select 1 from public.feed_items f where f.article_id = articles.id and f.user_id = auth.uid()));

create policy "feed_items: xem của mình" on public.feed_items
  for select to authenticated using (user_id = auth.uid());
create policy "feed_items: sửa của mình" on public.feed_items
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "feed_items: xóa của mình" on public.feed_items
  for delete to authenticated using (user_id = auth.uid());

-- Người dùng chỉ được đổi trạng thái đọc / lưu, không được sửa các cột khác.
revoke update on public.feed_items from authenticated;
grant update (is_read, read_at, saved) on public.feed_items to authenticated;

-- ---------------------------------------------------------------------------
-- Danh sách tin để hiển thị
-- ---------------------------------------------------------------------------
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

create or replace function public.filtered_feed(
  p_q       text        default null,
  p_source  uuid        default null,
  p_topic   text        default null,
  p_from    timestamptz default null,
  p_to      timestamptz default null,
  p_status  text        default 'all',   -- all | unread | read | saved
  p_media   boolean     default false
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

-- Số tin theo bộ lọc: tổng, chưa đọc, theo từng nguồn.
create or replace function public.feed_stats(
  p_q       text        default null,
  p_source  uuid        default null,
  p_topic   text        default null,
  p_from    timestamptz default null,
  p_to      timestamptz default null,
  p_status  text        default 'all',
  p_media   boolean     default false
)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with f as (
    select * from public.filtered_feed(p_q, p_source, p_topic, p_from, p_to, p_status, p_media)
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

-- Đánh dấu đã đọc tất cả tin khớp bộ lọc.
create or replace function public.mark_filtered_read(
  p_q       text        default null,
  p_source  uuid        default null,
  p_topic   text        default null,
  p_from    timestamptz default null,
  p_to      timestamptz default null,
  p_status  text        default 'all',
  p_media   boolean     default false
)
returns integer
language sql
volatile
security invoker
set search_path = public
as $$
  with t as (
    select source_id, article_id
    from public.filtered_feed(p_q, p_source, p_topic, p_from, p_to, p_status, p_media)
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

-- Số tin của từng kênh (trang Kênh nguồn).
create or replace function public.source_stats()
returns table (source_id uuid, total bigint, last_24h bigint, unread bigint)
language sql
stable
security invoker
set search_path = public
as $$
  select f.source_id,
         count(*),
         count(*) filter (where f.first_seen_at > now() - interval '24 hours'),
         count(*) filter (where not f.is_read)
  from public.feed_items f
  where f.user_id = auth.uid()
  group by f.source_id;
$$;

-- Dọn tin cũ (chạy hằng ngày): xóa tin quá 60 ngày chưa được lưu, và bài không còn ai theo dõi.
create or replace function public.cleanup_old_items(p_days integer default 60)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.feed_items
  where not saved and first_seen_at < now() - make_interval(days => p_days);
  delete from public.articles a
  where not exists (select 1 from public.feed_items f where f.article_id = a.id);
$$;
revoke execute on function public.cleanup_old_items(integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Cấp quyền cho Data API (không dựa vào quyền mặc định của project).
-- Row Level Security ở trên vẫn quyết định mỗi người thấy hàng nào.
-- ---------------------------------------------------------------------------
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.sources to authenticated;
grant select on public.articles to authenticated;
grant select, delete on public.feed_items to authenticated;
grant update (is_read, read_at, saved) on public.feed_items to authenticated;
grant select on public.my_feed to authenticated;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.filtered_feed(text, uuid, text, timestamptz, timestamptz, text, boolean) to authenticated;
grant execute on function public.feed_stats(text, uuid, text, timestamptz, timestamptz, text, boolean) to authenticated;
grant execute on function public.mark_filtered_read(text, uuid, text, timestamptz, timestamptz, text, boolean) to authenticated;
grant execute on function public.source_stats() to authenticated;
grant execute on function public.is_admin() to authenticated;
