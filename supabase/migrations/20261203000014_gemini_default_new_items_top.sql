-- 1. Tin mới thêm (hoặc chuyển) vào nhóm nằm trên cùng.
create or replace function public.set_group_item_sort()
returns trigger language plpgsql as $$
begin
  if new.sort is null then
    select coalesce(min(sort), 1) - 1 into new.sort from public.news_group_items where group_id = new.group_id;
  end if;
  return new;
end;
$$;

-- 2. Mô hình AI mặc định: Gemini 3.5 Flash-Lite, dùng key Gemini của quản trị viên làm key chung.
update public.app_settings s
set shared_provider = 'google',
    shared_model = 'gemini-3.5-flash-lite',
    shared_owner = p.id,
    updated_at = now()
from public.profiles p
where s.id = 1 and p.is_admin
  and exists (select 1 from public.ai_keys k where k.user_id = p.id and k.provider = 'google');
