// Chạy AI ngay trên máy người dùng, không cần API key:
//   - "webllm": mô hình chạy trong trình duyệt (WebGPU), tải một lần rồi lưu trong trình duyệt.
//   - "ollama": gọi phần mềm Ollama đang chạy trên máy tính (http://localhost:11434).
// Máy chủ vẫn chuẩn bị nội dung bài (toàn văn, lời thoại video, tin dán) và lưu kết quả.
import type { MLCEngine } from "@mlc-ai/web-llm";
import { prepareLocal, prepareMerge, saveLocal, type AiResult } from "./api";

export type LocalEngine = "webllm" | "ollama";
export const isLocalEngine = (p: string | null | undefined): p is LocalEngine => p === "webllm" || p === "ollama";

export const LOCAL_NAMES: Record<LocalEngine, string> = {
  webllm: "Trên máy: trình duyệt",
  ollama: "Trên máy: Ollama",
};

/** Mô hình chạy trong trình duyệt, chọn sẵn loại đọc/viết được tiếng Việt. */
export const WEBLLM_MODELS = [
  { id: "Qwen3.5-4B-q4f16_1-MLC", name: "Qwen 3.5 4B", note: "Đề xuất – cân bằng chất lượng và tốc độ", gb: 3.9 },
  { id: "Qwen3.5-2B-q4f16_1-MLC", name: "Qwen 3.5 2B", note: "Nhẹ, nhanh, cho máy yếu", gb: 2.2 },
  { id: "gemma-4-E2B-it-q4f16_1-MLC", name: "Gemma 4 E2B", note: "Của Google, cỡ nhỏ", gb: 3.4 },
  { id: "Qwen3.5-9B-q4f16_1-MLC", name: "Qwen 3.5 9B", note: "Tốt nhất, cần card đồ họa mạnh", gb: 6.4 },
] as const;

/** Độ dài nội dung tối đa gửi cho mô hình (mô hình trong trình duyệt có bộ nhớ ngữ cảnh nhỏ). */
const MAX_CHARS: Record<LocalEngine, number> = { webllm: 6000, ollama: 30000 };

// ------------------------------------------------------------------ WebLLM (trong trình duyệt)

export async function webgpuSupport(): Promise<{ ok: boolean; reason?: string }> {
  // deno-lint-ignore no-explicit-any
  const gpu = (navigator as any).gpu;
  if (!gpu) return { ok: false, reason: "Trình duyệt này chưa hỗ trợ WebGPU. Hãy dùng Chrome hoặc Edge bản mới trên máy tính." };
  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) return { ok: false, reason: "Không tìm thấy card đồ họa dùng được cho WebGPU trên máy này." };
    return { ok: true };
  } catch {
    return { ok: false, reason: "Không khởi động được WebGPU trên máy này." };
  }
}

let engine: MLCEngine | null = null;
let engineModel: string | null = null;
let loading: Promise<MLCEngine> | null = null;

export async function isWebLLMDownloaded(modelId: string): Promise<boolean> {
  try {
    const m = await import("@mlc-ai/web-llm");
    return await m.hasModelInCache(modelId);
  } catch {
    return false;
  }
}

export async function deleteWebLLMModel(modelId: string) {
  const m = await import("@mlc-ai/web-llm");
  if (engineModel === modelId && engine) {
    await engine.unload();
    engine = null;
    engineModel = null;
  }
  await m.deleteModelAllInfoInCache(modelId);
}

/** Tải (lần đầu) và nạp mô hình vào bộ nhớ. onProgress: 0..1 kèm mô tả. */
export async function loadWebLLM(modelId: string, onProgress?: (progress: number, text: string) => void): Promise<MLCEngine> {
  if (engine && engineModel === modelId) return engine;
  if (loading && engineModel === modelId) return loading;
  const m = await import("@mlc-ai/web-llm");
  if (engine) {
    await engine.unload();
    engine = null;
  }
  engineModel = modelId;
  loading = m
    .CreateMLCEngine(modelId, { initProgressCallback: (r) => onProgress?.(r.progress, r.text) })
    .then((e) => {
      engine = e;
      loading = null;
      return e;
    })
    .catch((err) => {
      engineModel = null;
      loading = null;
      throw err;
    });
  return loading;
}

async function generateWebLLM(modelId: string, system: string, prompt: string) {
  const e = await loadWebLLM(modelId);
  const r = await e.chat.completions.create({
    messages: [
      { role: "system", content: system },
      { role: "user", content: prompt },
    ],
    max_tokens: 900,
    temperature: 0.3,
    ...(/qwen3/i.test(modelId) ? { extra_body: { enable_thinking: false } } : {}),
  });
  return {
    text: r.choices[0]?.message?.content ?? "",
    inputTokens: r.usage?.prompt_tokens ?? null,
    outputTokens: r.usage?.completion_tokens ?? null,
    truncated: r.choices[0]?.finish_reason === "length",
  };
}

// ------------------------------------------------------------------ Ollama (phần mềm trên máy tính)

const OLLAMA_KEY = "tkc.ollama.base";
export function ollamaBase(): string {
  try {
    return localStorage.getItem(OLLAMA_KEY) || "http://localhost:11434";
  } catch {
    return "http://localhost:11434";
  }
}
export function setOllamaBase(url: string) {
  try {
    localStorage.setItem(OLLAMA_KEY, url.trim().replace(/\/+$/, ""));
  } catch {
    /* không lưu được thì dùng mặc định */
  }
}

export class OllamaError extends Error {}

function ollamaHelp(base: string) {
  return (
    `Không kết nối được Ollama ở ${base}. Kiểm tra: (1) Ollama đang chạy; ` +
    `(2) đã cho phép trang này gọi Ollama (biến OLLAMA_ORIGINS, xem hướng dẫn); ` +
    `(3) nếu trình duyệt hỏi quyền truy cập thiết bị trong mạng nội bộ, hãy chọn Cho phép.`
  );
}

export async function ollamaModels(base = ollamaBase(), f: typeof fetch = fetch): Promise<{ id: string; name: string; gb: number }[]> {
  let res: Response;
  try {
    res = await f(`${base}/api/tags`, { signal: AbortSignal.timeout(8000) });
  } catch {
    throw new OllamaError(ollamaHelp(base));
  }
  if (!res.ok) throw new OllamaError(`Ollama báo lỗi ${res.status}.`);
  const j = await res.json();
  // deno-lint-ignore no-explicit-any
  return (j.models ?? []).map((m: any) => ({ id: m.name ?? m.model, name: m.name ?? m.model, gb: Math.round(((m.size ?? 0) / 1e9) * 10) / 10 }));
}

export async function generateOllama(base: string, model: string, system: string, prompt: string, f: typeof fetch = fetch) {
  let res: Response;
  try {
    res = await f(`${base}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        stream: false,
        think: false,
        messages: [
          { role: "system", content: system },
          { role: "user", content: prompt },
        ],
        options: { num_ctx: 16384, temperature: 0.3, num_predict: 1500 },
      }),
    });
  } catch {
    throw new OllamaError(ollamaHelp(base));
  }
  const raw = await res.text();
  if (!res.ok) {
    let msg = raw.slice(0, 300);
    try {
      msg = JSON.parse(raw).error ?? msg;
    } catch {
      /* giữ nguyên */
    }
    throw new OllamaError(/not found/i.test(msg) ? `Ollama chưa có mô hình “${model}”. Tải bằng lệnh: ollama pull ${model}` : `Ollama báo lỗi: ${msg}`);
  }
  const j = JSON.parse(raw);
  return {
    text: j.message?.content ?? "",
    inputTokens: j.prompt_eval_count ?? null,
    outputTokens: j.eval_count ?? null,
    truncated: j.done_reason === "length",
  };
}

// ------------------------------------------------------------------ Chạy một kỹ năng

/** Bỏ phần "suy nghĩ" mà một số mô hình (Qwen…) viết ra trước câu trả lời. */
export function cleanOutput(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/^[\s\S]*<\/think>/i, "").trim();
}

export async function runLocalSkill(
  engineKind: LocalEngine,
  model: string,
  skillId: string,
  item: { source_id?: string | null; article_id: number },
  onProgress?: (text: string) => void,
): Promise<{ result: AiResult | null; error?: string }> {
  const gen = (system: string, prompt: string) =>
    engineKind === "webllm" ? generateWebLLM(model, system, prompt) : generateOllama(ollamaBase(), model, system, prompt);
  try {
    const first = await prepareLocal(skillId, item, MAX_CHARS[engineKind]);
    const total = first.parts ?? 1;
    let out: string;
    let inputTokens: number | null = 0;
    let outputTokens: number | null = 0;
    const addUsage = (r: { inputTokens: number | null; outputTokens: number | null }) => {
      inputTokens = inputTokens == null || r.inputTokens == null ? null : inputTokens + r.inputTokens;
      outputTokens = outputTokens == null || r.outputTokens == null ? null : outputTokens + r.outputTokens;
    };
    if (total <= 1) {
      const r = await gen(first.system, first.prompt);
      addUsage(r);
      const text = cleanOutput(r.text);
      if (!text) throw new Error("AI trên máy không trả về nội dung.");
      out = first.note + text + (r.truncated ? "\n\n(Kết quả bị cắt vì quá dài.)" : "");
    } else {
      // Nội dung dài: làm từng phần rồi gộp lại.
      const outputs: string[] = [];
      for (let i = 0; i < total; i++) {
        onProgress?.(`Đang đọc phần ${i + 1}/${total}…`);
        const prep = i === 0 ? first : await prepareLocal(skillId, item, MAX_CHARS[engineKind], i);
        const r = await gen(prep.system, prep.prompt);
        addUsage(r);
        const text = cleanOutput(r.text);
        if (text) outputs.push(text);
      }
      if (!outputs.length) throw new Error("AI trên máy không trả về nội dung.");
      if (outputs.length === 1) out = first.note + outputs[0];
      else {
        onProgress?.("Đang gộp kết quả các phần…");
        const m = await prepareMerge(skillId, item.article_id, outputs);
        const r = await gen(m.system, m.prompt);
        addUsage(r);
        const text = cleanOutput(r.text);
        out = first.note + (text || outputs.join("\n\n")) + (r.truncated ? "\n\n(Kết quả bị cắt vì quá dài.)" : "");
      }
    }
    const saved = await saveLocal({ skillId, articleId: item.article_id, engine: engineKind, model, output: out, inputTokens, outputTokens });
    return { result: saved.result };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const saved = await saveLocal({ skillId, articleId: item.article_id, engine: engineKind, model, error: msg }).catch(() => null);
    return { result: saved?.result ?? null, error: msg };
  }
}
