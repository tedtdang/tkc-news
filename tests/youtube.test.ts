import { describe, expect, it } from "vitest";
import { getTranscript, pickTrack, playerFromWatchPage, textFromCaptions, videoIdOf } from "../supabase/functions/_shared/youtube.ts";
import { geminiTranscribe, pickGeminiForVideo } from "../supabase/functions/_shared/providers.ts";

describe("transcript YouTube", () => {
  it("lấy mã video từ nhiều dạng link", () => {
    expect(videoIdOf("https://www.youtube.com/watch?v=abc123XYZ&t=10")).toBe("abc123XYZ");
    expect(videoIdOf("https://youtu.be/abc123XYZ")).toBe("abc123XYZ");
    expect(videoIdOf("https://www.youtube.com/shorts/abc123XYZ")).toBe("abc123XYZ");
    expect(videoIdOf("https://vietnamnet.vn/x")).toBeNull();
  });

  it("đọc JSON player trong trang và chọn phụ đề phù hợp", () => {
    const player = { captions: { playerCaptionsTracklistRenderer: { captionTracks: [
      { baseUrl: "https://yt/tt?lang=en&kind=asr", languageCode: "en", kind: "asr" },
      { baseUrl: "https://yt/tt?lang=vi", languageCode: "vi" },
    ] } }, videoDetails: { title: "A {tricky} \"title\"" } };
    const html = `<script>var ytInitialPlayerResponse = ${JSON.stringify(player)};var meta = {};</script>`;
    const p = playerFromWatchPage(html);
    expect(p.videoDetails.title).toBe('A {tricky} "title"');
    const t = pickTrack([
      { baseUrl: "a", languageCode: "en", kind: "asr" },
      { baseUrl: "b", languageCode: "vi" },
    ]);
    expect(t?.baseUrl).toBe("b");
  });

  it("ghép lời thoại từ json3 và XML", () => {
    expect(textFromCaptions(JSON.stringify({ events: [{ segs: [{ utf8: "Xin chào " }, { utf8: "các bạn" }] }, { segs: [{ utf8: "[Music]" }] }, { segs: [{ utf8: "hôm nay" }] }] })))
      .toBe("Xin chào các bạn hôm nay");
    expect(textFromCaptions('<transcript><text start="0">Hello &amp;amp; welcome</text><text start="2">to the show</text></transcript>'))
      .toBe("Hello & welcome to the show");
  });

  it("đọc phụ đề từ trang xem video", async () => {
    const player = { captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: "https://yt/tt?lang=vi", languageCode: "vi" }] } } };
    const fetcher = async (url: string) => {
      if (url.includes("/watch")) return { status: 200, body: `<script>var ytInitialPlayerResponse = ${JSON.stringify(player)};</script>`, url };
      if (url.startsWith("https://yt/tt")) return { status: 200, body: JSON.stringify({ events: [{ segs: [{ utf8: "Đây là một đoạn lời thoại đủ dài để được chấp nhận làm bản chép lời của video." }] }] }), url };
      return { status: 404, body: "", url };
    };
    const t = await getTranscript("https://www.youtube.com/watch?v=abc123XYZ", fetcher);
    expect(t?.language).toBe("vi");
    expect(t?.text).toContain("lời thoại");
  });

  it("trả null khi không có cách nào lấy được", async () => {
    const fetcher = async (url: string) => ({ status: 429, body: "", url });
    expect(await getTranscript("https://www.youtube.com/watch?v=abc123XYZ", fetcher)).toBeNull();
  });
});

describe("Gemini nghe video", () => {
  it("chọn mô hình flash mới nhất, ổn định", () => {
    expect(pickGeminiForVideo([
      { id: "gemini-2.0-flash", name: "" }, { id: "gemini-3.1-flash", name: "" }, { id: "gemini-3.1-flash-preview", name: "" },
      { id: "gemini-3.1-flash-lite", name: "" }, { id: "gemini-3.1-pro", name: "" }, { id: "gemini-3.1-flash-image", name: "" },
    ])).toBe("gemini-3.1-flash");
  });

  it("gửi link YouTube làm fileData và trả lời thoại", async () => {
    const calls: any[] = [];
    const f = (async (url: any, init: any) => {
      calls.push({ url: String(url), body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "Xin chào, đây là bản tin." }] } }] }), { status: 200 });
    }) as typeof fetch;
    const t = await geminiTranscribe("AIzaKEY", "gemini-x-flash", "https://www.youtube.com/watch?v=abc", f);
    expect(t).toBe("Xin chào, đây là bản tin.");
    expect(calls[0].url).toContain("/models/gemini-x-flash:generateContent");
    expect(calls[0].body.contents[0].parts[0]).toEqual({ fileData: { fileUri: "https://www.youtube.com/watch?v=abc" } });
  });

  it("báo lỗi khi video không có lời nói", async () => {
    const f = (async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "KHÔNG CÓ LỜI NÓI" }] } }] }), { status: 200 })) as typeof fetch;
    await expect(geminiTranscribe("k", "m", "https://youtu.be/x", f)).rejects.toThrow("không có lời nói");
  });
});
