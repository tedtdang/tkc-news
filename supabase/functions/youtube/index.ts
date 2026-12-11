// Bình luận kênh YouTube (qua YouTube Data API v3, bằng API key của chính người dùng):
//   set_key    – kiểm tra rồi cất API key YouTube vào Vault
//   delete_key – xóa API key YouTube
//   comments   – lấy bình luận N giờ gần nhất của một kênh
//   latest_videos – N video mới nhất của một kênh (có key thì dùng YouTube API, không thì đọc RSS của kênh)
import { adminClient, callerUser, corsHeaders, json } from "../_shared/http.ts";
import { checkKey, fetchChannelComments, fetchLatestVideos, makeGetter, parseChannelInput, YtError } from "../_shared/ytcomments.ts";
import { collectSource } from "../_shared/collect.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const admin = adminClient();
  const user = await callerUser(req, admin);
  if (!user) return json({ error: "Chưa đăng nhập" }, 401);
  const body = await req.json().catch(() => ({}));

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
        const { data: key } = await admin.rpc("ai_get_key", { p_user: user.id, p_provider: "youtube" });
        if (!key) return json({ error: "Bạn chưa cài API key YouTube." }, 400);
        const hours = Math.max(1, Math.min(24 * 30, Number(body.hours) || 24));
        const maxVideos = Math.max(1, Math.min(50, Number(body.max_videos) || 20));
        const result = await fetchChannelComments(makeGetter(key as string), query, { hours, maxVideos });
        return json(result);
      }

      case "latest_videos": {
        const query = parseChannelInput(String(body.channel ?? ""));
        if (!query) return json({ error: "Không hiểu link kênh. Dán link trang kênh (VD: https://www.youtube.com/@tenkenh)." }, 400);
        const count = Math.max(1, Math.min(50, Math.round(Number(body.count) || 1)));
        const { data: key } = await admin.rpc("ai_get_key", { p_user: user.id, p_provider: "youtube" });
        if (key) {
          const r = await fetchLatestVideos(makeGetter(key as string), query, count);
          return json({
            channel: r.channel,
            videos: r.videos.map((v) => ({ url: `https://www.youtube.com/watch?v=${v.id}`, title: v.title, published_at: v.published_at })),
            via: "api",
          });
        }
        // Không có API key YouTube: đọc RSS của kênh (tối đa 15 video mới nhất).
        if (query.kind === "video" || query.kind === "username") {
          return json({ error: "Với link dạng này cần API key YouTube (thẻ Bình luận). Hoặc dán link trang kênh dạng youtube.com/@tenkenh." }, 400);
        }
        const url = query.kind === "id"
          ? `https://www.youtube.com/feeds/videos.xml?channel_id=${query.value}`
          : `https://www.youtube.com/${query.value}`;
        const r = await collectSource({ url, method: "auto", feed_url: null });
        const videos = [...r.items]
          .sort((a, b) => (b.published_at ?? "").localeCompare(a.published_at ?? ""))
          .slice(0, Math.min(count, 15))
          .map((i) => ({ url: i.url, title: i.title, published_at: i.published_at }));
        return json({ channel: { id: null, title: r.title ?? query.value }, videos, via: "rss", capped: count > 15 });
      }

      default:
        return json({ error: "Thao tác không hợp lệ" }, 400);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return json({ error: msg }, e instanceof YtError ? 400 : 500);
  }
});
