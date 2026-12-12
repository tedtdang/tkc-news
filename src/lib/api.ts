import { FunctionsHttpError } from "@supabase/supabase-js";
import { supabase } from "./supabase";

export interface Source {
  id: string;
  name: string;
  url: string;
  topic: string | null;
  enabled: boolean;
  method: "auto" | "rss" | "sitemap" | "html";
  feed_url: string | null;
  last_scan_at: string | null;
  last_status: "ok" | "error" | null;
  last_error: string | null;
  last_found: number | null;
  site: string | null;
  section: string | null;
  created_at: string;
}

export interface SourceStat {
  source_id: string;
  total: number;
  last_24h: number;
  unread: number;
}

export interface FeedItem {
  source_id: string;
  article_id: number;
  first_seen_at: string;
  is_read: boolean;
  saved: boolean;
  source_name: string;
  topic: string | null;
  category: string | null;
  url: string;
  host: string;
  title: string;
  summary: string | null;
  image_url: string | null;
  published_at: string | null;
  ts: string;
}

export type ReadStatus = "all" | "saved";

export interface FeedFilters {
  q: string;
  source: string;
  topic: string;
  from: string; // yyyy-mm-dd
  to: string; // yyyy-mm-dd
  status: ReadStatus;
  media: boolean;
  category: string;
}

export const emptyFilters: FeedFilters = { q: "", source: "", topic: "", from: "", to: "", status: "all", media: false, category: "" };

export interface FeedStats {
  total: number;
  unread: number;
  saved: number;
  by_source: { source_id: string; name: string; total: number; unread: number }[];
}

export interface ScanReport {
  source_id: string;
  name: string;
  ok: boolean;
  found: number;
  added: number;
  method?: string;
  error?: string;
}

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

async function invoke<T>(name: string, body?: unknown, method: "POST" | "GET" = "POST"): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body: body as Record<string, unknown>, method });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const payload = await error.context.json().catch(() => null);
      throw new Error(payload?.error ?? error.message);
    }
    throw new Error(error.message);
  }
  return data as T;
}

function localDayStart(d: string, addDays = 0): string | null {
  if (!d) return null;
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y, m - 1, day + addDays).toISOString();
}

function feedArgs(f: FeedFilters) {
  return {
    p_q: f.q.trim() || null,
    p_source: f.source || null,
    p_topic: f.topic || null,
    p_from: localDayStart(f.from),
    p_to: localDayStart(f.to, 1),
    p_status: f.status,
    p_media: f.media,
    p_category: f.category || null,
  };
}

// ---------------------------------------------------------------- Tin tức
export async function listFeed(f: FeedFilters, offset: number, limit: number): Promise<FeedItem[]> {
  return check(
    await supabase
      .rpc("filtered_feed", feedArgs(f))
      .order("ts", { ascending: false })
      .order("article_id", { ascending: false })
      .range(offset, offset + limit - 1),
  ) as FeedItem[];
}

export async function feedStats(f: FeedFilters): Promise<FeedStats> {
  return check(await supabase.rpc("feed_stats", feedArgs(f))) as FeedStats;
}

export async function setSaved(item: Pick<FeedItem, "source_id" | "article_id">, saved: boolean) {
  check(
    await supabase.from("feed_items").update({ saved }).eq("source_id", item.source_id).eq("article_id", item.article_id),
  );
}

// ---------------------------------------------------------------- Kênh nguồn
export async function listSources(): Promise<Source[]> {
  return check(await supabase.from("sources").select("*").order("created_at")) as Source[];
}

export async function sourceStats(): Promise<Map<string, SourceStat>> {
  const rows = check(await supabase.rpc("source_stats")) as SourceStat[];
  return new Map(rows.map((r) => [r.source_id, r]));
}

export function cleanSourceUrl(raw: string): string | null {
  let s = raw.trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  try {
    const u = new URL(s);
    if (!u.hostname.includes(".")) return null;
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

export function isYouTubeUrl(url: string): boolean {
  try {
    return /(^|\.)(youtube\.com|youtu\.be)$/.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function defaultSourceName(url: string): string {
  try {
    if (isYouTubeUrl(url)) {
      // Tên tạm; lần quét đầu sẽ đổi thành tên kênh thật.
      const handle = new URL(url).pathname.match(/^\/(@[^/]+)/)?.[1];
      return handle ? `YouTube · ${decodeURIComponent(handle)}` : "YouTube";
    }
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export interface NewSource {
  url: string;
  name?: string;
  topic?: string;
  /** Kênh là một chuyên mục của trang báo. */
  section?: string | null;
  site?: string | null;
  feed_url?: string | null;
}

export async function addSources(rows: NewSource[]): Promise<Source[]> {
  const payload = rows.map((r) => ({
    url: r.url,
    name: r.name?.trim() || defaultSourceName(r.url),
    topic: r.topic?.trim() || null,
    section: r.section?.trim() || null,
    site: r.site ?? null,
    feed_url: r.feed_url ?? null,
    method: r.feed_url ? ("rss" as const) : ("auto" as const),
  }));
  const res = await supabase.from("sources").upsert(payload, { onConflict: "user_id,url", ignoreDuplicates: true }).select();
  return check(res) as Source[];
}

export async function updateSource(id: string, patch: Partial<Pick<Source, "name" | "topic" | "enabled">>) {
  check(await supabase.from("sources").update(patch).eq("id", id));
}

export async function deleteSource(id: string) {
  check(await supabase.from("sources").delete().eq("id", id));
}

export async function scan(sourceId?: string): Promise<{ scanned: number; added: number; reports: ScanReport[] }> {
  return invoke("scan", sourceId ? { source_id: sourceId } : {});
}

// ---------------------------------------------------------------- Tài khoản
export async function bootstrapStatus(): Promise<boolean> {
  const r = await invoke<{ needsSetup: boolean }>("bootstrap", undefined, "GET");
  return r.needsSetup;
}

export async function bootstrapAdmin(email: string, password: string) {
  await invoke("bootstrap", { email, password });
}

export interface AppUser {
  id: string;
  email: string;
  is_admin: boolean;
  created_at: string;
  last_sign_in_at: string | null;
}

export async function myProfile(): Promise<{ email: string; is_admin: boolean } | null> {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return null;
  const res = await supabase.from("profiles").select("email,is_admin").eq("id", u.user.id).maybeSingle();
  return check(res);
}

export const adminShared = {
  set: (p: { enabled?: boolean; provider?: Provider; model?: string; monthly_runs?: number | null }) => invoke("admin-users", { action: "shared_set", ...p }),
  usage: () => invoke<{ counts: Record<string, number> }>("admin-users", { action: "shared_usage" }).then((r) => r.counts),
};

export const adminUsers = {
  list: () => invoke<{ users: AppUser[] }>("admin-users", { action: "list" }).then((r) => r.users),
  create: (email: string) => invoke<{ email: string; password: string }>("admin-users", { action: "create", email }),
  reset: (user_id: string) => invoke<{ email: string; password: string }>("admin-users", { action: "reset", user_id }),
  remove: (user_id: string) => invoke("admin-users", { action: "delete", user_id }),
};

// ---------------------------------------------------------------- AI
export type Provider = "anthropic" | "google" | "deepseek" | "openrouter";

export const PROVIDERS: { id: Provider; name: string; company: string; keyHint: string; keyUrl: string; steps: string }[] = [
  { id: "anthropic", name: "Claude", company: "Anthropic", keyHint: "sk-ant-…", keyUrl: "https://platform.claude.com/settings/keys",
    steps: "Đăng ký ở platform.claude.com → Billing: nạp tiền → API Keys → Create Key." },
  { id: "google", name: "Gemini", company: "Google", keyHint: "AIza…", keyUrl: "https://aistudio.google.com/apikey",
    steps: "Đăng nhập Google ở aistudio.google.com → Get API key → Create API key. Có gói miễn phí giới hạn. Có key Gemini thì AI nghe được lời thoại video YouTube." },
  { id: "deepseek", name: "DeepSeek", company: "DeepSeek", keyHint: "sk-…", keyUrl: "https://platform.deepseek.com/api_keys",
    steps: "Đăng ký ở platform.deepseek.com → Top up: nạp tiền → API Keys → Create new API key." },
  { id: "openrouter", name: "OpenRouter", company: "nhiều hãng", keyHint: "sk-or-…", keyUrl: "https://openrouter.ai/settings/keys",
    steps: "Đăng ký ở openrouter.ai → Credits: nạp tiền → Keys → Create Key. Một key dùng được hàng trăm mô hình." },
];

export const providerName = (p: string | null | undefined) =>
  p === "webllm" ? "Trên máy (trình duyệt)" : p === "ollama" ? "Trên máy (Ollama)" : PROVIDERS.find((x) => x.id === p)?.name ?? p ?? "";

export interface ModelOption {
  id: string;
  name: string;
  price?: { input: number; output: number };
}

export interface AiSettings {
  /** Hãng AI qua API, hoặc "webllm" / "ollama" (AI chạy trên máy). */
  provider: Provider | "webllm" | "ollama";
  model: string;
  monthly_limit_usd: number | null;
  monthly_limit_runs: number | null;
}

export interface AiKey {
  provider: Provider;
  key_last4: string;
  key_saved_at: string;
}

export interface Skill {
  id: string;
  name: string;
  instructions: string;
  sort: number;
}

export interface AiResult {
  id: number;
  article_id: number | null;
  source_name: string | null;
  title: string;
  url: string;
  skill_id: string | null;
  skill_name: string;
  output: string | null;
  status: "done" | "error";
  error: string | null;
  provider: string | null;
  model: string | null;
  cost_usd: number | null;
  is_read: boolean;
  tags: string[];
  created_at: string;
}

/** Mặc định: AI chạy trong trình duyệt (người dùng tự tải mô hình về máy), không dùng key của ai. */
const DEFAULT_SETTINGS: AiSettings = { provider: "webllm", model: "Qwen3.5-4B-q4f16_1-MLC", monthly_limit_usd: null, monthly_limit_runs: null };

export interface SharedAi {
  provider: Provider;
  model: string | null;
  monthly_runs: number | null;
  enabled: boolean;
  is_owner: boolean;
}

export async function getSharedAi(): Promise<SharedAi | null> {
  return check(await supabase.from("shared_ai").select("*").maybeSingle()) as SharedAi | null;
}

export async function getAiSettings(): Promise<AiSettings> {
  const row = check(await supabase.from("ai_settings").select("provider,model,monthly_limit_usd,monthly_limit_runs").maybeSingle());
  if (row) return row as AiSettings;
  // Chưa tự chọn: mặc định theo key dùng chung nếu quản trị viên đang bật.
  const shared = await getSharedAi().catch(() => null);
  return shared?.enabled ? { ...DEFAULT_SETTINGS, provider: shared.provider, model: shared.model ?? "deepseek-chat" } : DEFAULT_SETTINGS;
}

export async function saveAiSettings(p: AiSettings) {
  const { data: u } = await supabase.auth.getUser();
  check(
    await supabase.from("ai_settings").upsert({ user_id: u.user!.id, ...p, updated_at: new Date().toISOString() }, { onConflict: "user_id" }),
  );
}

export async function listAiKeys(): Promise<AiKey[]> {
  return check(await supabase.from("ai_keys").select("provider,key_last4,key_saved_at").neq("provider", "youtube")) as AiKey[];
}

export const aiKey = {
  save: (provider: Provider, key: string) =>
    invoke<{ ok: true; last4: string; models: ModelOption[] }>("ai", { action: "set_key", provider, key }),
  remove: (provider: Provider) => invoke("ai", { action: "delete_key", provider }),
  models: (provider: Provider) => invoke<{ models: ModelOption[] }>("ai", { action: "models", provider }).then((r) => r.models),
};

export interface MonthUsage {
  runs: number;
  cost_usd: number;
  runs_without_cost: number;
  tokens: number;
}

export async function aiMonthUsage(): Promise<MonthUsage> {
  return check(await supabase.rpc("ai_month_usage")) as MonthUsage;
}

export async function runSkillOn(skillId: string, item: { source_id?: string | null; article_id: number }) {
  return invoke<{ result: AiResult | null; error?: string }>("ai", {
    action: "run",
    skill_id: skillId,
    source_id: item.source_id,
    article_id: item.article_id,
  });
}

export async function listSkills(): Promise<Skill[]> {
  return check(await supabase.from("skills").select("id,name,instructions,sort").order("sort").order("created_at")) as Skill[];
}

export async function saveSkill(s: { id?: string; name: string; instructions: string; sort?: number }) {
  if (s.id) check(await supabase.from("skills").update({ name: s.name, instructions: s.instructions }).eq("id", s.id));
  else check(await supabase.from("skills").insert({ name: s.name, instructions: s.instructions, sort: s.sort ?? 99 }));
}

export async function deleteSkill(id: string) {
  check(await supabase.from("skills").delete().eq("id", id));
}

export async function listResults(opts: { skillId: string; limit: number }): Promise<AiResult[]> {
  let q = supabase.from("ai_results").select("*").order("created_at", { ascending: false }).limit(opts.limit);
  if (opts.skillId) q = q.eq("skill_id", opts.skillId);
  return check(await q) as AiResult[];
}

export async function deleteResults(ids: number[]) {
  if (ids.length) check(await supabase.from("ai_results").delete().in("id", ids));
}

/** Các kỹ năng đã chạy cho mỗi bài (để hiện nhãn trên danh sách tin đã lưu). */
export async function resultSkillsByArticle(articleIds: number[]): Promise<Map<number, string[]>> {
  const map = new Map<number, string[]>();
  if (!articleIds.length) return map;
  const rows = check(
    await supabase.from("ai_results").select("article_id,skill_name").eq("status", "done").in("article_id", articleIds),
  ) as { article_id: number; skill_name: string }[];
  for (const r of rows) map.set(r.article_id, [...new Set([...(map.get(r.article_id) ?? []), r.skill_name])]);
  return map;
}

export async function setSavedMany(items: Pick<FeedItem, "source_id" | "article_id">[], saved: boolean) {
  await Promise.all(items.map((it) => setSaved(it, saved)));
}

/** Lưu thứ tự kỹ năng theo danh sách id (từ trên xuống). */
export async function reorderSkills(ids: string[]) {
  const results = await Promise.all(ids.map((id, i) => supabase.from("skills").update({ sort: i + 1 }).eq("id", id)));
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(failed.error.message);
}

// ---------------------------------------------------------------- Nhóm tin
export interface NewsGroup {
  id: string;
  name: string;
  note: string | null;
  created_at: string;
  item_count: number;
  last_activity: string;
  sort: number | null;
}

export interface GroupItem {
  group_id: string;
  article_id: number;
  source_name: string | null;
  title: string;
  url: string;
  published_at: string | null;
  added_at: string;
  sort: number | null;
  /** Nội dung người dùng tự sửa cho tin trong nhóm này. */
  content: string | null;
  edited_at: string | null;
}

/** Thông tin tối thiểu của một tin để đưa vào nhóm. */
export interface GroupableNews {
  article_id: number;
  source_name: string | null;
  title: string;
  url: string;
  published_at?: string | null;
}

export async function listGroups(): Promise<NewsGroup[]> {
  return check(
    await supabase.from("my_groups").select("*").order("sort", { ascending: true, nullsFirst: true }).order("last_activity", { ascending: false }),
  ) as NewsGroup[];
}

export async function createGroup(name: string): Promise<NewsGroup> {
  const res = await supabase.from("news_groups").insert({ name: name.trim() }).select().single();
  if (res.error) {
    if (res.error.code === "23505") throw new Error(`Đã có nhóm tên “${name.trim()}”.`);
    throw new Error(res.error.message);
  }
  return { ...(res.data as NewsGroup), item_count: 0, last_activity: res.data.created_at, sort: res.data.sort ?? null };
}

export async function renameGroup(id: string, name: string) {
  const res = await supabase.from("news_groups").update({ name: name.trim(), updated_at: new Date().toISOString() }).eq("id", id);
  if (res.error?.code === "23505") throw new Error(`Đã có nhóm tên “${name.trim()}”.`);
  check(res);
}

export async function updateGroupNote(id: string, note: string) {
  check(await supabase.from("news_groups").update({ note: note.trim() || null, updated_at: new Date().toISOString() }).eq("id", id));
}

export async function deleteGroup(id: string) {
  check(await supabase.from("news_groups").delete().eq("id", id));
}

/**
 * Thêm tin vào nhóm theo tên: có nhóm cùng tên thì dùng, chưa có thì tạo mới. Trả về số tin mới thêm.
 * removeFromFeed: bản trong nhóm được giữ lại, còn tin gốc thì xóa khỏi Tin tức (và mục Tin đã lưu).
 */
export async function addToGroupByName(
  name: string,
  items: GroupableNews[],
  opts: { removeFromFeed?: boolean } = {},
): Promise<{ group: string; added: number; removed: number }> {
  const clean = name.trim();
  if (!clean) throw new Error("Hãy nhập tên nhóm.");
  const existing = (await listGroups()).find((g) => g.name.trim().toLowerCase() === clean.toLowerCase());
  const group = existing ?? (await createGroup(clean));
  const rows = items.map((it) => ({
    group_id: group.id,
    article_id: it.article_id,
    source_name: it.source_name,
    title: it.title,
    url: it.url,
    published_at: it.published_at ?? null,
  }));
  const res = await supabase
    .from("news_group_items")
    .upsert(rows, { onConflict: "group_id,article_id", ignoreDuplicates: true })
    .select("article_id");
  const inserted = check(res) as { article_id: number }[];
  await supabase.from("news_groups").update({ updated_at: new Date().toISOString() }).eq("id", group.id);
  let removed = 0;
  if (opts.removeFromFeed && items.length) {
    const del = await supabase
      .from("feed_items")
      .delete()
      .in("article_id", [...new Set(items.map((i) => i.article_id))])
      .select("article_id");
    removed = new Set((check(del) as { article_id: number }[]).map((r) => r.article_id)).size;
  }
  return { group: group.name, added: inserted.length, removed };
}

export async function listGroupItems(groupId: string): Promise<GroupItem[]> {
  return check(
    await supabase.from("news_group_items").select("*").eq("group_id", groupId).order("sort", { ascending: true }).order("added_at", { ascending: true }),
  ) as GroupItem[];
}

export async function removeFromGroup(groupId: string, articleIds: number[]) {
  if (articleIds.length) check(await supabase.from("news_group_items").delete().eq("group_id", groupId).in("article_id", articleIds));
}

/** Tên các nhóm chứa mỗi bài (để hiện nhãn trên thẻ tin). */
export async function groupNamesByArticle(articleIds: number[]): Promise<Map<number, string[]>> {
  const map = new Map<number, string[]>();
  if (!articleIds.length) return map;
  const rows = check(
    await supabase.from("news_group_items").select("article_id, news_groups(name)").in("article_id", articleIds),
  ) as unknown as { article_id: number; news_groups: { name: string } | null }[];
  for (const r of rows) if (r.news_groups) map.set(r.article_id, [...(map.get(r.article_id) ?? []), r.news_groups.name]);
  return map;
}

/** Kết quả AI (đã xong) của các bài, nhóm theo bài. */
export async function resultsByArticle(articleIds: number[]): Promise<Map<number, AiResult[]>> {
  const map = new Map<number, AiResult[]>();
  if (!articleIds.length) return map;
  const rows = check(
    await supabase.from("ai_results").select("*").eq("status", "done").in("article_id", articleIds).order("created_at", { ascending: false }),
  ) as AiResult[];
  for (const r of rows) if (r.article_id != null) map.set(r.article_id, [...(map.get(r.article_id) ?? []), r]);
  return map;
}

// ---------------------------------------------------------------- Chuyên mục
export interface SectionOption {
  name: string;
  url: string;
  feed_url: string | null;
}

export async function listSections(url: string): Promise<{ site: string; sections: SectionOption[] }> {
  return invoke("scan", { action: "sections", url });
}

export async function feedCategories(): Promise<{ category: string; total: number }[]> {
  return check(await supabase.rpc("feed_categories")) as { category: string; total: number }[];
}

// ---------------------------------------------------------------- Dán tin từ ngoài
export function isManualUrl(url: string | null | undefined): boolean {
  return !url || url.startsWith("manual://");
}

export async function importManualNews(
  items: { title: string; body: string; url: string }[],
  sourceName: string,
  topic: string,
  mode: "processed" | "saved",
): Promise<number> {
  const r = check(
    await supabase.rpc("import_manual_news", {
      p_items: items.map((i) => ({ title: i.title.trim(), body: i.body.trim(), url: i.url.trim() })),
      p_source_name: sourceName.trim() || "Nhập tay",
      p_topic: topic.trim() || null,
      p_mode: mode,
    }),
  ) as { imported: number };
  return r.imported;
}

/** Lưu thứ tự các nhóm (id từ trên xuống). */
export async function reorderGroups(ids: string[]) {
  check(await supabase.rpc("reorder_groups", { p_ids: ids }));
}

/** Lưu thứ tự tin trong nhóm (mã bài từ trên xuống). */
export async function reorderGroupItems(groupId: string, articleIds: number[]) {
  check(await supabase.rpc("reorder_group_items", { p_group: groupId, p_article_ids: articleIds }));
}

/** Chuyển tin sang nhóm khác theo tên: có thì dùng, chưa có thì tạo. */
export async function moveToGroupByName(fromId: string, name: string, articleIds: number[]): Promise<{ group: string; moved: number }> {
  const clean = name.trim();
  if (!clean) throw new Error("Hãy nhập tên nhóm.");
  const existing = (await listGroups()).find((g) => g.name.trim().toLowerCase() === clean.toLowerCase());
  if (existing?.id === fromId) throw new Error("Tin đang ở nhóm này rồi.");
  const group = existing ?? (await createGroup(clean));
  const moved = check(await supabase.rpc("move_group_items", { p_from: fromId, p_to: group.id, p_article_ids: articleIds })) as number;
  return { group: group.name, moved };
}

// ---------------------------------------------------------------- AI chạy trên máy người dùng
export interface LocalPrepared {
  system: string;
  prompt: string;
  note: string;
  skill_name: string;
  title: string;
  /** Nội dung dài được chia phần: đây là phần thứ `part` (từ 0) trên tổng `parts`. */
  part?: number;
  parts?: number;
}

/** Máy chủ chuẩn bị đề bài (nội dung bài + hướng dẫn kỹ năng) để AI trên máy chạy. */
export function prepareLocal(skillId: string, item: { source_id?: string | null; article_id: number }, maxChars: number, part = 0) {
  return invoke<LocalPrepared>("ai", { action: "prepare", skill_id: skillId, source_id: item.source_id, article_id: item.article_id, max_chars: maxChars, part });
}

/** Đề bài để AI trên máy gộp kết quả các phần lại. */
export function prepareMerge(skillId: string, articleId: number, outputs: string[]) {
  return invoke<{ system: string; prompt: string }>("ai", { action: "prepare_merge", skill_id: skillId, article_id: articleId, outputs });
}

/** Lưu kết quả do AI trên máy tạo ra vào thẻ Kết quả. */
export function saveLocal(p: {
  skillId: string;
  articleId: number;
  engine: "webllm" | "ollama";
  model: string;
  output?: string;
  error?: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
}) {
  return invoke<{ result: AiResult }>("ai", {
    action: "save_local",
    skill_id: p.skillId,
    article_id: p.articleId,
    engine: p.engine,
    model: p.model,
    output: p.output,
    error: p.error,
    input_tokens: p.inputTokens ?? null,
    output_tokens: p.outputTokens ?? null,
  });
}

// ---------------------------------------------------------------- Copy kênh từ tài khoản khác
export interface SharedSource {
  id: string;
  owner_email: string;
  name: string;
  url: string;
  topic: string | null;
  section: string | null;
  method: string;
  already: boolean;
}

export async function listSharedSources(): Promise<SharedSource[]> {
  return check(await supabase.rpc("list_shared_sources")) as SharedSource[];
}

/** Copy kênh về danh sách của mình; trả về mã các kênh mới (kênh đã có thì bỏ qua). */
export async function copySources(ids: string[]): Promise<string[]> {
  const rows = check(await supabase.rpc("copy_sources", { p_ids: ids })) as (string | { copy_sources: string })[];
  return rows.map((r) => (typeof r === "string" ? r : r.copy_sources));
}

/** Sửa tiêu đề và nội dung của một tin trong nhóm (không đổi bài gốc hay kết quả AI). */
export async function editGroupItem(groupId: string, articleId: number, p: { title: string; content: string }) {
  check(
    await supabase
      .from("news_group_items")
      .update({ title: p.title.trim().slice(0, 300) || "(không tiêu đề)", content: p.content.trim() || null, edited_at: new Date().toISOString() })
      .eq("group_id", groupId)
      .eq("article_id", articleId),
  );
}

// ---------------------------------------------------------------- Lời thoại video

export interface VideoItem {
  article_id: number;
  added_at: string;
  url: string;
  title: string;
  summary: string | null;
  image_url: string | null;
  published_at: string | null;
  transcript: string | null;
  /** captions = phụ đề YouTube, gemini = AI nghe video, manual = tự dán */
  transcript_source: "captions" | "gemini" | "manual" | null;
  /** Video do lịch tự động lấy về (9:45 sáng/tối giờ Texas). */
  auto: boolean;
  transcript_error: string | null;
  channel_name: string | null;
  /** Link Google Docs nếu lời thoại đã được lưu lên Drive. */
  drive_url: string | null;
  drive_saved_at: string | null;
}

export async function listVideos(): Promise<VideoItem[]> {
  return check(await supabase.from("my_videos").select("*").order("added_at", { ascending: false })) as VideoItem[];
}

export function addVideo(url: string) {
  return invoke<{ article_id: number; title: string }>("ai", { action: "video_add", url });
}

export function fetchTranscript(articleId: number) {
  return invoke<{ transcript?: string; source?: VideoItem["transcript_source"]; error?: string }>("ai", { action: "video_transcript", article_id: articleId });
}

/** Tự dán lời thoại (null = bỏ lời thoại tự dán). */
export async function setOwnTranscript(articleId: number, text: string | null) {
  check(await supabase.from("video_items").update({ transcript: text?.trim() || null }).eq("article_id", articleId));
}

export async function markVideoOnDrive(articleId: number, url: string) {
  check(await supabase.from("video_items").update({ drive_url: url, drive_saved_at: new Date().toISOString() }).eq("article_id", articleId));
}

export async function removeVideo(articleId: number) {
  check(await supabase.from("video_items").delete().eq("article_id", articleId));
}

/** Kết quả AI của các video, mới nhất trước. */
export async function resultsForArticles(ids: number[]): Promise<AiResult[]> {
  if (!ids.length) return [];
  return check(await supabase.from("ai_results").select("*").in("article_id", ids).order("created_at", { ascending: false })) as AiResult[];
}

// ---------------------------------------------------------------- Bình luận YouTube

export interface YtComment {
  id: string;
  video_id: string;
  video_title: string;
  author: string;
  author_url: string | null;
  author_channel_id: string | null;
  text: string;
  likes: number;
  published_at: string;
  is_reply: boolean;
}

export interface YtCommentsResult {
  channel: { id: string; title: string };
  mode: "channel" | "videos";
  note?: string;
  videos_checked: number;
  videos_no_comments: number;
  comments: YtComment[];
  truncated: boolean;
  units_used: number;
}

/** 4 ký tự cuối của API key YouTube đã lưu, hoặc null nếu chưa có. */
export async function youtubeKeyLast4(): Promise<string | null> {
  const r = check(await supabase.from("ai_keys").select("key_last4").eq("provider", "youtube").maybeSingle()) as { key_last4: string } | null;
  return r?.key_last4 ?? null;
}

export function setYoutubeKey(key: string) {
  return invoke<{ ok: true; last4: string }>("youtube", { action: "set_key", key });
}

export function deleteYoutubeKey() {
  return invoke<{ ok: true }>("youtube", { action: "delete_key" });
}

export function channelComments(channel: string, hours: number, maxVideos: number, mode: "channel" | "videos" = "channel") {
  return invoke<YtCommentsResult>("youtube", { action: "comments", channel, hours, max_videos: maxVideos, mode });
}

// ---------------------------------------------------------------- Kênh YouTube đã lưu (thẻ Lời thoại)

export interface SavedChannel {
  id: string;
  name: string;
  url: string;
  video_count: number;
  created_at: string;
}

export async function listSavedChannels(): Promise<SavedChannel[]> {
  return check(await supabase.from("yt_channels").select("id,name,url,video_count,created_at").order("name")) as SavedChannel[];
}

export async function saveChannel(name: string, url: string, videoCount = 1): Promise<void> {
  check(await supabase.from("yt_channels").upsert({ name, url, video_count: videoCount }, { onConflict: "user_id,url" }));
}

export async function updateSavedChannel(id: string, patch: Partial<Pick<SavedChannel, "name" | "video_count">>) {
  check(await supabase.from("yt_channels").update(patch).eq("id", id));
}

export async function deleteSavedChannel(id: string) {
  check(await supabase.from("yt_channels").delete().eq("id", id));
}

export interface LatestVideos {
  channel: { id: string | null; title: string };
  videos: { url: string; title: string; published_at: string | null }[];
  via: "api" | "rss";
  capped?: boolean;
}

export function latestVideos(channel: string, count: number) {
  return invoke<LatestVideos>("youtube", { action: "latest_videos", channel, count });
}

// ---------------------------------------------------------------- Thư viện bài học

/** Kết quả AI của một kỹ năng (mặc định: mọi kỹ năng), có thể lọc theo từ khóa và nhãn. */
export async function listLibrary(opts: { skillName: string; tag: string; query: string; limit: number }): Promise<AiResult[]> {
  let q = supabase.from("ai_results").select("*").eq("status", "done").order("created_at", { ascending: false }).limit(opts.limit);
  if (opts.skillName) q = q.eq("skill_name", opts.skillName);
  if (opts.tag) q = q.contains("tags", [opts.tag]);
  const words = opts.query.trim().replace(/[%_,()]/g, " ").split(/\s+/).filter(Boolean);
  for (const w of words) q = q.or(`title.ilike.%${w}%,output.ilike.%${w}%`);
  return check(await q) as AiResult[];
}

/** Mọi nhãn đang dùng, kèm số lần dùng. */
export async function libraryTags(): Promise<{ tag: string; n: number }[]> {
  const rows = check(await supabase.from("ai_results").select("tags").neq("tags", "{}").limit(5000)) as { tags: string[] }[];
  const m = new Map<string, number>();
  for (const r of rows) for (const t of r.tags) m.set(t, (m.get(t) ?? 0) + 1);
  return [...m.entries()].map(([tag, n]) => ({ tag, n })).sort((a, b) => a.tag.localeCompare(b.tag, "vi"));
}

export async function setResultTags(id: number, tags: string[]) {
  const clean = [...new Set(tags.map((t) => t.trim().replace(/\s+/g, " ")).filter(Boolean))].slice(0, 20);
  check(await supabase.from("ai_results").update({ tags: clean }).eq("id", id));
  return clean;
}

// ---------------------------------------------------------------- Google Drive

export async function googleClientId(): Promise<string | null> {
  const r = check(await supabase.from("app_settings").select("google_client_id").eq("id", 1).maybeSingle()) as { google_client_id: string | null } | null;
  return r?.google_client_id ?? null;
}

export async function setGoogleClientId(id: string) {
  check(await supabase.rpc("set_google_client_id", { p_id: id }));
}
