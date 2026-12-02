-- Key AI dùng chung: quản trị viên cho các tài khoản khác dùng key DeepSeek của mình.
-- Tài khoản chưa tự cài key cho hãng đó sẽ dùng key chung, có giới hạn số lần chạy mỗi tháng.

create table public.app_settings (
  id                   integer primary key default 1 check (id = 1),
  shared_provider      text not null default 'deepseek' check (shared_provider in ('anthropic', 'google', 'deepseek', 'openrouter')),
  shared_owner         uuid references public.profiles (id) on delete set null,  -- null = tắt key chung
  shared_model         text,
  shared_monthly_runs  integer check (shared_monthly_runs is null or shared_monthly_runs >= 0),
  updated_at           timestamptz not null default now()
);
alter table public.app_settings enable row level security;
create policy "app_settings: mọi người đã đăng nhập được xem" on public.app_settings
  for select to authenticated using (true);
revoke all on public.app_settings from anon, authenticated;
grant select (id, shared_provider, shared_model, shared_monthly_runs, updated_at) on public.app_settings to authenticated;
grant all on public.app_settings to service_role;

-- Cho biết key chung có đang bật không (không lộ ai là chủ key).
create or replace view public.shared_ai
with (security_invoker = false)
as
select shared_provider as provider, shared_model as model, shared_monthly_runs as monthly_runs,
       (shared_owner is not null) as enabled,
       (shared_owner = auth.uid()) as is_owner
from public.app_settings where id = 1;
grant select on public.shared_ai to authenticated;

alter table public.ai_results add column key_source text check (key_source in ('own', 'shared'));

-- Bật ngay: key DeepSeek của quản trị viên, mô hình quản trị viên đang dùng, 100 lần/tháng mỗi tài khoản.
insert into public.app_settings (id, shared_provider, shared_owner, shared_model, shared_monthly_runs)
select 1, 'deepseek', p.id,
       coalesce((select s.model from public.ai_settings s where s.user_id = p.id and s.provider = 'deepseek'), 'deepseek-chat'),
       100
from public.profiles p
where p.is_admin and exists (select 1 from public.ai_keys k where k.user_id = p.id and k.provider = 'deepseek')
on conflict (id) do nothing;
insert into public.app_settings (id) values (1) on conflict (id) do nothing;
