import { describe, expect, it } from "vitest";
import { fetchChannelComments, friendlyYtError, parseChannelInput } from "../supabase/functions/_shared/ytcomments";

describe("parseChannelInput", () => {
  it("hiểu các kiểu link kênh", () => {
    expect(parseChannelInput("https://www.youtube.com/@VTV24")).toEqual({ kind: "handle", value: "@VTV24" });
    expect(parseChannelInput("youtube.com/@VTV24/videos")).toEqual({ kind: "handle", value: "@VTV24" });
    expect(parseChannelInput("@VTV24")).toEqual({ kind: "handle", value: "@VTV24" });
    expect(parseChannelInput("https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv")).toEqual({ kind: "id", value: "UCabcdefghijklmnopqrstuv" });
    expect(parseChannelInput("https://www.youtube.com/feeds/videos.xml?channel_id=UCabcdefghijklmnopqrstuv")).toEqual({ kind: "id", value: "UCabcdefghijklmnopqrstuv" });
    expect(parseChannelInput("https://youtu.be/dQw4w9WgXcQ")).toEqual({ kind: "video", value: "dQw4w9WgXcQ" });
    expect(parseChannelInput("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3")).toEqual({ kind: "video", value: "dQw4w9WgXcQ" });
    expect(parseChannelInput("https://www.youtube.com/user/foo")).toEqual({ kind: "username", value: "foo" });
    expect(parseChannelInput("https://vnexpress.net/")).toBeNull();
  });
});

describe("friendlyYtError", () => {
  it("dịch lỗi hết hạn mức và chưa bật API", () => {
    expect(friendlyYtError(403, { error: { errors: [{ reason: "quotaExceeded" }] } })).toMatch(/hạn mức/);
    expect(friendlyYtError(403, { error: { errors: [{ reason: "accessNotConfigured" }] } })).toMatch(/YouTube Data API v3/);
    expect(friendlyYtError(400, { error: { message: "API key not valid. Please pass a valid API key." } })).toMatch(/không đúng/);
  });
});

describe("fetchChannelComments", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const iso = (hoursAgo: number) => new Date(now - hoursAgo * 3600e3).toISOString();
  const c = (id: string, author: string, hoursAgo: number, text = "hay") => ({
    id,
    snippet: { authorDisplayName: author, authorChannelUrl: null, textOriginal: text, likeCount: 1, publishedAt: iso(hoursAgo) },
  });
  const calls: string[] = [];
  const get = async (path: string, params: Record<string, string>) => {
    calls.push(`${path}:${params.videoId ?? params.forHandle ?? params.playlistId ?? ""}:${params.pageToken ?? ""}`);
    if (path === "channels") return { status: 200, body: { items: [{ id: "UC1", snippet: { title: "Kênh A" }, contentDetails: { relatedPlaylists: { uploads: "UU1" } } }] } };
    if (path === "playlistItems") {
      return { status: 200, body: { items: ["v1", "v2", "v3"].map((v) => ({ snippet: { title: `Video ${v}`, resourceId: { videoId: v } } })) } };
    }
    if (path === "commentThreads" && params.videoId === "v1") {
      if (!params.pageToken) {
        return { status: 200, body: { nextPageToken: "p2", items: [{ snippet: { topLevelComment: c("a", "An", 1) } }, { snippet: { topLevelComment: c("b", "Bình", 5) } }] } };
      }
      return { status: 200, body: { nextPageToken: "p3", items: [{ snippet: { topLevelComment: c("c", "Cường", 30) } }] } };
    }
    if (path === "commentThreads" && params.videoId === "v2") {
      // Luồng cũ nhưng có trả lời mới.
      return { status: 200, body: { items: [{ snippet: { topLevelComment: c("d", "Dũng", 50) }, replies: { comments: [c("e", "An", 2, "trả lời")] } }] } };
    }
    return { status: 403, body: { error: { errors: [{ reason: "commentsDisabled" }] } } };
  };

  it("lấy bình luận mới hơn mốc, dừng khi gặp bình luận cũ, bỏ qua video tắt bình luận", async () => {
    const r = await fetchChannelComments(get, { kind: "handle", value: "@a" }, { hours: 24, maxVideos: 20, now });
    expect(r.channel).toEqual({ id: "UC1", title: "Kênh A" });
    expect(r.videos_checked).toBe(3);
    expect(r.videos_no_comments).toBe(1);
    expect(r.comments.map((x) => x.id)).toEqual(["a", "e", "b"]);
    expect(r.comments.find((x) => x.id === "e")?.is_reply).toBe(true);
    expect(calls.filter((x) => x.startsWith("commentThreads:v1:p3"))).toHaveLength(0);
  });

  it("báo lỗi tiếng Việt khi hết hạn mức", async () => {
    const bad = async () => ({ status: 403, body: { error: { errors: [{ reason: "quotaExceeded" }] } } });
    await expect(fetchChannelComments(bad, { kind: "id", value: "UC1" }, { hours: 24, maxVideos: 5, now })).rejects.toThrow(/hạn mức/);
  });
});
