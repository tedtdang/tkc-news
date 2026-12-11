-- Ghi nhớ lời thoại video nào đã lưu lên Google Drive (link file Google Docs).
alter table public.video_items add column if not exists drive_url text;
alter table public.video_items add column if not exists drive_saved_at timestamptz;

drop view if exists public.my_videos;
create view public.my_videos with (security_invoker = true) as
select v.article_id, v.added_at, v.auto, v.transcript_error, v.drive_url, v.drive_saved_at,
       c.name as channel_name,
       a.url, a.title, a.summary, a.image_url, a.published_at, a.host,
       coalesce(v.transcript, a.transcript) as transcript,
       case when v.transcript is not null then 'manual' else a.transcript_source end as transcript_source
from public.video_items v
join public.articles a on a.id = v.article_id
left join public.yt_channels c on c.id = v.channel_id
where v.user_id = auth.uid();
grant select on public.my_videos to authenticated;
