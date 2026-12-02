// Quét tin cho các kênh nguồn.
// - Người dùng gọi (có token đăng nhập): quét các kênh của người đó, hoặc một kênh nếu gửi source_id.
// - Lịch tự động gọi (header x-cron-secret): quét tất cả kênh đang bật của mọi người.
// Cùng một trang báo được nhiều người theo dõi thì chỉ tải một lần.
import { collectSource, listSections, type Method } from "../_shared/collect.ts";
import { hostOf } from "../_shared/parse.ts";

/** Kênh còn mang tên tạm (tên miền, hoặc "YouTube…") thì đổi sang tên thật trong RSS. */
function betterName(current: string, url: string, title: string | null | undefined): string | null {
  if (!title) return null;
  if (/^YouTube( ·|$)/.test(current)) return `YouTube · ${title}`;
  if (current === hostOf(url)) return hostOf(url) === "rss.app" || hostOf(url) === "fetchrss.com" ? `Facebook · ${title}` : null;
  return null;
}
import { adminClient, callerUser, corsHeaders, json } from "../_shared/http.ts";

interface SourceRow {
  id: string;
  user_id: string;
  name: string;
  url: string;
  method: Method;
  feed_url: string | null;
  section: string | null;
}

interface ScanReport {
  source_id: string;
  name: string;
  ok: boolean;
  found: number;
  added: number;
  method?: string;
  error?: string;
}

const CONCURRENCY = 4;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const admin = adminClient();
  const body = await req.json().catch(() => ({}));

  // Dò chuyên mục của một trang báo (người dùng đã đăng nhập).
  if (body.action === "sections") {
    const user = await callerUser(req, admin);
    if (!user) return json({ error: "Chưa đăng nhập" }, 401);
    try {
      const url = new URL(String(body.url ?? ""));
      if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("bad");
      return json(await listSections(url.toString()));
    } catch (e) {
      const msg = e instanceof Error && e.message !== "bad" && !e.message.startsWith("Invalid URL") ? e.message : "Đường link không hợp lệ.";
      return json({ error: msg }, 400);
    }
  }
  const cronSecret = Deno.env.get("CRON_SECRET");
  const isCron = !!cronSecret && req.headers.get("x-cron-secret") === cronSecret;

  // Kênh "nhập tay" (manual://) chỉ chứa tin dán từ ngoài, không quét.
  let query = admin.from("sources").select("id,user_id,name,url,method,feed_url,section").not("url", "like", "manual://%");
  if (isCron) {
    query = query.eq("enabled", true);
  } else {
    const user = await callerUser(req, admin);
    if (!user) return json({ error: "Chưa đăng nhập" }, 401);
    query = query.eq("user_id", user.id);
    if (typeof body.source_id === "string") query = query.eq("id", body.source_id);
    else query = query.eq("enabled", true);
  }
  const { data: sources, error } = await query;
  if (error) return json({ error: error.message }, 500);

  // Gom các kênh trùng đường link để chỉ tải một lần.
  const groups = new Map<string, SourceRow[]>();
  for (const s of (sources ?? []) as SourceRow[]) {
    const key = s.url.trim().toLowerCase().replace(/\/+$/, "");
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }

  const reports: ScanReport[] = [];
  const queue = [...groups.values()];
  async function worker() {
    for (let g = queue.shift(); g; g = queue.shift()) reports.push(...(await scanGroup(admin, g)));
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));

  return json({
    scanned: reports.length,
    added: reports.reduce((n, r) => n + r.added, 0),
    reports,
  });
});

// deno-lint-ignore no-explicit-any
async function scanGroup(admin: any, group: SourceRow[]): Promise<ScanReport[]> {
  const lead = group.find((s) => s.feed_url) ?? group[0];
  const now = new Date().toISOString();
  try {
    const result = await collectSource({ url: lead.url, method: lead.method, feed_url: lead.feed_url, section: !!lead.section });

    const rows = result.items.map((it) => ({
      url: it.url,
      host: hostOf(it.url),
      title: it.title,
      summary: it.summary,
      image_url: it.image_url,
      published_at: it.published_at,
      category: it.category ?? null,
    }));
    const idByUrl = new Map<string, number>();
    if (rows.length) {
      const up = await admin.from("articles").upsert(rows, { onConflict: "url", ignoreDuplicates: true });
      if (up.error) throw new Error(up.error.message);
      const sel = await admin.from("articles").select("id,url").in("url", rows.map((r) => r.url));
      if (sel.error) throw new Error(sel.error.message);
      for (const a of sel.data ?? []) idByUrl.set(a.url, a.id);
    }

    const reports: ScanReport[] = [];
    for (const s of group) {
      const links = [...idByUrl.values()].map((article_id) => ({ source_id: s.id, article_id, user_id: s.user_id }));
      let added = 0;
      if (links.length) {
        const ins = await admin
          .from("feed_items")
          .upsert(links, { onConflict: "source_id,article_id", ignoreDuplicates: true })
          .select("article_id");
        if (ins.error) throw new Error(ins.error.message);
        added = ins.data?.length ?? 0;
      }
      await admin.from("sources").update({
        // Kênh YouTube / rss.app: đổi tên tạm thành tên thật của kênh.
        ...(betterName(s.name, s.url, result.title) ? { name: betterName(s.name, s.url, result.title)! } : {}),
        method: result.method,
        feed_url: result.feed_url,
        last_scan_at: now,
        last_status: "ok",
        last_error: null,
        last_found: result.items.length,
      }).eq("id", s.id);
      reports.push({ source_id: s.id, name: s.name, ok: true, found: result.items.length, added, method: result.method });
    }
    return reports;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await admin.from("sources").update({ last_scan_at: now, last_status: "error", last_error: msg.slice(0, 300) })
      .in("id", group.map((s) => s.id));
    return group.map((s) => ({ source_id: s.id, name: s.name, ok: false, found: 0, added: 0, error: msg }));
  }
}
