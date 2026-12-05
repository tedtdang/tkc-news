-- AI chạy trên máy người dùng: trong trình duyệt (WebLLM) hoặc qua Ollama.
alter table public.ai_settings drop constraint if exists ai_settings_provider_check;
alter table public.ai_settings add constraint ai_settings_provider_check
  check (provider in ('anthropic', 'google', 'deepseek', 'openrouter', 'webllm', 'ollama'));
alter table public.ai_results drop constraint if exists ai_results_key_source_check;
alter table public.ai_results add constraint ai_results_key_source_check
  check (key_source in ('own', 'shared', 'local'));
