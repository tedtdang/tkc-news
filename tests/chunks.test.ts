import { describe, expect, it } from "vitest";
import { mergeText, splitText } from "../supabase/functions/_shared/chunks";

describe("splitText", () => {
  it("không chia khi đủ ngắn", () => {
    expect(splitText("Xin chào.", 100)).toEqual(["Xin chào."]);
  });
  it("chia thành các phần không quá giới hạn, cắt ở cuối câu, không mất chữ", () => {
    const sentences = Array.from({ length: 400 }, (_, i) => `Câu số ${i} nói về một bài học trong cuộc sống.`);
    const text = sentences.join(" ");
    const parts = splitText(text, 3000);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) {
      expect(p.length).toBeLessThanOrEqual(3000);
      expect(p.endsWith(".")).toBe(true);
    }
    expect(parts.join(" ").replace(/\s+/g, " ")).toBe(text);
  });
  it("chịu được văn bản không có khoảng trắng", () => {
    const parts = splitText("x".repeat(2500), 1000);
    expect(parts.every((p) => p.length <= 1000)).toBe(true);
    expect(parts.join("")).toBe("x".repeat(2500));
  });
  it("ghép kết quả các phần có đánh số", () => {
    expect(mergeText(["A", "B"])).toBe("=== Kết quả phần 1 ===\nA\n\n=== Kết quả phần 2 ===\nB");
  });
});
