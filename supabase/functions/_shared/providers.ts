// Các hãng AI được hỗ trợ. Claude dùng SDK chính thức; Gemini, DeepSeek, OpenRouter gọi qua HTTP.
import { checkKey as claudeCheck, makeClient, MODELS as CLAUDE_MODELS, runSkill as claudeRun, SkillError, SYSTEM, buildPrompt, type ArticleInput } from "./claude.ts";

export type Provider = "anthropic" | "google" | "deepseek" | "openrouter";
export const PROVIDERS: Provider[] = ["anthropic", "google", "deepseek", "openrouter"];

export interface ModelOption {
  id: string;
  name: string;
  /** USD cho mỗi 1 triệu token vào / ra, nếu hãng công bố qua API. */
  price?: { input: number; output: number };
}

export interface RunOutput {
  output: string;
  model: string;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_usd: number | null;
}

type Fetch = typeof fetch;

const PROVIDER_NAMES: Record<Provider, string> = {
  anthropic: "Claude",
  google: "Gemini",
  deepseek: "DeepSeek",
  openrouter: "OpenRouter",
};

export function isProvider(p: unknown): p is Provider {
  return typeof p === "string" && (PROVIDERS as string[]).includes(p);
}

export function validateKeyFormat(provider: Provider, key: string): string | null {
  if (key.length < 20 || /\s/.test(key)) return "Key quá ngắn hoặc có khoảng trắng.";
  if (provider === "anthropic" && !key.startsWith("sk-ant-")) return "Key Claude bắt đầu bằng sk-ant-";
  if (provider === "openrouter" && !key.startsWith("sk-or-")) return "Key OpenRouter bắt đầu bằng sk-or-";
  if (provider === "deepseek" && !key.startsWith("sk-")) return "Key DeepSeek bắt đầu bằng sk-";
  return null;
}

/** Thông báo lỗi dễ hiểu theo mã HTTP (cho Gemini, DeepSeek, OpenRouter). */
function httpError(provider: Provider, status: number, body: string): SkillError {
  const name = PROVIDER_NAMES[provider];
  let detail = body.slice(0, 300);
  try {
    const j = JSON.parse(body);
    detail = j?.error?.message ?? j?.message ?? detail;
  } catch { /* giữ nguyên */ }
  if (status === 401 || (status === 403 && provider !== "google")) return new SkillError(`API key ${name} không hợp lệ hoặc đã bị xóa.`);
  if (status === 400 && /api key/i.test(detail)) return new SkillError(`API key ${name} không hợp lệ.`);
  if (status === 403) return new SkillError(`API key ${name} không có quyền: ${detail}`);
  if (status === 402) return new SkillError(`Tài khoản ${name} hết tiền. Nạp thêm trên trang của ${name}.`);
  if (status === 429) return new SkillError(`${name} báo quá nhiều yêu cầu hoặc hết hạn mức miễn phí. Thử lại sau ít phút.`);
  if (status === 404) return new SkillError(`${name} không tìm thấy mô hình này. Chọn mô hình khác ở thẻ “API key”.`);
  return new SkillError(`${name} báo lỗi ${status}: ${detail}`);
}

async function getJson(provider: Provider, f: Fetch, url: string, init: RequestInit): Promise<any> {
  let res: Response;
  try {
    res = await f(url, { ...init, signal: AbortSignal.timeout(120_000) });
  } catch (e) {
    throw new SkillError(`Không kết nối được tới ${PROVIDER_NAMES[provider]}: ${e instanceof Error ? e.message : String(e)}`);
  }
  const text = await res.text();
  if (!res.ok) throw httpError(provider, res.status, text);
  try {
    return JSON.parse(text);
  } catch {
    throw new SkillError(`${PROVIDER_NAMES[provider]} trả về dữ liệu không đọc được.`);
  }
}

// ----------------------------------------------------------------- Danh sách mô hình
export async function listModels(provider: Provider, key: string, f: Fetch = fetch): Promise<ModelOption[]> {
  switch (provider) {
    case "anthropic": {
      // Dùng danh sách cố định có giá; kiểm tra key bằng một lệnh không tốn token.
      await claudeCheck(makeClient(key, f), "claude-opus-5-5");
      return Object.entries(CLAUDE_MODELS).map(([id, m]) => ({ id, name: m.label, price: { input: m.input, output: m.output } }));
    }
    case "google": {
      const out: ModelOption[] = [];
      let pageToken = "";
      for (let i = 0; i < 5; i++) {
        const j = await getJson(provider, f, `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000${pageToken ? `&pageToken=${pageToken}` : ""}`, {
          headers: { "x-goog-api-key": key },
        });
        for (const m of j.models ?? []) {
          if (!(m.supportedGenerationMethods ?? []).includes("generateContent")) continue;
          const id = String(m.name ?? "").replace(/^models\//, "");
          if (!id || /embedding|aqa|imagen|veo|tts|image-generation|live/i.test(id)) continue;
          out.push({ id, name: m.displayName ?? id });
        }
        if (!j.nextPageToken) break;
        pageToken = encodeURIComponent(j.nextPageToken);
      }
      return out;
    }
    case "deepseek": {
      const j = await getJson(provider, f, "https://api.deepseek.com/models", { headers: { Authorization: `Bearer ${key}` } });
      return (j.data ?? []).map((m: any) => ({ id: m.id, name: m.id }));
    }
    case "openrouter": {
      // Kiểm tra key, rồi lấy danh sách mô hình kèm giá.
      await getJson(provider, f, "https://openrouter.ai/api/v1/key", { headers: { Authorization: `Bearer ${key}` } });
      const j = await getJson(provider, f, "https://openrouter.ai/api/v1/models", { headers: { Authorization: `Bearer ${key}` } });
      return (j.data ?? [])
        .filter((m: any) => (m.architecture?.output_modalities ?? ["text"]).includes("text"))
        .map((m: any) => {
          const pi = Number(m.pricing?.prompt);
          const po = Number(m.pricing?.completion);
          return {
            id: m.id,
            name: m.name ?? m.id,
            ...(Number.isFinite(pi) && Number.isFinite(po) && pi >= 0 && po >= 0 ? { price: { input: pi * 1e6, output: po * 1e6 } } : {}),
          };
        });
    }
  }
}

// ----------------------------------------------------------------- Chạy kỹ năng
export async function runOn(
  provider: Provider,
  key: string,
  model: string,
  instructions: string,
  article: ArticleInput,
  opts: { f?: Fetch; price?: { input: number; output: number } } = {},
): Promise<RunOutput> {
  const f = opts.f ?? fetch;
  const prompt = buildPrompt(instructions, article);

  if (provider === "anthropic") {
    if (!(model in CLAUDE_MODELS)) throw new SkillError("Mô hình Claude không hợp lệ. Chọn lại ở thẻ “API key”.");
    return await claudeRun(makeClient(key, opts.f), model as keyof typeof CLAUDE_MODELS, instructions, article);
  }

  if (provider === "google") {
    const j = await getJson(provider, f, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 8000 },
      }),
    });
    if (j.promptFeedback?.blockReason) throw new SkillError(`Gemini từ chối xử lý bài này (${j.promptFeedback.blockReason}).`);
    const cand = j.candidates?.[0];
    const text = (cand?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? "").join("").trim();
    if (!text) {
      throw new SkillError(cand?.finishReason && cand.finishReason !== "STOP" ? `Gemini dừng lại (${cand.finishReason}).` : "Gemini không trả về nội dung.");
    }
    const u = j.usageMetadata ?? {};
    const inT = u.promptTokenCount ?? null;
    const outT = u.candidatesTokenCount != null ? u.candidatesTokenCount + (u.thoughtsTokenCount ?? 0) : null;
    return {
      output: cand.finishReason === "MAX_TOKENS" ? text + "\n\n(Kết quả bị cắt vì quá dài.)" : text,
      model: j.modelVersion ?? model,
      input_tokens: inT,
      output_tokens: outT,
      cost_usd: null,
    };
  }

  // DeepSeek và OpenRouter dùng chung định dạng chat/completions.
  const url = provider === "deepseek" ? "https://api.deepseek.com/chat/completions" : "https://openrouter.ai/api/v1/chat/completions";
  const j = await getJson(provider, f, url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(provider === "openrouter" ? { "X-Title": "TKC News" } : {}),
    },
    body: JSON.stringify({
      model,
      max_tokens: 8000,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: prompt },
      ],
      // OpenRouter: trả kèm chi phí thực tế của lần gọi.
      ...(provider === "openrouter" ? { usage: { include: true } } : {}),
    }),
  });
  if (j.error) throw new SkillError(`${PROVIDER_NAMES[provider]} báo lỗi: ${j.error.message ?? JSON.stringify(j.error)}`);
  const choice = j.choices?.[0];
  const text = String(choice?.message?.content ?? "").trim();
  if (!text) throw new SkillError(`${PROVIDER_NAMES[provider]} không trả về nội dung.`);
  const inT = j.usage?.prompt_tokens ?? null;
  const outT = j.usage?.completion_tokens ?? null;
  let cost: number | null = null;
  if (typeof j.usage?.cost === "number") cost = j.usage.cost;
  else if (opts.price && inT != null && outT != null) cost = (inT * opts.price.input + outT * opts.price.output) / 1e6;
  return {
    output: choice?.finish_reason === "length" ? text + "\n\n(Kết quả bị cắt vì quá dài.)" : text,
    model: j.model ?? model,
    input_tokens: inT,
    output_tokens: outT,
    cost_usd: cost,
  };
}

export { SkillError };


// ----------------------------------------------------------------- Gemini nghe video YouTube
/** Chọn mô hình Gemini để chép lời thoại: ưu tiên dòng "flash" mới nhất (rẻ, nhanh). */
export function pickGeminiForVideo(models: ModelOption[]): string | null {
  const ok = models.filter((m) => /gemini/i.test(m.id) && !/(image|tts|live|embedding|aqa|learnlm|gemma)/i.test(m.id));
  const flash = ok.filter((m) => /flash/i.test(m.id) && !/lite/i.test(m.id));
  const pool = flash.length ? flash : ok;
  const ver = (id: string) => Number(id.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] ?? 0);
  const stable = (id: string) => (/(preview|exp)/i.test(id) ? 0 : 1);
  return [...pool].sort((a, b) => ver(b.id) - ver(a.id) || stable(b.id) - stable(a.id))[0]?.id ?? null;
}

/** Nhờ Gemini xem video YouTube (công khai) và chép lại lời nói trong video. */
export async function geminiTranscribe(key: string, model: string, videoUrl: string, f: Fetch = fetch): Promise<string> {
  const j = await getJson("google", f, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{
        role: "user",
        parts: [
          { fileData: { fileUri: videoUrl } },
          { text: "Chép lại nguyên văn lời nói trong video này, giữ ngôn ngữ gốc. Chỉ trả về lời thoại, không thêm tiêu đề hay bình luận. Nếu video không có lời nói, chỉ trả lời: KHÔNG CÓ LỜI NÓI" },
        ],
      }],
      generationConfig: { maxOutputTokens: 32000, mediaResolution: "MEDIA_RESOLUTION_LOW" },
    }),
  });
  if (j.promptFeedback?.blockReason) throw new SkillError(`Gemini không xem được video này (${j.promptFeedback.blockReason}).`);
  const text = (j.candidates?.[0]?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? "").join("").trim();
  if (!text || /^KHÔNG CÓ LỜI NÓI/i.test(text)) throw new SkillError("Video không có lời nói để chép lại.");
  return text;
}
