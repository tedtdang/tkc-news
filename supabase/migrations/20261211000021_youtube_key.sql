-- API key YouTube Data (để lấy bình luận kênh YouTube) cất chung chỗ với các API key AI, trong Vault.
alter table public.ai_keys drop constraint ai_keys_provider_check;
alter table public.ai_keys add constraint ai_keys_provider_check
  check (provider in ('anthropic', 'google', 'deepseek', 'openrouter', 'youtube'));
