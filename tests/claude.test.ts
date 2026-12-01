import { describe, expect, it } from "vitest";
import { buildPrompt, estimateCost, makeClient, runSkill, SkillError } from "../supabase/functions/_shared/claude.ts";
import { extractArticleText } from "../supabase/functions/_shared/parse.ts";

const article = { title: "Tiêu đề", url: "https://x.vn/a.html", source: "x.vn", published: null, text: "Nội dung bài.", truncated: false };

function fakeClaude(reply: object, status = 200) {
  const calls: { url: string; headers: Headers; body: any }[] = [];
  const f = (async (input: any, init?: any) => {
    calls.push({ url: String(input), headers: new Headers(init?.headers), body: init?.body ? JSON.parse(init.body) : null });
    return new Response(JSON.stringify(reply), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { client: makeClient("sk-ant-test-0000000000000000000000", f), calls };
}

const ok = (model: string, text: string, extra: object = {}) => ({
  id: "msg_1", type: "message", role: "assistant", model,
  content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text }],
  stop_reason: "end_turn", stop_sequence: null,
  usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, ...extra,
});

describe("runSkill", () => {
  it("Opus 5.5: bật fallback mặc định, effort low, trả văn bản và chi phí", async () => {
    const { client, calls } = fakeClaude(ok("claude-opus-5-5", "- Ý 1\n- Ý 2"));
    const r = await runSkill(client, "claude-opus-5-5", "Tóm tắt 3 ý", article);
    expect(r.output).toBe("- Ý 1\n- Ý 2");
    expect(r.cost_usd).toBeCloseTo((1000 * 4 + 200 * 20) / 1e6);
    const c = calls[0];
    expect(c.url).toContain("/v1/messages");
    expect(c.body.model).toBe("claude-opus-5-5");
    expect(c.body.fallbacks).toBe("default");
    expect(c.body.output_config).toEqual({ effort: "low" });
    expect(c.body.thinking).toBeUndefined();
    expect(c.headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(c.headers.get("authorization")).toBe("Bearer sk-ant-test-0000000000000000000000");
    expect(c.body.messages[0].content).toContain("<huong_dan>\nTóm tắt 3 ý\n</huong_dan>");
  });

  it("Haiku 5.5: không gửi fallback", async () => {
    const { client, calls } = fakeClaude(ok("claude-haiku-5-5", "ok"));
    await runSkill(client, "claude-haiku-5-5", "x", article);
    expect(calls[0].body.fallbacks).toBeUndefined();
    expect(calls[0].headers.get("anthropic-beta")).toBeNull();
  });

  it("báo lỗi khi bị từ chối", async () => {
    const { client } = fakeClaude(ok("claude-opus-5-5", "", { stop_reason: "refusal", content: [] }));
    await expect(runSkill(client, "claude-opus-5-5", "x", article)).rejects.toThrow("Claude từ chối");
  });

  it("báo lỗi dễ hiểu khi key sai", async () => {
    const { client } = fakeClaude({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, 401);
    const p = runSkill(client, "claude-opus-5-5", "x", article);
    await expect(p).rejects.toBeInstanceOf(SkillError);
    await expect(p).rejects.toThrow("API key không hợp lệ");
  });
});

describe("prompt và nội dung bài", () => {
  it("ghi chú khi bài bị cắt và khi không có nội dung", () => {
    expect(buildPrompt("x", { ...article, truncated: true })).toContain("đã cắt bớt");
    expect(buildPrompt("x", { ...article, text: "" })).toContain("Không lấy được nội dung");
  });

  it("ước tính chi phí theo mô hình", () => {
    expect(estimateCost("claude-haiku-5-5", 1_000_000, 1_000_000)).toBeCloseTo(0.6);
  });

  it("lấy đoạn văn chính, bỏ menu và script", () => {
    const html = `<html><nav><p>Trang chủ Thời sự Kinh doanh Thể thao Giải trí</p></nav>
      <script>var a = "<p>không lấy đoạn này nhé vì là script</p>"</script>
      <article><h1>Tiêu đề</h1><p>Đoạn thứ nhất của bài báo, đủ dài để được giữ lại.</p>
      <p>Đoạn thứ hai của bài báo cũng đủ dài để được giữ lại.</p><p>Ngắn</p></article>
      <footer><p>Bản quyền thuộc về trang báo, không sao chép dưới mọi hình thức.</p></footer></html>`;
    const r = extractArticleText(html);
    expect(r.text).toContain("Đoạn thứ nhất");
    expect(r.text).toContain("Đoạn thứ hai");
    expect(r.text).not.toContain("script");
    expect(r.text).not.toContain("Bản quyền");
    expect(r.truncated).toBe(false);
  });
});
