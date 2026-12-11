-- Thẻ "Lời thoại": danh sách video YouTube của từng người để lấy lời thoại và trích bài học.
create table public.video_items (
  user_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  article_id  bigint not null references public.articles (id) on delete cascade,
  -- Lời thoại do người dùng tự dán (khi không lấy tự động được). Ưu tiên hơn lời thoại tự lấy.
  transcript  text,
  added_at    timestamptz not null default now(),
  primary key (user_id, article_id)
);
create index video_items_user_added_idx on public.video_items (user_id, added_at desc);
alter table public.video_items enable row level security;
create policy "video_items: chỉ chủ sở hữu" on public.video_items
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.video_items to authenticated;
grant all on public.video_items to service_role;

create or replace view public.my_videos with (security_invoker = true) as
select v.article_id, v.added_at,
       a.url, a.title, a.summary, a.image_url, a.published_at, a.host,
       coalesce(v.transcript, a.transcript) as transcript,
       case when v.transcript is not null then 'manual' else a.transcript_source end as transcript_source
from public.video_items v
join public.articles a on a.id = v.article_id
where v.user_id = auth.uid();
grant select on public.my_videos to authenticated;

-- Dọn tin cũ: giữ cả bài đang nằm trong thẻ Lời thoại.
create or replace function public.cleanup_old_items(p_days integer default 15)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.feed_items
  where not saved and first_seen_at < now() - make_interval(days => p_days);
  delete from public.articles a
  where not exists (select 1 from public.feed_items f where f.article_id = a.id)
    and not exists (select 1 from public.ai_results r where r.article_id = a.id)
    and not exists (select 1 from public.news_group_items g where g.article_id = a.id)
    and not exists (select 1 from public.video_items v where v.article_id = a.id);
$$;
revoke execute on function public.cleanup_old_items(integer) from public, anon, authenticated;

-- Kỹ năng mẫu mới: trích bài học cuộc sống từ lời thoại video.
create or replace function public.lessons_skill_text()
returns text
language sql
immutable
as $$
  select E'Đây là lời thoại một video. Hãy trích ra những BÀI HỌC CUỘC SỐNG trong đó, để tôi dùng làm chất liệu viết sách hoặc làm video.\n'
    || E'Viết bằng tiếng Việt. Với mỗi bài học (khoảng 3–10 bài, tùy độ dài video), trình bày đúng như sau:\n'
    || E'Bài học 1: <tên bài học ngắn gọn, dễ nhớ>\n'
    || E'- Ý chính: <bài học rút ra, 1–2 câu>\n'
    || E'- Câu chuyện / ví dụ trong video: <tóm tắt tình huống, nhân vật, chi tiết minh họa>\n'
    || E'- Câu nói đáng giá: "<trích gần nguyên văn từ lời thoại, dịch sang tiếng Việt nếu video nói tiếng khác>"\n'
    || E'- Áp dụng: <người đọc/người xem có thể làm gì từ hôm nay>\n'
    || E'- Gợi ý dùng: <hợp làm chương sách, đoạn mở đầu, hay video ngắn; góc kể chuyện nên chọn>\n'
    || E'Chỉ dùng những gì có trong lời thoại, không bịa thêm câu chuyện hay số liệu. Bỏ qua phần quảng cáo, chào hỏi, kêu gọi đăng ký kênh.\n'
    || E'Cuối cùng thêm một dòng "Chủ đề chung:" nêu sợi chỉ xuyên suốt nối các bài học.';
$$;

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
   E'Giải thích cho tôi bằng tiếng Việt, dễ hiểu, không quá 200 chữ:\n1. Sự việc này bắt nguồn từ đâu (các sự kiện trước đó).\n2. Các nhân vật, tổ chức chính là ai.\n3. Vì sao tin này quan trọng.', 4),
  (p_user, 'Bài học cuộc sống', public.lessons_skill_text(), 5);
$$;
revoke execute on function public.add_default_skills(uuid) from public, anon, authenticated;

-- Người dùng hiện có: thêm kỹ năng này vào cuối danh sách (nếu chưa có).
insert into public.skills (user_id, name, instructions, sort)
select p.id, 'Bài học cuộc sống', public.lessons_skill_text(),
       coalesce((select max(s.sort) from public.skills s where s.user_id = p.id), 0) + 1
from public.profiles p
where not exists (select 1 from public.skills s where s.user_id = p.id and s.name = 'Bài học cuộc sống');
