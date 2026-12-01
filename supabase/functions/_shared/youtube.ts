// Lấy lời thoại (phụ đề / transcript) của video YouTube để đưa cho AI tóm tắt.
// Đọc phụ đề có sẵn trên trang xem video (như một trình duyệt bình thường).
// YouTube thường từ chối máy chủ trung tâm dữ liệu; khi đó phần AI dùng Gemini để nghe video.
import type { Fetcher } from "./collect.ts";

export interface CaptionTrack {
  baseUrl: string;
  languageCode: string;
  kind?: string; // "asr" = phụ đề tự động
  name?: string;
}

export interface Transcript {
  text: string;
  language: string;
  auto: boolean;
  truncated: boolean;
}

const MAX_CHARS = 60000;

export function videoIdOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname === "youtu.be") return u.pathname.slice(1).split("/")[0] || null;
    if (u.pathname === "/watch") return u.searchParams.get("v");
    const m = u.pathname.match(/^\/(shorts|live|embed)\/([\w-]{6,})/);
    return m ? m[2] : null;
  } catch {
    return null;
  }
}

/** Đọc danh sách phụ đề từ JSON player (ytInitialPlayerResponse hoặc kết quả API player). */
// deno-lint-ignore no-explicit-any
export function tracksFromPlayer(player: any): CaptionTrack[] {
  const list = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  // deno-lint-ignore no-explicit-any
  return list.map((t: any) => ({
    baseUrl: String(t.baseUrl ?? ""),
    languageCode: String(t.languageCode ?? ""),
    kind: t.kind,
    name: t.name?.simpleText ?? t.name?.runs?.[0]?.text,
  })).filter((t: CaptionTrack) => t.baseUrl);
}

/** Lấy JSON player nhúng trong trang xem video. */
// deno-lint-ignore no-explicit-any
export function playerFromWatchPage(html: string): any | null {
  const start = html.indexOf("ytInitialPlayerResponse = ");
  if (start < 0) return null;
  const from = start + "ytInitialPlayerResponse = ".length;
  // Tìm dấu } đóng khớp với { mở đầu.
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      try {
        return JSON.parse(html.slice(from, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Ưu tiên phụ đề do người làm (không phải tự động), tiếng Việt rồi tiếng Anh. */
export function pickTrack(tracks: CaptionTrack[]): CaptionTrack | null {
  if (!tracks.length) return null;
  const score = (t: CaptionTrack) =>
    (t.kind === "asr" ? 0 : 10) + (t.languageCode.startsWith("vi") ? 5 : t.languageCode.startsWith("en") ? 3 : 0);
  return [...tracks].sort((a, b) => score(b) - score(a))[0];
}

/** Ghép lời thoại từ phụ đề dạng json3 hoặc XML. */
export function textFromCaptions(body: string): string {
  const trimmed = body.trim();
  let parts: string[] = [];
  if (trimmed.startsWith("{")) {
    try {
      const j = JSON.parse(trimmed);
      // deno-lint-ignore no-explicit-any
      parts = (j.events ?? []).map((e: any) => (e.segs ?? []).map((s: any) => s.utf8 ?? "").join(""));
    } catch {
      return "";
    }
  } else {
    parts = [...trimmed.matchAll(/<(?:text|p)\b[^>]*>([\s\S]*?)<\/(?:text|p)>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""));
  }
  const decode = (s: string) =>
    s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
  return parts
    .map((p) => decode(decode(p)).replace(/\s+/g, " ").trim())
    .filter((p) => p && !/^\[(music|âm nhạc|applause|vỗ tay)\]$/i.test(p))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchTrack(fetcher: Fetcher, track: CaptionTrack): Promise<string> {
  const url = track.baseUrl.replace(/&fmt=[^&]*/, "") + "&fmt=json3";
  const r = await fetcher(url).catch(() => null);
  if (!r || r.status < 200 || r.status >= 300 || !r.body.trim()) return "";
  return textFromCaptions(r.body);
}

export async function getTranscript(videoUrl: string, fetcher: Fetcher): Promise<Transcript | null> {
  const id = videoIdOf(videoUrl);
  if (!id) return null;
  const page = await fetcher(`https://www.youtube.com/watch?v=${id}&hl=vi`).catch(() => null);
  if (!page || page.status !== 200) return null;
  const track = pickTrack(tracksFromPlayer(playerFromWatchPage(page.body)));
  if (!track) return null;
  let text = await fetchTrack(fetcher, track);
  if (text.length < 50) return null;
  const truncated = text.length > MAX_CHARS;
  if (truncated) text = text.slice(0, MAX_CHARS).replace(/\s+\S*$/, "");
  return { text, language: track.languageCode, auto: track.kind === "asr", truncated };
}
