-- Copy kênh nguồn từ tài khoản khác. Chỉ lộ danh sách kênh (tên, link, chủ đề, chuyên mục),
-- không lộ tin, trạng thái đọc, kết quả AI hay nhóm tin. Kênh dán tay (manual://) không chia sẻ.

create or replace function public.list_shared_sources()
returns table (
  id uuid, owner_email text, name text, url text, topic text, section text, method text, already boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select s.id, p.email, s.name, s.url, s.topic, s.section, s.method,
         exists (select 1 from public.sources m where m.user_id = auth.uid() and m.url = s.url) as already
  from public.sources s
  join public.profiles p on p.id = s.user_id
  where auth.uid() is not null
    and s.user_id <> auth.uid()
    and s.url not like 'manual://%'
  order by p.email, s.name;
$$;

-- Copy các kênh đã chọn về danh sách của người đang đăng nhập; trả về mã các kênh mới.
create or replace function public.copy_sources(p_ids uuid[])
returns setof uuid
language sql
volatile
security definer
set search_path = public
as $$
  insert into public.sources (user_id, name, url, topic, section, site, method, feed_url, enabled)
  select auth.uid(), s.name, s.url, s.topic, s.section, s.site, s.method, s.feed_url, true
  from public.sources s
  where auth.uid() is not null
    and s.id = any(p_ids)
    and s.user_id <> auth.uid()
    and s.url not like 'manual://%'
  on conflict (user_id, url) do nothing
  returning id;
$$;

revoke execute on function public.list_shared_sources() from public, anon;
revoke execute on function public.copy_sources(uuid[]) from public, anon;
grant execute on function public.list_shared_sources() to authenticated;
grant execute on function public.copy_sources(uuid[]) to authenticated;
