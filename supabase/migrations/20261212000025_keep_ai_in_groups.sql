-- Xóa kết quả AI ở thẻ Kết quả thì chữ AI viết vẫn được giữ trong các nhóm có tin đó:
-- chép vào news_group_items.content (nếu chưa có sẵn trong đó) trước khi xóa.
create or replace function public.keep_ai_output_in_groups()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status = 'done' and old.article_id is not null and coalesce(old.output, '') <> '' then
    update public.news_group_items gi
       set content = left(
             case
               when gi.content is null or gi.content = '' then old.output
               else gi.content || E'\n\n— ' || old.skill_name || E' —\n' || old.output
             end, 50000)
     where gi.user_id = old.user_id
       and gi.article_id = old.article_id
       and (gi.content is null or position(old.output in gi.content) = 0);
  end if;
  return old;
end;
$$;
revoke execute on function public.keep_ai_output_in_groups() from public, anon, authenticated;

drop trigger if exists ai_results_keep_in_groups on public.ai_results;
create trigger ai_results_keep_in_groups
  before delete on public.ai_results
  for each row execute function public.keep_ai_output_in_groups();
