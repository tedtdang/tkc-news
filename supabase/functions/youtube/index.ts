// YouTube (bằng API key YouTube Data của chính người dùng):
//   set_key / delete_key – cất / xóa API key YouTube (Vault)
//   comments             – bình luận N giờ gần nhất của một kênh (toàn kênh, hoặc N video mới nhất)
//   latest_videos        – N video mới nhất của một kênh (có key thì dùng YouTube API, không thì đọc RSS)
// Lịch tự động (header x-cron-secret):
//   cron_scan        – 9:45 sáng và 9:45 tối giờ Texas: lấy video mới của mọi kênh đã lưu vào thẻ Lời thoại
//   cron_transcripts – lấy lời thoại cho các video vừa được thêm (vài video mỗi lần)
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { adminClient, callerUser, corsHeaders, json } from "../_shared/http.ts";
import {
  checkKey,
  fetchChannelComments,
  fetchChannelCommentsAll,
  fetchLatestVideos,
  makeGetter,
  parseChannelInput,
  type ChannelQuery,
  YtError,
} from "../_shared/ytcomments.ts";
import { collectSource } from "../_shared/collect.ts";
import { ensureVideoArticle } from "../_shared/videos.ts";
import { obtainTranscript } from "../_shared/transcript.ts";

type Video = { url: string; title: string; published_at: string | null };

async function userKey(admin: SupabaseClient, userId: string, provider: string): Promise<string | null> {
  const { data } = await admin.rpc("ai_get_key", { p_user: userId, p_provider: provider });
  return (data as string | null) ?? null;
}

/** Key Gemini để nghe video: của chính người đó, hoặc key chung nếu quản trị viên đang bật key chung của Gemini. */
async function geminiKeyFor(admin: SupabaseClient, userId: string): Promise<string | null> {
  const own = await userKey(admin, userId, "google");
  if (own) return own;
  const { data: s } = await admin.from("app_settings").select("shared_provider,shared_owner").eq("id", 1).maybeSingle();
  if (s?.shared_owner && s.shared_provider === "google") return await userKey(admin, s.shared_owner, "google");
  return null;
}

async function latestFor(admin: SupabaseClient, userId: string, query: ChannelQuery, count: number) {
  const key = await userKey(admin, userId, "youtube");
  if (key) {
    const r = await fetchLatestVideos(makeGetter(key), query, count);
    return {
      channel: r.channel as { id: string | null; title: string },
      videos: r.videos.map((v) => ({ url: `https://www.youtube.com/watch?v=${v.id}`, title: v.title, published_at: v.published_at })) as Video[],
      via: "api" as const,
      capped: false,
    };
  }
  // Không có API key YouTube: đọc RSS của kênh (tối đa 15 video mới nhất).
  if (query.kind === "video" || query.kind === "username") {
    throw new YtError("Với link dạng này cần API key YouTube (mục Bình luận). Hoặc dán link trang kênh dạng youtube.com/@tenkenh.");
  }
  const url = query.kind === "id" ? `https://www.youtube.com/feeds/videos.xml?channel_id=${query.value}` : `https://www.youtube.com/${query.value}`;
  const r = await collectSource({ url, method: "auto", feed_url: null });
  const videos = [...r.items]
    .sort((a, b) => (b.published_at ?? "").localeCompare(a.published_at ?? ""))
    .slice(0, Math.min(count, 15))
    .map((i) => ({ url: i.url, title: i.title, published_at: i.published_at }));
  return { channel: { id: null, title: r.title ?? query.value }, videos, via: "rss" as const, capped: count > 15 };
}

/** Giờ hiện tại ở Texas (America/Chicago), tự tính giờ mùa hè/mùa đông. */
function texasTime(d = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? NaN);
  return { hour: get("hour"), minute: get("minute") };
}

async function cronScan(admin: SupabaseClient, force: boolean) {
  const { hour, minute } = texasTime();
  if (!force && !((hour === 9 || hour === 21) && minute >= 40 && minute <= 55)) {
    return { skipped: `Giờ Texas đang là ${hour}:${String(minute).padStart(2, "0")}, không phải 9:45.` };
  }
  const started = Date.now();
  const { data: channels } = await admin.from("yt_channels").select("id,user_id,name,url,video_count").order("last_auto_at", { ascending: true, nullsFirst: true });
  let added = 0;
  const errors: string[] = [];
  for (const ch of channels ?? []) {
    if (Date.now() - started > 110_000) break; // phần còn lại chạy ở lần sau
    try {
      const q = parseChannelInput(ch.url);
      if (!q) throw new Error("link kênh không hợp lệ");
      const r = await latestFor(admin, ch.user_id, q, ch.video_count);
      for (const v of r.videos) {
        const art = await ensureVideoArticle(admin, v.url, { title: v.title, channel: ch.name, published_at: v.published_at });
        if (!art) continue;
        const { data: ins } = await admin.from("video_items")
          .upsert({ user_id: ch.user_id, article_id: art.id, auto: true, channel_id: ch.id }, { onConflict: "user_id,article_id", ignoreDuplicates: true })
          .select("article_id");
        added += ins?.length ?? 0;
      }
      await admin.from("yt_channels").update({ last_auto_at: new Date().toISOString() }).eq("id", ch.id);
    } catch (e) {
      errors.push(`${ch.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { channels: channels?.length ?? 0, added, errors };
}

async function cronTranscripts(admin: SupabaseClient) {
  const started = Date.now();
  const since = new Date(Date.now() - 3 * 86400_000).toISOString();
  const { data: rows, error } = await admin.from("video_items")
    .select("user_id, article_id, transcript_tries, articles!inner(url, transcript, transcript_source)")
    .is("transcript", null).is("articles.transcript", null).lt("transcript_tries", 3).gt("added_at", since)
    .order("added_at", { ascending: true }).limit(5);
  if (error) throw new Error(error.message);
  let done = 0;
  for (const row of rows ?? []) {
    if (Date.now() - started > 90_000) break;
    // deno-lint-ignore no-explicit-any
    const art = (row as any).articles;
    // Bài này có thể vừa có lời thoại nhờ người khác cùng theo dõi kênh.
    const { data: fresh } = await admin.from("articles").select("transcript").eq("id", row.article_id).maybeSingle();
    if (fresh?.transcript) continue;
    const gKey = await geminiKeyFor(admin, row.user_id);
    const t = await obtainTranscript(admin, row.article_id, art, gKey);
    if (t.transcript) {
      done++;
      await admin.from("video_items").update({ transcript_error: null }).eq("user_id", row.user_id).eq("article_id", row.article_id);
      continue;
    }
    const msg = t.error
      ? `Không lấy được lời thoại: ${t.error}`
      : "YouTube chặn lấy phụ đề và chưa có API key Gemini nên chưa tự lấy được lời thoại. Bấm “Lấy lời thoại” sau khi cài key Gemini, hoặc “Dán lời thoại”.";
    await admin.from("video_items").update({
      transcript_tries: gKey ? row.transcript_tries + 1 : 3, // không có key thì thử lại cũng vô ích
      transcript_error: msg.slice(0, 500),
    }).eq("user_id", row.user_id).eq("article_id", row.article_id);
  }
  return { pending: rows?.length ?? 0, done };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const admin = adminClient();
  const body = await req.json().catch(() => ({}));

  // Lịch tự động.
  const cronSecret = Deno.env.get("CRON_SECRET");
  if (cronSecret && req.headers.get("x-cron-secret") === cronSecret) {
    try {
      if (body.action === "cron_scan") return json(await cronScan(admin, !!body.force));
      if (body.action === "cron_transcripts") return json(await cronTranscripts(admin));
      return json({ error: "Thao tác không hợp lệ" }, 400);
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : String(e) }, 500);
    }
  }

  const user = await callerUser(req, admin);
  if (!user) return json({ error: "Chưa đăng nhập" }, 401);

  try {
    switch (body.action) {
      case "set_key": {
        const key = String(body.key ?? "").trim();
        if (!/^AIza[\w-]{30,}$/.test(key)) return json({ error: "API key YouTube thường bắt đầu bằng “AIza…”. Kiểm tra lại." }, 400);
        await checkKey(makeGetter(key));
        const { error } = await admin.rpc("ai_set_key", { p_user: user.id, p_provider: "youtube", p_key: key });
        if (error) throw new Error(error.message);
        return json({ ok: true, last4: key.slice(-4) });
      }

      case "delete_key": {
        const { error } = await admin.rpc("ai_delete_key", { p_user: user.id, p_provider: "youtube" });
        if (error) throw new Error(error.message);
        return json({ ok: true });
      }

      case "comments": {
        const query = parseChannelInput(String(body.channel ?? ""));
        if (!query) return json({ error: "Không hiểu link kênh. Dán link trang kênh (VD: https://www.youtube.com/@tenkenh) hoặc link một video của kênh." }, 400);
        const key = await userKey(admin, user.id, "youtube");
        if (!key) return json({ error: "Bạn chưa cài API key YouTube." }, 400);
        const hours = Math.max(1, Math.min(24 * 30, Number(body.hours) || 24));
        const maxVideos = Math.max(1, Math.min(50, Number(body.max_videos) || 20));
        const get = makeGetter(key);
        if (body.mode !== "videos") {
          try {
            return json(await fetchChannelCommentsAll(get, query, { hours }));
          } catch (e) {
            if (!(e instanceof YtError && e.fallback)) throw e;
            // YouTube không cho quét toàn kênh: quét 50 video mới nhất thay thế.
            const r = await fetchChannelComments(get, query, { hours, maxVideos: 50 });
            return json({ ...r, note: `YouTube không cho quét toàn kênh (${e.message}), nên đã quét 50 video mới nhất.` });
          }
        }
        return json(await fetchChannelComments(get, query, { hours, maxVideos }));
      }

      case "latest_videos": {
        const query = parseChannelInput(String(body.channel ?? ""));
        if (!query) return json({ error: "Không hiểu link kênh. Dán link trang kênh (VD: https://www.youtube.com/@tenkenh)." }, 400);
        const count = Math.max(1, Math.min(50, Math.round(Number(body.count) || 1)));
        return json(await latestFor(admin, user.id, query, count));
      }

      default:
        return json({ error: "Thao tác không hợp lệ" }, 400);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return json({ error: msg }, e instanceof YtError ? 400 : 500);
  }
});
