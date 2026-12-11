// Lấy bình luận gần đây của một kênh YouTube qua YouTube Data API v3 (API key của người dùng).
// Cách làm: tìm kênh → lấy danh sách video mới nhất của kênh → với từng video, lấy bình luận
// mới nhất trước và dừng khi gặp bình luận cũ hơn mốc thời gian cần lấy.

const API = "https://www.googleapis.com/youtube/v3";

export type ChannelQuery =
  | { kind: "id"; value: string }
  | { kind: "handle"; value: string }
  | { kind: "username"; value: string }
  | { kind: "video"; value: string };

export interface YtComment {
  id: string;
  video_id: string;
  video_title: string;
  author: string;
  author_url: string | null;
  author_channel_id: string | null;
  text: string;
  likes: number;
  published_at: string;
  is_reply: boolean;
}

export interface CommentsResult {
  channel: { id: string; title: string };
  /** "channel" = quét toàn kênh; "videos" = quét N video mới nhất. */
  mode: "channel" | "videos";
  /** Số video đã xem (chế độ "videos") hoặc số video có bình luận mới (chế độ "channel"). */
  videos_checked: number;
  videos_no_comments: number;
  comments: YtComment[];
  truncated: boolean;
  units_used: number;
}

export class YtError extends Error {
  /** Lỗi do YouTube không cho quét toàn kênh (không phải lỗi key/hạn mức): chuyển sang quét từng video. */
  constructor(message: string, public fallback = false) {
    super(message);
  }
}

/** Hiểu mọi kiểu người dùng nhập: link kênh, @tên, mã UC…, link RSS của kênh, link một video của kênh. */
export function parseChannelInput(raw: string): ChannelQuery | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^UC[\w-]{22}$/.test(s)) return { kind: "id", value: s };
  if (/^@[\w.\-·]{3,100}$/u.test(s)) return { kind: "handle", value: s };
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  if (host === "youtu.be") {
    const id = u.pathname.slice(1).split("/")[0];
    return /^[\w-]{11}$/.test(id) ? { kind: "video", value: id } : null;
  }
  if (host !== "youtube.com") return null;
  const cid = u.searchParams.get("channel_id");
  if (cid && /^UC[\w-]{22}$/.test(cid)) return { kind: "id", value: cid };
  const v = u.searchParams.get("v");
  if (u.pathname === "/watch" && v && /^[\w-]{11}$/.test(v)) return { kind: "video", value: v };
  const parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0] === "channel" && /^UC[\w-]{22}$/.test(parts[1] ?? "")) return { kind: "id", value: parts[1] };
  if (parts[0]?.startsWith("@")) return { kind: "handle", value: parts[0] };
  if (parts[0] === "user" && parts[1]) return { kind: "username", value: parts[1] };
  if ((parts[0] === "shorts" || parts[0] === "live") && /^[\w-]{11}$/.test(parts[1] ?? "")) return { kind: "video", value: parts[1] };
  // youtube.com/c/Ten: API không tra được trực tiếp; thử như @tên.
  if (parts[0] === "c" && parts[1]) return { kind: "handle", value: `@${parts[1]}` };
  return null;
}

/** Thông báo lỗi tiếng Việt cho các lỗi thường gặp của YouTube Data API. */
// deno-lint-ignore no-explicit-any
export function friendlyYtError(status: number, body: any): string {
  const reason: string = body?.error?.errors?.[0]?.reason ?? body?.error?.details?.[0]?.reason ?? "";
  const msg: string = body?.error?.message ?? "";
  if (reason === "quotaExceeded" || /quota/i.test(msg)) {
    return "Đã dùng hết hạn mức YouTube API của hôm nay (10.000 đơn vị/ngày). Hạn mức được làm mới vào khoảng 14–15 giờ chiều giờ Việt Nam.";
  }
  if (reason === "accessNotConfigured" || reason === "SERVICE_DISABLED" || /has not been used|is disabled/i.test(msg)) {
    return "API key này chưa bật “YouTube Data API v3”. Vào Google Cloud Console → APIs & Services → Library, tìm “YouTube Data API v3” và bấm Enable.";
  }
  if (reason === "keyInvalid" || reason === "API_KEY_INVALID" || /API key not valid/i.test(msg)) {
    return "API key YouTube không đúng. Kiểm tra lại key trong Google Cloud Console.";
  }
  if (reason === "API_KEY_HTTP_REFERRER_BLOCKED" || reason === "API_KEY_IP_ADDRESS_BLOCKED" || /referer|referrer|ip address/i.test(msg)) {
    return "API key này đang giới hạn theo trang web hoặc địa chỉ IP. Trong Google Cloud Console, sửa key: phần Application restrictions chọn “None” (vẫn có thể giới hạn chỉ dùng YouTube Data API v3).";
  }
  return `YouTube API báo lỗi ${status}${msg ? `: ${msg}` : ""}`;
}

type Getter = (path: string, params: Record<string, string>) => Promise<{ status: number; body: unknown }>;

export function makeGetter(key: string, fetcher: typeof fetch = fetch): Getter {
  return async (path, params) => {
    const qs = new URLSearchParams({ ...params, key });
    const r = await fetcher(`${API}/${path}?${qs}`);
    const body = await r.json().catch(() => ({}));
    return { status: r.status, body };
  };
}

/** Kiểm tra API key bằng một lệnh rẻ nhất (1 đơn vị). */
export async function checkKey(get: Getter): Promise<void> {
  const r = await get("channels", { part: "id", forHandle: "@YouTube" });
  if (r.status !== 200) throw new YtError(friendlyYtError(r.status, r.body));
}

// deno-lint-ignore no-explicit-any
type Must = (path: string, params: Record<string, string>) => Promise<any>;

/** Tìm kênh. */
async function resolveChannel(must: Must, query: ChannelQuery) {
  let chParams: Record<string, string>;
  if (query.kind === "video") {
    const v = await must("videos", { part: "snippet", id: query.value });
    const cid = v.items?.[0]?.snippet?.channelId;
    if (!cid) throw new YtError("Không tìm thấy video này.");
    chParams = { id: cid };
  } else if (query.kind === "id") chParams = { id: query.value };
  else if (query.kind === "handle") chParams = { forHandle: query.value };
  else chParams = { forUsername: query.value };
  const ch = await must("channels", { part: "snippet,contentDetails", ...chParams });
  const channel = ch.items?.[0];
  if (!channel) throw new YtError("Không tìm thấy kênh YouTube này. Thử dán link trang kênh (dạng youtube.com/@tenkenh).");
  const uploads: string | undefined = channel.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) throw new YtError("Kênh này không có video công khai.");
  return { channel: { id: channel.id as string, title: (channel.snippet?.title ?? channel.id) as string }, uploads };
}

/** Tìm kênh và các video mới nhất của kênh (mới nhất trước). */
async function channelAndVideos(must: Must, query: ChannelQuery, maxVideos: number) {
  const { channel, uploads } = await resolveChannel(must, query);
  const videos: { id: string; title: string; published_at: string | null }[] = [];
  let pageToken = "";
  while (videos.length < maxVideos) {
    const pl = await must("playlistItems", {
      part: "snippet",
      playlistId: uploads,
      maxResults: String(Math.min(50, maxVideos - videos.length)),
      ...(pageToken ? { pageToken } : {}),
    });
    for (const it of pl.items ?? []) {
      const id = it.snippet?.resourceId?.videoId;
      if (id) videos.push({ id, title: it.snippet?.title ?? id, published_at: it.snippet?.publishedAt ?? null });
    }
    pageToken = pl.nextPageToken ?? "";
    if (!pageToken || !(pl.items ?? []).length) break;
  }
  return { channel, videos };
}

function counted(get: Getter) {
  const st = { units: 0 };
  const call = async (path: string, params: Record<string, string>) => {
    st.units++;
    return await get(path, params);
  };
  const must: Must = async (path, params) => {
    const r = await call(path, params);
    if (r.status !== 200) throw new YtError(friendlyYtError(r.status, r.body));
    return r.body;
  };
  return { st, call, must };
}

/** N video mới nhất của một kênh. */
export async function fetchLatestVideos(get: Getter, query: ChannelQuery, n: number) {
  const { st, must } = counted(get);
  const r = await channelAndVideos(must, query, n);
  return { ...r, units_used: st.units };
}

export async function fetchChannelComments(
  get: Getter,
  query: ChannelQuery,
  opts: { hours: number; maxVideos: number; maxComments?: number; now?: number },
): Promise<CommentsResult> {
  const { st, call, must } = counted(get);
  const { channel, videos } = await channelAndVideos(must, query, opts.maxVideos);

  // 3. Bình luận mới hơn mốc thời gian.
  const now = opts.now ?? Date.now();
  const cutoff = now - opts.hours * 3600_000;
  const maxComments = opts.maxComments ?? 5000;
  const comments: YtComment[] = [];
  let noComments = 0;
  let truncated = false;

  // deno-lint-ignore no-explicit-any
  const toComment = (c: any, video: { id: string; title: string }, isReply: boolean): YtComment => ({
    id: c.id,
    video_id: video.id,
    video_title: video.title,
    author: c.snippet?.authorDisplayName ?? "(không tên)",
    author_url: c.snippet?.authorChannelUrl ?? null,
    author_channel_id: c.snippet?.authorChannelId?.value ?? null,
    text: c.snippet?.textOriginal ?? c.snippet?.textDisplay ?? "",
    likes: Number(c.snippet?.likeCount ?? 0),
    published_at: c.snippet?.publishedAt ?? "",
    is_reply: isReply,
  });

  const forVideo = async (video: { id: string; title: string }) => {
    let token = "";
    for (let page = 0; page < 10; page++) {
      if (comments.length >= maxComments) {
        truncated = true;
        return;
      }
      const r = await call("commentThreads", {
        part: "snippet,replies",
        videoId: video.id,
        order: "time",
        maxResults: "100",
        textFormat: "plainText",
        ...(token ? { pageToken: token } : {}),
      });
      if (r.status === 403 || r.status === 404) {
        // deno-lint-ignore no-explicit-any
        const reason = (r.body as any)?.error?.errors?.[0]?.reason ?? "";
        if (reason === "commentsDisabled" || reason === "videoNotFound" || r.status === 404) {
          noComments++;
          return;
        }
      }
      if (r.status !== 200) throw new YtError(friendlyYtError(r.status, r.body));
      // deno-lint-ignore no-explicit-any
      const body = r.body as any;
      let reachedOld = false;
      for (const t of body.items ?? []) {
        const top = t.snippet?.topLevelComment;
        // Các luồng xếp theo hoạt động mới nhất; một luồng cũ có thể có trả lời mới.
        const replies = (t.replies?.comments ?? []).filter((c: { snippet?: { publishedAt?: string } }) => Date.parse(c.snippet?.publishedAt ?? "") >= cutoff);
        const topNew = top && Date.parse(top.snippet?.publishedAt ?? "") >= cutoff;
        if (topNew) comments.push(toComment(top, video, false));
        for (const c of replies) comments.push(toComment(c, video, true));
        if (!topNew && !replies.length) reachedOld = true;
      }
      token = body.nextPageToken ?? "";
      if (reachedOld || !token) return;
    }
  };

  // Chạy 5 video một lúc.
  let next = 0;
  const worker = async () => {
    while (next < videos.length) await forVideo(videos[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(5, videos.length) }, worker));

  comments.sort((a, b) => b.published_at.localeCompare(a.published_at));
  return {
    channel,
    mode: "videos",
    videos_checked: videos.length,
    videos_no_comments: noComments,
    comments: comments.slice(0, maxComments),
    truncated,
    units_used: st.units,
  };
}

/**
 * Quét bình luận của TOÀN KÊNH (mọi video, cũ hay mới), chỉ lấy bình luận mới hơn mốc thời gian.
 * Dùng commentThreads với allThreadsRelatedToChannelId, xếp mới nhất trước, dừng khi gặp bình luận cũ.
 */
export async function fetchChannelCommentsAll(
  get: Getter,
  query: ChannelQuery,
  opts: { hours: number; maxComments?: number; now?: number },
): Promise<CommentsResult> {
  const { st, call, must } = counted(get);
  const { channel } = await resolveChannel(must, query);
  const cutoff = (opts.now ?? Date.now()) - opts.hours * 3600_000;
  const maxComments = opts.maxComments ?? 5000;
  // deno-lint-ignore no-explicit-any
  const raw: { c: any; videoId: string; isReply: boolean }[] = [];
  let token = "";
  let truncated = false;
  for (let page = 0; page < 80; page++) {
    const r = await call("commentThreads", {
      part: "snippet,replies",
      allThreadsRelatedToChannelId: channel.id,
      order: "time",
      maxResults: "100",
      textFormat: "plainText",
      ...(token ? { pageToken: token } : {}),
    });
    if (r.status !== 200) {
      // deno-lint-ignore no-explicit-any
      const reason: string = (r.body as any)?.error?.errors?.[0]?.reason ?? "";
      const hard = /quota|keyInvalid|accessNotConfigured|API_KEY|SERVICE_DISABLED/i.test(reason) || r.status === 429;
      throw new YtError(friendlyYtError(r.status, r.body), !hard);
    }
    // deno-lint-ignore no-explicit-any
    const body = r.body as any;
    let reachedOld = false;
    for (const t of body.items ?? []) {
      const top = t.snippet?.topLevelComment;
      const videoId: string = t.snippet?.videoId ?? top?.snippet?.videoId ?? "";
      const replies = (t.replies?.comments ?? []).filter((c: { snippet?: { publishedAt?: string } }) => Date.parse(c.snippet?.publishedAt ?? "") >= cutoff);
      const topNew = top && Date.parse(top.snippet?.publishedAt ?? "") >= cutoff;
      if (topNew) raw.push({ c: top, videoId, isReply: false });
      for (const c of replies) raw.push({ c, videoId, isReply: true });
      if (!topNew && !replies.length) reachedOld = true;
    }
    if (raw.length >= maxComments) {
      truncated = true;
      break;
    }
    token = body.nextPageToken ?? "";
    if (reachedOld || !token) break;
  }

  // Tên các video có bình luận (mỗi lần hỏi 50 video, tốn 1 đơn vị).
  const ids = [...new Set(raw.map((x) => x.videoId).filter(Boolean))];
  const titles = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 50) {
    const r = await call("videos", { part: "snippet", id: ids.slice(i, i + 50).join(","), maxResults: "50" });
    if (r.status !== 200) break;
    // deno-lint-ignore no-explicit-any
    for (const v of (r.body as any).items ?? []) titles.set(v.id, v.snippet?.title ?? v.id);
  }

  const comments: YtComment[] = raw.slice(0, maxComments).map(({ c, videoId, isReply }) => ({
    id: c.id,
    video_id: videoId,
    video_title: titles.get(videoId) ?? videoId,
    author: c.snippet?.authorDisplayName ?? "(không tên)",
    author_url: c.snippet?.authorChannelUrl ?? null,
    author_channel_id: c.snippet?.authorChannelId?.value ?? null,
    text: c.snippet?.textOriginal ?? c.snippet?.textDisplay ?? "",
    likes: Number(c.snippet?.likeCount ?? 0),
    published_at: c.snippet?.publishedAt ?? "",
    is_reply: isReply,
  }));
  comments.sort((a, b) => b.published_at.localeCompare(a.published_at));
  return { channel, mode: "channel", videos_checked: ids.length, videos_no_comments: 0, comments, truncated, units_used: st.units };
}
