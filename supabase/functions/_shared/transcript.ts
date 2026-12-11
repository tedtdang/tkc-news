// Lời thoại video YouTube: đã có sẵn thì dùng; chưa có thì lấy phụ đề YouTube,
// nếu bị chặn thì nhờ Gemini nghe video (cần API key Gemini). Lưu lại để lần sau không phải lấy lại.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { defaultFetcher } from "./collect.ts";
import { geminiTranscribe, listModels, pickGeminiForVideo, SkillError } from "./providers.ts";
import { getTranscript } from "./youtube.ts";

export interface TranscriptArticle {
  url: string;
  transcript?: string | null;
  transcript_source?: string | null;
}

export async function obtainTranscript(
  admin: SupabaseClient,
  articleId: number,
  art: TranscriptArticle,
  geminiKey: string | null,
  geminiModel: string | null = null,
): Promise<{ transcript: string | null; source: string | null; error: string }> {
  let transcript: string | null = art.transcript ?? null;
  let source: string | null = art.transcript_source ?? null;
  let error = "";
  if (!transcript) {
    const cap = await getTranscript(art.url, defaultFetcher).catch(() => null);
    if (cap) {
      transcript = cap.text;
      source = "captions";
      await admin.from("articles").update({ transcript, transcript_source: source }).eq("id", articleId);
    }
  }
  if (!transcript && geminiKey) {
    try {
      const model = geminiModel ?? pickGeminiForVideo(await listModels("google", geminiKey));
      if (!model) throw new SkillError("Không tìm thấy mô hình Gemini phù hợp.");
      transcript = await geminiTranscribe(geminiKey, model, art.url);
      source = "gemini";
      await admin.from("articles").update({ transcript, transcript_source: source }).eq("id", articleId);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  return { transcript, source, error };
}
