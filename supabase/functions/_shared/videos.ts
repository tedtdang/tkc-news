// Thêm video YouTube vào thẻ Lời thoại của một người (dùng chung cho nút "Thêm video" và lịch tự quét).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { videoIdOf } from "./youtube.ts";

/** Tìm hoặc tạo bài (articles) cho một video. Không có tên video thì hỏi oEmbed (công khai, không cần key). */
export async function ensureVideoArticle(
  admin: SupabaseClient,
  rawUrl: string,
  known: { title?: string | null; channel?: string | null; published_at?: string | null } = {},
): Promise<{ id: number; title: string } | null> {
  const id = videoIdOf(rawUrl);
  if (!id) return null;
  const url = `https://www.youtube.com/watch?v=${id}`;
  const { data: found } = await admin.from("articles").select("id,title").eq("url", url).maybeSingle();
  if (found) return found as { id: number; title: string };
  let title = known.title ?? null;
  let channel = known.channel ?? null;
  if (!title) {
    try {
      const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`);
      if (r.ok) {
        const o = await r.json();
        title = o.title ? String(o.title) : null;
        channel = channel ?? (o.author_name ? String(o.author_name) : null);
      }
    } catch { /* giữ link làm tiêu đề */ }
  }
  const ins = await admin.from("articles").upsert({
    url,
    host: "youtube.com",
    title: (title ?? url).slice(0, 500),
    summary: channel ? `Kênh: ${channel.slice(0, 200)}` : null,
    image_url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    published_at: known.published_at ?? null,
  }, { onConflict: "url" }).select("id,title").single();
  if (ins.error) throw new Error(ins.error.message);
  return ins.data as { id: number; title: string };
}
