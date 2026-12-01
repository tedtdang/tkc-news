-- Nhóm tin: mỗi người tự tạo nhóm, đặt tên, và đưa tin vào nhóm.
-- Tin trong nhóm được lưu kèm tiêu đề/link để không mất khi bài gốc bị dọn.

create table public.news_groups (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name        text not null check (length(btrim(name)) between 1 and 120),
  note        text check (note is null or length(note) <= 2000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index news_groups_user_name_idx on public.news_groups (user_id, lower(btrim(name)));
alter table public.news_groups enable row level security;
create policy "news_groups: chỉ chủ sở hữu" on public.news_groups
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.news_groups to authenticated;
grant all on public.news_groups to service_role;

create table public.news_group_items (
  group_id      uuid not null references public.news_groups (id) on delete cascade,
  article_id    bigint not null,
  user_id       uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  source_name   text,
  title         text not null,
  url           text not null,
  published_at  timestamptz,
  added_at      timestamptz not null default now(),
  primary key (group_id, article_id)
);
create index news_group_items_user_idx on public.news_group_items (user_id, article_id);
alter table public.news_group_items enable row level security;
create policy "news_group_items: chỉ chủ sở hữu" on public.news_group_items
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from public.news_groups g where g.id = group_id and g.user_id = auth.uid()));
grant select, insert, update, delete on public.news_group_items to authenticated;
grant all on public.news_group_items to service_role;

-- Danh sách nhóm kèm số tin, mới cập nhật lên đầu.
create or replace view public.my_groups
with (security_invoker = true)
as
select g.id, g.name, g.note, g.created_at,
       count(i.article_id) as item_count,
       greatest(g.updated_at, coalesce(max(i.added_at), g.updated_at)) as last_activity
from public.news_groups g
left join public.news_group_items i on i.group_id = g.id
where g.user_id = auth.uid()
group by g.id;
grant select on public.my_groups to authenticated;
