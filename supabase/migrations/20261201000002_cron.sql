-- Quét tin tự động mỗi 30 phút và dọn tin cũ mỗi ngày.
-- Cần 2 secret trong Vault (scripts/setup.mjs tự tạo):
--   project_url  = https://<project-ref>.supabase.co
--   cron_secret  = chuỗi ngẫu nhiên, trùng với secret CRON_SECRET của Edge Function "scan"

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.unschedule(jobname) from cron.job where jobname in ('tkc-scan', 'tkc-cleanup');

select cron.schedule(
  'tkc-scan',
  '*/30 * * * *',
  $$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/scan',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body    := '{"all": true}'::jsonb,
    timeout_milliseconds := 140000
  );
  $$
);

select cron.schedule('tkc-cleanup', '17 3 * * *', $$ select public.cleanup_old_items(60); $$);
