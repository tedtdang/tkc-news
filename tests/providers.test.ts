import { describe, expect, it } from "vitest";
import { listModels, runOn, validateKeyFormat } from "../supabase/functions/_shared/providers.ts";

const article = { title: "Tiêu đề", url: "https://x.vn/a.html", source: "x.vn", published: null, text: "Nội dung.", truncated: false };

function fake(routes: Record<string, { status?: number; body: unknown }>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (input: any, init: any = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const key = Object.keys(routes).find((k) => url.startsWith(k));
    const r = key ? routes[key] : { status: 404, body: { error: { message: "not found" } } };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, calls };
}

describe("kiểm tra dạng key", () => {
  it("theo từng hãng", () => {
    expect(validateKeyFormat("anthropic", "sk-or-xxxxxxxxxxxxxxxxxxxxxx")).toContain("sk-ant-");
    expect(validateKeyFormat("openrouter", "sk-or-v1-xxxxxxxxxxxxxxxxxxxx")).toBeNull();
    expect(validateKeyFormat("google", "AIzaSyxxxxxxxxxxxxxxxxxxxxxxxxx")).toBeNull();
    expect(validateKeyFormat("deepseek", "short")).toContain("quá ngắn");
  });
});

describe("Gemini", () => {
  it("lọc mô hình tạo văn bản", async () => {
    const { f, calls } = fake({
      "https://generativelanguage.googleapis.com/v1beta/models?": {
        body: { models: [
          { name: "models/gemini-x-flash", displayName: "Gemini X Flash", supportedGenerationMethods: ["generateContent"] },
          { name: "models/text-embedding-9", supportedGenerationMethods: ["embedContent"] },
        ] },
      },
    });
    const ms = await listModels("google", "AIzaKEY_xxxxxxxxxxxxxxxx", f);
    expect(ms).toEqual([{ id: "gemini-x-flash", name: "Gemini X Flash" }]);
    expect(new Headers(calls[0].init.headers).get("x-goog-api-key")).toBe("AIzaKEY_xxxxxxxxxxxxxxxx");
  });

  it("chạy kỹ năng, bỏ phần suy nghĩ, đếm token", async () => {
    const { f, calls } = fake({
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-x-flash:generateContent": {
        body: {
          candidates: [{ content: { parts: [{ text: "nghĩ…", thought: true }, { text: "- Ý 1" }] }, finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 5 },
          modelVersion: "gemini-x-flash-001",
        },
      },
    });
    const r = await runOn("google", "AIzaKEY_xxxxxxxxxxxxxxxx", "gemini-x-flash", "Tóm tắt", article, { f });
    expect(r).toEqual({ output: "- Ý 1", model: "gemini-x-flash-001", input_tokens: 100, output_tokens: 25, cost_usd: null });
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.contents[0].parts[0].text).toContain("<huong_dan>");
    expect(body.systemInstruction.parts[0].text).toContain("dữ liệu");
  });

  it("báo key sai", async () => {
    const { f } = fake({ "https://generativelanguage.googleapis.com/": { status: 400, body: { error: { message: "API key not valid. Please pass a valid API key." } } } });
    await expect(listModels("google", "AIzaBAD_xxxxxxxxxxxxxxxxx", f)).rejects.toThrow("API key Gemini không hợp lệ");
  });
});

describe("DeepSeek và OpenRouter", () => {
  it("DeepSeek: chat/completions, báo hết tiền khi 402", async () => {
    const ok = fake({
      "https://api.deepseek.com/chat/completions": {
        body: { model: "deepseek-chat", choices: [{ message: { content: "Kết quả" }, finish_reason: "stop" }], usage: { prompt_tokens: 50, completion_tokens: 10 } },
      },
    });
    const r = await runOn("deepseek", "sk-xxxxxxxxxxxxxxxxxxxxxxxx", "deepseek-chat", "x", article, { f: ok.f });
    expect(r).toEqual({ output: "Kết quả", model: "deepseek-chat", input_tokens: 50, output_tokens: 10, cost_usd: null });
    expect(new Headers(ok.calls[0].init.headers).get("authorization")).toBe("Bearer sk-xxxxxxxxxxxxxxxxxxxxxxxx");

    const broke = fake({ "https://api.deepseek.com/": { status: 402, body: { error: { message: "Insufficient Balance" } } } });
    await expect(runOn("deepseek", "sk-xxxxxxxxxxxxxxxxxxxxxxxx", "deepseek-chat", "x", article, { f: broke.f })).rejects.toThrow("hết tiền");
  });

  it("OpenRouter: lấy giá mô hình và chi phí thực tế", async () => {
    const { f, calls } = fake({
      "https://openrouter.ai/api/v1/key": { body: { data: { label: "x" } } },
      "https://openrouter.ai/api/v1/models": {
        body: { data: [
          { id: "meta/llama-x", name: "Llama X", pricing: { prompt: "0.0000002", completion: "0.0000006" }, architecture: { output_modalities: ["text"] } },
          { id: "img/only", name: "Image", pricing: { prompt: "0", completion: "0" }, architecture: { output_modalities: ["image"] } },
        ] },
      },
      "https://openrouter.ai/api/v1/chat/completions": {
        body: { model: "meta/llama-x", choices: [{ message: { content: "OK" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.00042 } },
      },
    });
    const ms = await listModels("openrouter", "sk-or-v1-xxxxxxxxxxxxxxxxxxxx", f);
    expect(ms).toHaveLength(1);
    expect(ms[0].price?.input).toBeCloseTo(0.2);
    expect(ms[0].price?.output).toBeCloseTo(0.6);
    const r = await runOn("openrouter", "sk-or-v1-xxxxxxxxxxxxxxxxxxxx", "meta/llama-x", "x", article, { f });
    expect(r.cost_usd).toBe(0.00042);
    expect(JSON.parse(String(calls.at(-1)!.init.body)).usage).toEqual({ include: true });
  });
});
