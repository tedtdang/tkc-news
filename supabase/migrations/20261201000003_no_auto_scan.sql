-- Bỏ quét tự động: chỉ quét khi người dùng bấm nút "Quét".
-- Giữ lại việc dọn tin cũ mỗi đêm.
select cron.unschedule(jobname) from cron.job where jobname = 'tkc-scan';
