import { describe, expect, it } from "vitest";
import { cleanOutput, generateOllama, ollamaModels, OllamaError } from "../src/lib/localAi";

describe("AI trên máy", () => {
  it("bỏ phần <think> của mô hình", () => {
    expect(cleanOutput("<think>\nđang nghĩ…\n</think>\n\n- Ý 1\n- Ý 2")).toBe("- Ý 1\n- Ý 2");
    expect(cleanOutput("nghĩ dở dang</think> Kết quả")).toBe("Kết quả");
  });

  it("Ollama: liệt kê mô hình và chạy", async () => {
    const calls: { url: string; body: any }[] = [];
    const f = (async (url: any, init: any = {}) => {
      calls.push({ url: String(url), body: init.body ? JSON.parse(init.body) : null });
      if (String(url).endsWith("/api/tags")) return new Response(JSON.stringify({ models: [{ name: "qwen3:8b", size: 5.2e9 }] }));
      return new Response(JSON.stringify({ message: { content: "<think></think>- Tóm tắt" }, prompt_eval_count: 120, eval_count: 30, done_reason: "stop" }));
    }) as typeof fetch;
    expect(await ollamaModels("http://localhost:11434", f)).toEqual([{ id: "qwen3:8b", name: "qwen3:8b", gb: 5.2 }]);
    const r = await generateOllama("http://localhost:11434", "qwen3:8b", "sys", "đề bài", f);
    expect(r).toEqual({ text: "<think></think>- Tóm tắt", inputTokens: 120, outputTokens: 30, truncated: false });
    expect(calls[1].url).toBe("http://localhost:11434/api/chat");
    expect(calls[1].body).toMatchObject({ model: "qwen3:8b", stream: false, think: false, messages: [{ role: "system" }, { role: "user", content: "đề bài" }] });
  });

  it("Ollama: báo lỗi dễ hiểu khi không kết nối được hoặc thiếu mô hình", async () => {
    const down = (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch;
    await expect(ollamaModels("http://localhost:11434", down)).rejects.toBeInstanceOf(OllamaError);
    await expect(ollamaModels("http://localhost:11434", down)).rejects.toThrow("OLLAMA_ORIGINS");
    const missing = (async () => new Response(JSON.stringify({ error: "model 'abc' not found" }), { status: 404 })) as typeof fetch;
    await expect(generateOllama("http://localhost:11434", "abc", "s", "p", missing)).rejects.toThrow("ollama pull abc");
  });
});
