-- Bước 2: API key riêng từng người, kỹ năng AI, kết quả xử lý.

-- ---------------------------------------------------------------------------
-- Cài đặt AI của từng người. API key nằm trong Vault (mã hóa);
-- bảng này chỉ giữ mã tham chiếu và 4 ký tự cuối để hiển thị.
-- ---------------------------------------------------------------------------
create table public.ai_settings (
  user_id            uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  key_secret_id      uuid,
  key_last4          text,
  key_saved_at       timestamptz,
  model              text not null default 'claude-opus-5-5'
                     check (model in ('claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5')),
  monthly_limit_usd  numeric(10, 2) check (monthly_limit_usd is null or monthly_limit_usd >= 0),
  updated_at         timestamptz not null default now()
);
alter table public.ai_settings enable row level security;
create policy "ai_settings: chỉ chủ sở hữu" on public.ai_settings
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.ai_settings from anon, authenticated;
grant select on public.ai_settings to authenticated;
grant insert (user_id, model, monthly_limit_usd) on public.ai_settings to authenticated;
grant update (model, monthly_limit_usd, updated_at) on public.ai_settings to authenticated;
grant all on public.ai_settings to service_role;

-- Các hàm đọc/ghi key: chỉ máy chủ (service_role) được gọi.
create or replace function public.ai_set_key(p_user uuid, p_key text)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  sid uuid;
begin
  select key_secret_id into sid from public.ai_settings where user_id = p_user;
  if sid is not null and exists (select 1 from vault.secrets where id = sid) then
    perform vault.update_secret(sid, p_key);
  else
    sid := vault.create_secret(p_key, 'tkc_ai_key_' || p_user::text || '_' || extract(epoch from now())::bigint::text);
  end if;
  insert into public.ai_settings (user_id, key_secret_id, key_last4, key_saved_at)
  values (p_user, sid, right(p_key, 4), now())
  on conflict (user_id) do update
    set key_secret_id = excluded.key_secret_id, key_last4 = excluded.key_last4,
        key_saved_at = excluded.key_saved_at, updated_at = now();
end;
$$;

create or replace function public.ai_get_key(p_user uuid)
returns text
language sql
stable
security definer
set search_path = public, vault
as $$
  select d.decrypted_secret
  from public.ai_settings s
  join vault.decrypted_secrets d on d.id = s.key_secret_id
  where s.user_id = p_user;
$$;

create or replace function public.ai_delete_key(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  sid uuid;
begin
  select key_secret_id into sid from public.ai_settings where user_id = p_user;
  if sid is not null then
    delete from vault.secrets where id = sid;
  end if;
  update public.ai_settings set key_secret_id = null, key_last4 = null, key_saved_at = null, updated_at = now()
  where user_id = p_user;
end;
$$;

revoke execute on function public.ai_set_key(uuid, text) from public, anon, authenticated;
revoke execute on function public.ai_get_key(uuid) from public, anon, authenticated;
revoke execute on function public.ai_delete_key(uuid) from public, anon, authenticated;
grant execute on function public.ai_set_key(uuid, text) to service_role;
grant execute on function public.ai_get_key(uuid) to service_role;
grant execute on function public.ai_delete_key(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Kỹ năng (mỗi người tự tạo, sửa, xóa)
-- ---------------------------------------------------------------------------
create table public.skills (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name          text not null check (length(name) between 1 and 80),
  instructions  text not null check (length(instructions) between 1 and 4000),
  sort          integer not null default 0,
  created_at    timestamptz not null default now()
);
create index skills_user_idx on public.skills (user_id, sort);
alter table public.skills enable row level security;
create policy "skills: chỉ chủ sở hữu" on public.skills
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.skills to authenticated;
grant all on public.skills to service_role;

create or replace function public.add_default_skills(p_user uuid)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.skills (user_id, name, instructions, sort) values
  (p_user, 'Tóm tắt nhanh',
   'Tóm tắt bài báo thành 3 ý chính bằng tiếng Việt. Mỗi ý là một câu ngắn, bắt đầu bằng "- ".', 1),
  (p_user, 'Tóm tắt chi tiết',
   E'Tóm tắt bài báo bằng tiếng Việt, khoảng 6–8 ý, bắt đầu mỗi ý bằng "- ".\nGiữ lại các con số, mốc thời gian, tên người, tổ chức và trích dẫn quan trọng.', 2),
  (p_user, 'Dịch sang tiếng Việt',
   E'Dịch tiêu đề và nội dung bài báo sang tiếng Việt tự nhiên, dễ đọc.\nGiữ nguyên tên riêng (người, tổ chức, địa danh) theo cách viết thông dụng.\nDòng đầu là tiêu đề đã dịch, sau đó là nội dung.', 3),
  (p_user, 'Giải thích bối cảnh',
   E'Giải thích cho tôi bằng tiếng Việt, dễ hiểu, không quá 200 chữ:\n1. Sự việc này bắt nguồn từ đâu (các sự kiện trước đó).\n2. Các nhân vật, tổ chức chính là ai.\n3. Vì sao tin này quan trọng.', 4);
$$;
revoke execute on function public.add_default_skills(uuid) from public, anon, authenticated;

-- Người dùng mới có sẵn các kỹ năng mẫu; người dùng hiện có cũng được thêm.
create or replace function public.handle_new_profile_skills()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.add_default_skills(new.id);
  return new;
end;
$$;
create trigger on_profile_created_add_skills
  after insert on public.profiles
  for each row execute function public.handle_new_profile_skills();

select public.add_default_skills(p.id)
from public.profiles p
where not exists (select 1 from public.skills s where s.user_id = p.id);

-- ---------------------------------------------------------------------------
-- Kết quả xử lý AI. Lưu kèm tiêu đề/link để vẫn đọc được khi bài gốc đã bị dọn.
-- ---------------------------------------------------------------------------
create table public.ai_results (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  article_id     bigint,
  source_name    text,
  title          text not null,
  url            text not null,
  skill_id       uuid references public.skills (id) on delete set null,
  skill_name     text not null,
  output         text,
  status         text not null check (status in ('done', 'error')),
  error          text,
  model          text,
  input_tokens   integer,
  output_tokens  integer,
  cost_usd       numeric(12, 6),
  is_read        boolean not null default false,
  created_at     timestamptz not null default now()
);
create index ai_results_user_idx on public.ai_results (user_id, created_at desc);
create index ai_results_article_idx on public.ai_results (user_id, article_id);
alter table public.ai_results enable row level security;
create policy "ai_results: xem của mình" on public.ai_results
  for select to authenticated using (user_id = auth.uid());
create policy "ai_results: sửa của mình" on public.ai_results
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "ai_results: xóa của mình" on public.ai_results
  for delete to authenticated using (user_id = auth.uid());
grant select, delete on public.ai_results to authenticated;
grant update (is_read) on public.ai_results to authenticated;
grant all on public.ai_results to service_role;
grant all on all sequences in schema public to service_role;

-- Chi phí AI trong tháng này của người đang đăng nhập.
create or replace function public.ai_month_usage()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select jsonb_build_object(
    'runs', count(*) filter (where status = 'done'),
    'cost_usd', coalesce(sum(cost_usd), 0)
  )
  from public.ai_results
  where user_id = auth.uid() and created_at >= date_trunc('month', now());
$$;
grant execute on function public.ai_month_usage() to authenticated;
