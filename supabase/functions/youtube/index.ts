// Bình luận kênh YouTube (qua YouTube Data API v3, bằng API key của chính người dùng):
//   set_key    – kiểm tra rồi cất API key YouTube vào Vault
//   delete_key – xóa API key YouTube
//   comments   – lấy bình luận N giờ gần nhất của một kênh
import { adminClient, callerUser, corsHeaders, json } from "../_shared/http.ts";
import { checkKey, fetchChannelComments, makeGetter, parseChannelInput, YtError } from "../_shared/ytcomments.ts";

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

      default:
        return json({ error: "Thao tác không hợp lệ" }, 400);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return json({ error: msg }, e instanceof YtError ? 400 : 500);
  }
});
