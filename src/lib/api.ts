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
  url: string;
  host: string;
  title: string;
  summary: string | null;
  image_url: string | null;
  published_at: string | null;
  ts: string;
}

export type ReadStatus = "all" | "unread" | "read" | "saved";

export interface FeedFilters {
  q: string;
  source: string;
  topic: string;
  from: string; // yyyy-mm-dd
  to: string; // yyyy-mm-dd
  status: ReadStatus;
  media: boolean;
}

export const emptyFilters: FeedFilters = { q: "", source: "", topic: "", from: "", to: "", status: "all", media: false };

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

export async function markFilteredRead(f: FeedFilters): Promise<number> {
  return check(await supabase.rpc("mark_filtered_read", feedArgs(f))) as number;
}

export async function setRead(item: Pick<FeedItem, "source_id" | "article_id">, read: boolean) {
  check(
    await supabase
      .from("feed_items")
      .update({ is_read: read, read_at: read ? new Date().toISOString() : null })
      .eq("source_id", item.source_id)
      .eq("article_id", item.article_id),
  );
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

export function defaultSourceName(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export async function addSources(rows: { url: string; name?: string; topic?: string }[]): Promise<Source[]> {
  const payload = rows.map((r) => ({
    url: r.url,
    name: r.name?.trim() || defaultSourceName(r.url),
    topic: r.topic?.trim() || null,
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

export const adminUsers = {
  list: () => invoke<{ users: AppUser[] }>("admin-users", { action: "list" }).then((r) => r.users),
  create: (email: string) => invoke<{ email: string; password: string }>("admin-users", { action: "create", email }),
  reset: (user_id: string) => invoke<{ email: string; password: string }>("admin-users", { action: "reset", user_id }),
  remove: (user_id: string) => invoke("admin-users", { action: "delete", user_id }),
};

// ---------------------------------------------------------------- AI
export const AI_MODELS = [
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", note: "Chất lượng cao nhất", price: "4 / 20 USD mỗi 1 triệu token (vào / ra)" },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", note: "Cân bằng giữa chất lượng và giá", price: "2 / 10 USD mỗi 1 triệu token" },
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", note: "Rẻ và nhanh nhất", price: "0,10 / 0,50 USD mỗi 1 triệu token" },
] as const;
export type AiModel = (typeof AI_MODELS)[number]["id"];

export interface AiSettings {
  key_last4: string | null;
  key_saved_at: string | null;
  model: AiModel;
  monthly_limit_usd: number | null;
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
  model: string | null;
  cost_usd: number | null;
  is_read: boolean;
  created_at: string;
}

export async function getAiSettings(): Promise<AiSettings> {
  const row = check(await supabase.from("ai_settings").select("key_last4,key_saved_at,model,monthly_limit_usd").maybeSingle());
  return (row as AiSettings | null) ?? { key_last4: null, key_saved_at: null, model: "claude-opus-5-5", monthly_limit_usd: null };
}

export async function saveAiPrefs(p: { model: AiModel; monthly_limit_usd: number | null }) {
  const { data: u } = await supabase.auth.getUser();
  check(
    await supabase
      .from("ai_settings")
      .upsert({ user_id: u.user!.id, ...p, updated_at: new Date().toISOString() }, { onConflict: "user_id" }),
  );
}

export const aiKey = {
  save: (key: string) => invoke<{ ok: true; last4: string }>("ai", { action: "set_key", key }),
  remove: () => invoke("ai", { action: "delete_key" }),
};

export async function aiMonthUsage(): Promise<{ runs: number; cost_usd: number }> {
  return check(await supabase.rpc("ai_month_usage")) as { runs: number; cost_usd: number };
}

export async function runSkillOn(skillId: string, item: Pick<FeedItem, "source_id" | "article_id">) {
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

export async function listResults(opts: { status: "all" | "unread" | "read"; skillId: string; limit: number }): Promise<AiResult[]> {
  let q = supabase.from("ai_results").select("*").order("created_at", { ascending: false }).limit(opts.limit);
  if (opts.status === "unread") q = q.eq("is_read", false);
  if (opts.status === "read") q = q.eq("is_read", true);
  if (opts.skillId) q = q.eq("skill_id", opts.skillId);
  return check(await q) as AiResult[];
}

export async function unreadResultCount(): Promise<number> {
  const { count, error } = await supabase.from("ai_results").select("id", { count: "exact", head: true }).eq("is_read", false);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export async function setResultsRead(ids: number[], read: boolean) {
  if (ids.length) check(await supabase.from("ai_results").update({ is_read: read }).in("id", ids));
}

export async function deleteResults(ids: number[]) {
  if (ids.length) check(await supabase.from("ai_results").delete().in("id", ids));
}

export async function deleteReadResults(): Promise<void> {
  check(await supabase.from("ai_results").delete().eq("is_read", true));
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
