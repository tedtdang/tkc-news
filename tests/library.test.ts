import { describe, expect, it } from "vitest";
import { buildMarkdown, suggestTag } from "../src/pages/Library";
import type { AiResult } from "../src/lib/api";

const r = (id: number, tags: string[], output: string) =>
  ({ id, tags, output, title: `Video ${id}`, url: `https://youtu.be/${id}` }) as AiResult;

describe("thư viện bài học", () => {
  it("gợi ý nhãn từ dòng Chủ đề chung", () => {
    expect(suggestTag("1. Bài học…\n\n**Chủ đề chung:** Lòng biết ơn. Vì…")).toBe("Lòng biết ơn");
    expect(suggestTag("Chủ đề chung: Kiên nhẫn")).toBe("Kiên nhẫn");
    expect(suggestTag("không có")).toBeNull();
  });
  it("gom theo nhãn, bài chưa gắn nhãn để cuối", () => {
    const md = buildMarkdown("Sách", [r(1, [], "a"), r(2, ["Gia đình"], "b"), r(3, ["Biết ơn"], "c")]);
    expect(md.indexOf("## Biết ơn")).toBeLessThan(md.indexOf("## Gia đình"));
    expect(md.indexOf("## Gia đình")).toBeLessThan(md.indexOf("## Chưa gắn nhãn"));
    expect(md).toContain("### Video 2\nhttps://youtu.be/2\n\nb");
  });
});
