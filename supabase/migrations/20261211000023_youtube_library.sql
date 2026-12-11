-- Thẻ YouTube: tự quét video mới 2 lần/ngày, thư viện bài học (nhãn), lưu Google Drive.

-- 1. Video tự lấy theo lịch + hàng chờ lấy lời thoại.
alter table public.video_items
  add column auto             boolean not null default false,
  add column channel_id       uuid references public.yt_channels (id) on delete set null,
  add column transcript_tries integer not null default 0,
  add column transcript_error text;
create index video_items_pending_idx on public.video_items (added_at) where transcript is null;

alter table public.yt_channels add column last_auto_at timestamptz;

drop view if exists public.my_videos;
create view public.my_videos with (security_invoker = true) as
select v.article_id, v.added_at, v.auto, v.transcript_error,
       c.name as channel_name,
       a.url, a.title, a.summary, a.image_url, a.published_at, a.host,
       coalesce(v.transcript, a.transcript) as transcript,
       case when v.transcript is not null then 'manual' else a.transcript_source end as transcript_source
from public.video_items v
join public.articles a on a.id = v.article_id
left join public.yt_channels c on c.id = v.channel_id
where v.user_id = auth.uid();
grant select on public.my_videos to authenticated;

-- 2. Nhãn chủ đề cho kết quả AI (thư viện bài học).
alter table public.ai_results add column tags text[] not null default '{}';
grant update (is_read, tags) on public.ai_results to authenticated;
create index ai_results_tags_idx on public.ai_results using gin (tags);

-- 3. Google Drive: mã OAuth Client ID (không phải bí mật) do quản trị viên nhập.
alter table public.app_settings add column google_client_id text;
grant select (id, shared_provider, shared_model, shared_monthly_runs, updated_at, google_client_id) on public.app_settings to authenticated;

create or replace function public.set_google_client_id(p_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Chỉ quản trị viên được đổi cài đặt này.';
  end if;
  update public.app_settings set google_client_id = nullif(trim(p_id), ''), updated_at = now() where id = 1;
end;
$$;
revoke execute on function public.set_google_client_id(text) from public, anon;
grant execute on function public.set_google_client_id(text) to authenticated;

-- 4. Lịch: quét video mới lúc 9:45 sáng và 9:45 tối giờ Texas (America/Chicago).
--    pg_cron chạy theo giờ UTC nên gọi ở cả 2 mốc giờ mùa hè/mùa đông; hàm tự bỏ qua mốc không đúng 9:45 giờ Texas.
select cron.unschedule(jobname) from cron.job where jobname in ('tkc-yt-scan', 'tkc-yt-transcripts');
select cron.schedule(
  'tkc-yt-scan',
  '45 2,3,14,15 * * *',
  $$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/youtube',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body    := '{"action": "cron_scan"}'::jsonb,
    timeout_milliseconds := 140000
  );
  $$
);
-- Lấy lời thoại cho video mới (vài video mỗi lần, để không quá thời gian chạy). Không có video chờ thì không làm gì.
select cron.schedule(
  'tkc-yt-transcripts',
  '*/10 * * * *',
  $$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/youtube',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body    := '{"action": "cron_transcripts"}'::jsonb,
    timeout_milliseconds := 140000
  )
  where exists (
    select 1 from public.video_items v join public.articles a on a.id = v.article_id
    where v.transcript is null and a.transcript is null and v.transcript_tries < 3
      and v.added_at > now() - interval '3 days'
  );
  $$
);
