// Lấy danh sách bài báo của một kênh nguồn: tự dò RSS → sitemap → đọc HTML.
import {
  discoverFeedLinks,
  extractArticleLinks,
  looksLikeFeed,
  looksLikeSitemap,
  parseFeed,
  parseSitemap,
  pickSitemaps,
  type ParsedItem,
} from "./parse.ts";

export type Method = "auto" | "rss" | "sitemap" | "html";

export interface SourceInput {
  url: string;
  method: Method;
  feed_url: string | null;
}

export interface CollectResult {
  items: ParsedItem[];
  method: Exclude<Method, "auto">;
  feed_url: string | null;
}

export interface FetchResult {
  status: number;
  body: string;
  url: string;
}

export type Fetcher = (url: string) => Promise<FetchResult>;

const MAX_BYTES = 6 * 1024 * 1024;
const MAX_ITEMS = 60;

export const defaultFetcher: Fetcher = async (url) => {
  const res = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(15000),
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,application/rss+xml,*/*;q=0.8",
      "Accept-Language": "vi,en;q=0.8",
    },
  });
  const buf = await res.arrayBuffer();
  const body = new TextDecoder("utf-8").decode(buf.byteLength > MAX_BYTES ? buf.slice(0, MAX_BYTES) : buf);
  return { status: res.status, body, url: res.url || url };
};

function finish(items: ParsedItem[], method: CollectResult["method"], feed_url: string | null): CollectResult {
  const sorted = [...items].sort((a, b) => (b.published_at ?? "").localeCompare(a.published_at ?? ""));
  return { items: sorted.slice(0, MAX_ITEMS), method, feed_url };
}

async function tryGet(fetcher: Fetcher, url: string): Promise<FetchResult | null> {
  try {
    const r = await fetcher(url);
    return r.status >= 200 && r.status < 300 ? r : null;
  } catch {
    return null;
  }
}

async function readFeed(fetcher: Fetcher, url: string): Promise<ParsedItem[]> {
  const r = await tryGet(fetcher, url);
  if (!r || !looksLikeFeed(r.body)) return [];
  return parseFeed(r.body, r.url);
}

async function readSitemap(fetcher: Fetcher, url: string, depth = 0): Promise<ParsedItem[]> {
  const r = await tryGet(fetcher, url);
  if (!r || !looksLikeSitemap(r.body)) return [];
  const sm = parseSitemap(r.body, r.url);
  if (sm.kind === "urlset") return sm.items;
  if (sm.kind === "index" && depth < 2) {
    const out: ParsedItem[] = [];
    for (const child of pickSitemaps(sm.sitemaps)) out.push(...(await readSitemap(fetcher, child, depth + 1)));
    return out;
  }
  return [];
}

const FEED_PATHS = ["/rss", "/feed", "/rss.xml", "/feed.xml", "/index.rss", "/rss/home.rss", "/rss/tin-moi-nhat.rss", "/feeds/posts/default"];
const SITEMAP_PATHS = ["/news-sitemap.xml", "/sitemap_news.xml", "/sitemap-news.xml", "/sitemap.xml"];

// method/feed_url là cách lấy đã dò được ở lần quét trước: thử lại trước cho nhanh,
// nếu không được thì dò lại từ đầu.
export async function collectSource(src: SourceInput, fetcher: Fetcher = defaultFetcher): Promise<CollectResult> {
  if (src.method === "rss" && src.feed_url) {
    const items = await readFeed(fetcher, src.feed_url);
    if (items.length) return finish(items, "rss", src.feed_url);
  }
  if (src.method === "sitemap" && src.feed_url) {
    const items = await readSitemap(fetcher, src.feed_url);
    if (items.length) return finish(items, "sitemap", src.feed_url);
  }

  const page = await fetcher(src.url).catch((e) => {
    throw new Error(`Không mở được trang: ${e instanceof Error ? e.message : String(e)}`);
  });
  const ok = page.status >= 200 && page.status < 300;

  // 1. Link người dùng nhập chính là RSS hoặc sitemap.
  if (ok && looksLikeFeed(page.body)) {
    const items = parseFeed(page.body, page.url);
    if (items.length) return finish(items, "rss", page.url);
  }
  if (ok && looksLikeSitemap(page.body)) {
    const items = await readSitemap(fetcher, page.url);
    if (items.length) return finish(items, "sitemap", page.url);
  }

  const origin = new URL(ok ? page.url : src.url).origin;

  // 2. RSS được khai báo trong trang.
  {
    if (ok) {
      for (const feed of discoverFeedLinks(page.body, page.url).slice(0, 3)) {
        const items = await readFeed(fetcher, feed);
        if (items.length) return finish(items, "rss", feed);
      }
    }
    // 3. Các đường dẫn RSS hay gặp (thử cả khi trang chủ chặn truy cập).
    for (const p of FEED_PATHS) {
      const items = await readFeed(fetcher, origin + p);
      if (items.length) return finish(items, "rss", origin + p);
    }
  }

  // 4. Sitemap.
  {
    for (const p of SITEMAP_PATHS) {
      const items = await readSitemap(fetcher, origin + p);
      if (items.length) return finish(items, "sitemap", origin + p);
    }
  }

  // 5. Đọc link bài trên trang chủ.
  if (ok) {
    const items = extractArticleLinks(page.body, page.url);
    if (items.length) return finish(items, "html", null);
    throw new Error("Không tìm thấy bài báo nào trên trang (không có RSS, sitemap hay link bài).");
  }
  throw new Error(
    page.status === 403 || page.status === 401
      ? `Trang chặn truy cập tự động (${page.status}).`
      : `Trang trả về lỗi ${page.status}.`,
  );
}
