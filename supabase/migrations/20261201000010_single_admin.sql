-- Chỉ tài khoản đầu tiên là quản trị viên, và luôn chỉ có tối đa một quản trị viên.
create unique index if not exists profiles_single_admin_idx on public.profiles ((true)) where is_admin;

-- Không ai (ngoài máy chủ) được đổi cờ quản trị viên, kể cả khi sau này có ai lỡ cấp quyền sửa bảng.
create or replace function public.protect_admin_flag()
returns trigger
language plpgsql
as $$
begin
  if new.is_admin is distinct from old.is_admin and current_user not in ('postgres', 'supabase_admin', 'service_role') then
    raise exception 'Không được đổi quyền quản trị viên';
  end if;
  return new;
end;
$$;
drop trigger if exists protect_admin_flag on public.profiles;
create trigger protect_admin_flag before update on public.profiles
  for each row execute function public.protect_admin_flag();

-- Bỏ các quyền Supabase cấp sẵn mà app không dùng (xóa sạch bảng, tạo trigger, khóa ngoại).
revoke truncate, trigger, references on all tables in schema public from anon, authenticated;
