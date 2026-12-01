-- Nhiều hãng AI: Claude (Anthropic), Google Gemini, DeepSeek, OpenRouter.
-- Mỗi người có thể cài một key cho mỗi hãng, và chọn hãng + mô hình để chạy kỹ năng.

-- ---------------------------------------------------------------------------
-- Key theo từng hãng (giá trị key nằm trong Vault)
-- ---------------------------------------------------------------------------
create table public.ai_keys (
  user_id        uuid not null references public.profiles (id) on delete cascade,
  provider       text not null check (provider in ('anthropic', 'google', 'deepseek', 'openrouter')),
  key_secret_id  uuid not null,
  key_last4      text not null,
  key_saved_at   timestamptz not null default now(),
  primary key (user_id, provider)
);
alter table public.ai_keys enable row level security;
create policy "ai_keys: xem của mình" on public.ai_keys
  for select to authenticated using (user_id = auth.uid());
revoke all on public.ai_keys from anon, authenticated;
grant select (user_id, provider, key_last4, key_saved_at) on public.ai_keys to authenticated;
grant all on public.ai_keys to service_role;

-- Chuyển key Claude đã lưu sang bảng mới.
insert into public.ai_keys (user_id, provider, key_secret_id, key_last4, key_saved_at)
select user_id, 'anthropic', key_secret_id, key_last4, coalesce(key_saved_at, now())
from public.ai_settings
where key_secret_id is not null
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Cài đặt: hãng + mô hình đang dùng, giới hạn theo tháng
-- ---------------------------------------------------------------------------
alter table public.ai_settings drop constraint if exists ai_settings_model_check;
alter table public.ai_settings
  add column provider text not null default 'anthropic'
    check (provider in ('anthropic', 'google', 'deepseek', 'openrouter')),
  add column monthly_limit_runs integer check (monthly_limit_runs is null or monthly_limit_runs >= 0),
  add constraint ai_settings_model_len check (length(model) between 1 and 200);
alter table public.ai_settings drop column key_secret_id, drop column key_last4, drop column key_saved_at;
grant insert (user_id, provider, model, monthly_limit_usd, monthly_limit_runs) on public.ai_settings to authenticated;
grant update (provider, model, monthly_limit_usd, monthly_limit_runs, updated_at) on public.ai_settings to authenticated;

alter table public.ai_results add column provider text;
update public.ai_results set provider = 'anthropic' where provider is null and model like 'claude-%';

-- ---------------------------------------------------------------------------
-- Hàm đọc/ghi key theo hãng – chỉ máy chủ (service_role) được gọi
-- ---------------------------------------------------------------------------
drop function if exists public.ai_set_key(uuid, text);
drop function if exists public.ai_get_key(uuid);
drop function if exists public.ai_delete_key(uuid);

create or replace function public.ai_set_key(p_user uuid, p_provider text, p_key text)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  sid uuid;
begin
  select key_secret_id into sid from public.ai_keys where user_id = p_user and provider = p_provider;
  if sid is not null and exists (select 1 from vault.secrets where id = sid) then
    perform vault.update_secret(sid, p_key);
  else
    sid := vault.create_secret(p_key, 'tkc_ai_' || p_provider || '_' || p_user::text || '_' || extract(epoch from clock_timestamp())::bigint::text);
  end if;
  insert into public.ai_keys (user_id, provider, key_secret_id, key_last4, key_saved_at)
  values (p_user, p_provider, sid, right(p_key, 4), now())
  on conflict (user_id, provider) do update
    set key_secret_id = excluded.key_secret_id, key_last4 = excluded.key_last4, key_saved_at = excluded.key_saved_at;
end;
$$;

create or replace function public.ai_get_key(p_user uuid, p_provider text)
returns text
language sql
stable
security definer
set search_path = public, vault
as $$
  select d.decrypted_secret
  from public.ai_keys k
  join vault.decrypted_secrets d on d.id = k.key_secret_id
  where k.user_id = p_user and k.provider = p_provider;
$$;

create or replace function public.ai_delete_key(p_user uuid, p_provider text)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  sid uuid;
begin
  delete from public.ai_keys where user_id = p_user and provider = p_provider returning key_secret_id into sid;
  if sid is not null then
    delete from vault.secrets where id = sid;
  end if;
end;
$$;

revoke execute on function public.ai_set_key(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.ai_get_key(uuid, text) from public, anon, authenticated;
revoke execute on function public.ai_delete_key(uuid, text) from public, anon, authenticated;
grant execute on function public.ai_set_key(uuid, text, text) to service_role;
grant execute on function public.ai_get_key(uuid, text) to service_role;
grant execute on function public.ai_delete_key(uuid, text) to service_role;

-- Khi xóa tài khoản: xóa luôn các key trong Vault.
create or replace function public.cleanup_user_vault_keys()
returns trigger
language plpgsql
security definer
set search_path = public, vault
as $$
begin
  delete from vault.secrets where id = old.key_secret_id;
  return old;
end;
$$;
create trigger on_ai_key_deleted
  after delete on public.ai_keys
  for each row execute function public.cleanup_user_vault_keys();

-- Mức dùng tháng này: số lần chạy, chi phí ước tính (chỉ tính được với một số hãng), token.
create or replace function public.ai_month_usage()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select jsonb_build_object(
    'runs', count(*) filter (where status = 'done'),
    'cost_usd', coalesce(sum(cost_usd), 0),
    'runs_without_cost', count(*) filter (where status = 'done' and cost_usd is null),
    'tokens', coalesce(sum(coalesce(input_tokens, 0) + coalesce(output_tokens, 0)), 0)
  )
  from public.ai_results
  where user_id = auth.uid() and created_at >= date_trunc('month', now());
$$;
