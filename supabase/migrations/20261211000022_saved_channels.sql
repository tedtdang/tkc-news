-- Kênh YouTube người dùng lưu lại ở thẻ YouTube → Lời thoại, để lấy nhanh N video mới nhất.
create table public.yt_channels (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name        text not null check (length(name) between 1 and 200),
  url         text not null check (length(url) between 1 and 500),
  video_count integer not null default 1 check (video_count between 1 and 50),
  created_at  timestamptz not null default now(),
  unique (user_id, url)
);
alter table public.yt_channels enable row level security;
create policy "yt_channels: chỉ chủ sở hữu" on public.yt_channels
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.yt_channels to authenticated;
grant all on public.yt_channels to service_role;
