-- Sắp xếp thứ tự nhóm và thứ tự tin trong nhóm; chuyển tin giữa các nhóm.

alter table public.news_groups add column sort double precision;
alter table public.news_group_items add column sort double precision;

-- Thứ tự ban đầu: nhóm theo hoạt động gần nhất, tin theo ngày đăng mới nhất.
update public.news_groups g set sort = x.rn
from (
  select g2.id, row_number() over (partition by g2.user_id order by greatest(g2.updated_at, coalesce(max(i.added_at), g2.updated_at)) desc) as rn
  from public.news_groups g2 left join public.news_group_items i on i.group_id = g2.id
  group by g2.id
) x where x.id = g.id;
update public.news_group_items i set sort = x.rn
from (
  select group_id, article_id, row_number() over (partition by group_id order by published_at desc nulls last, added_at desc) as rn
  from public.news_group_items
) x where x.group_id = i.group_id and x.article_id = i.article_id;

-- Nhóm mới lên đầu danh sách; tin mới thêm vào cuối nhóm.
create or replace function public.set_group_sort()
returns trigger language plpgsql as $$
begin
  if new.sort is null then
    select coalesce(min(sort), 1) - 1 into new.sort from public.news_groups where user_id = new.user_id;
  end if;
  return new;
end;
$$;
create trigger news_groups_sort before insert on public.news_groups for each row execute function public.set_group_sort();

create or replace function public.set_group_item_sort()
returns trigger language plpgsql as $$
begin
  if new.sort is null then
    select coalesce(max(sort), 0) + 1 into new.sort from public.news_group_items where group_id = new.group_id;
  end if;
  return new;
end;
$$;
create trigger news_group_items_sort before insert on public.news_group_items for each row execute function public.set_group_item_sort();

-- Danh sách nhóm kèm thứ tự.
create or replace view public.my_groups
with (security_invoker = true)
as
select g.id, g.name, g.note, g.created_at,
       count(i.article_id) as item_count,
       greatest(g.updated_at, coalesce(max(i.added_at), g.updated_at)) as last_activity,
       g.sort
from public.news_groups g
left join public.news_group_items i on i.group_id = g.id
where g.user_id = auth.uid()
group by g.id;
grant select on public.my_groups to authenticated;

-- Lưu thứ tự nhóm theo danh sách id (trên xuống).
create or replace function public.reorder_groups(p_ids uuid[])
returns void language sql security invoker set search_path = public as $$
  update public.news_groups g set sort = x.ord
  from unnest(p_ids) with ordinality as x(id, ord)
  where g.id = x.id and g.user_id = auth.uid();
$$;

-- Lưu thứ tự tin trong một nhóm theo danh sách mã bài.
create or replace function public.reorder_group_items(p_group uuid, p_article_ids bigint[])
returns void language sql security invoker set search_path = public as $$
  update public.news_group_items i set sort = x.ord
  from unnest(p_article_ids) with ordinality as x(article_id, ord)
  where i.group_id = p_group and i.article_id = x.article_id and i.user_id = auth.uid();
$$;

-- Chuyển tin từ nhóm này sang nhóm khác (tin đã có ở nhóm đích thì chỉ bỏ khỏi nhóm cũ).
create or replace function public.move_group_items(p_from uuid, p_to uuid, p_article_ids bigint[])
returns integer language plpgsql security invoker set search_path = public as $$
declare n integer;
begin
  if p_from = p_to then return 0; end if;
  if not exists (select 1 from public.news_groups where id = p_to and user_id = auth.uid()) then
    raise exception 'Không tìm thấy nhóm đích';
  end if;
  insert into public.news_group_items (group_id, article_id, user_id, source_name, title, url, published_at)
  select p_to, i.article_id, i.user_id, i.source_name, i.title, i.url, i.published_at
  from public.news_group_items i
  join unnest(p_article_ids) with ordinality as x(article_id, ord) on x.article_id = i.article_id
  where i.group_id = p_from and i.user_id = auth.uid()
  order by x.ord
  on conflict (group_id, article_id) do nothing;
  delete from public.news_group_items where group_id = p_from and article_id = any(p_article_ids) and user_id = auth.uid();
  get diagnostics n = row_count;
  update public.news_groups set updated_at = now() where id in (p_from, p_to);
  return n;
end;
$$;

revoke execute on function public.reorder_groups(uuid[]) from public, anon;
revoke execute on function public.reorder_group_items(uuid, bigint[]) from public, anon;
revoke execute on function public.move_group_items(uuid, uuid, bigint[]) from public, anon;
grant execute on function public.reorder_groups(uuid[]) to authenticated;
grant execute on function public.reorder_group_items(uuid, bigint[]) to authenticated;
grant execute on function public.move_group_items(uuid, uuid, bigint[]) to authenticated;
