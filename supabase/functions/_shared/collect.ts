// Lấy danh sách bài báo của một kênh nguồn: tự dò RSS → sitemap → đọc HTML.
import {
  feedTitle,
  isYouTube,
  youtubeFeedFromPage,
  youtubeFeedFromUrl,
  categoryFromUrl,
  discoverFeedLinks,
  extractArticleLinks,
  extractNavSections,
  extractRssIndex,
  type SectionOption,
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
  /** Kênh là một chuyên mục: chỉ lấy tin của chuyên mục, không lấy RSS/sitemap của cả trang. */
  section?: boolean;
}

export interface CollectResult {
  items: ParsedItem[];
  method: Exclude<Method, "auto">;
  feed_url: string | null;
  /** Tên kênh (YouTube) đọc từ RSS, nếu có. */
  title?: string | null;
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
  if (isYouTube(src.url)) return await collectYouTube(src, fetcher);
  if (src.method === "rss" && src.feed_url) {
    const r = await tryGet(fetcher, src.feed_url);
    const items = r && looksLikeFeed(r.body) ? parseFeed(r.body, r.url) : [];
    if (items.length) return { ...finish(items, "rss", src.feed_url), title: feedTitle(r!.body) };
  }
  if (src.method === "sitemap" && src.feed_url) {
    const items = await readSitemap(fetcher, src.feed_url);
    if (items.length) return finish(items, "sitemap", src.feed_url);
  }

  if (src.section) return await collectSection(src, fetcher);

  const page = await fetcher(src.url).catch((e) => {
    throw new Error(`Không mở được trang: ${e instanceof Error ? e.message : String(e)}`);
  });
  const ok = page.status >= 200 && page.status < 300;

  // 1. Link người dùng nhập chính là RSS hoặc sitemap.
  if (ok && looksLikeFeed(page.body)) {
    const items = parseFeed(page.body, page.url);
    if (items.length) return { ...finish(items, "rss", page.url), title: feedTitle(page.body) };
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

// ---------------------------------------------------------------------------
// Chuyên mục
// ---------------------------------------------------------------------------

/** Chuyên mục của bài (từ đường link) có khớp với chuyên mục đang quét không. */
function slugOf(url: string): string {
  return new URL(url).pathname.split("/").filter(Boolean).pop()?.replace(/\.(s?html?)$/i, "").toLowerCase() ?? "";
}
function inSection(itemUrl: string, slug: string): boolean | null {
  const c = categoryFromUrl(itemUrl)?.toLowerCase().replace(/ /g, "-");
  if (!c) return null;
  return c === slug || c.startsWith(slug) || slug.startsWith(c);
}

/** Bỏ RSS "giả": link có tên chuyên mục nhưng thực ra trả về tin của cả trang. */
export function feedMatchesSection(items: ParsedItem[], sectionUrl: string): boolean {
  const slug = slugOf(sectionUrl);
  const known = items.map((i) => inSection(i.url, slug)).filter((x): x is boolean => x !== null);
  if (!slug || known.length < 5) return true;
  return known.filter(Boolean).length / known.length >= 0.5;
}

/** Với link đọc từ trang: nếu đoán được chuyên mục, chỉ giữ bài đúng chuyên mục. */
function keepSectionLinks(items: ParsedItem[], sectionUrl: string): ParsedItem[] {
  const slug = slugOf(sectionUrl);
  const matched = items.filter((i) => inSection(i.url, slug) === true);
  const known = items.filter((i) => inSection(i.url, slug) !== null).length;
  return known >= 5 && matched.length >= 3 ? matched : items;
}

async function collectSection(src: SourceInput, fetcher: Fetcher): Promise<CollectResult> {
  if (src.feed_url) {
    const items = await readFeed(fetcher, src.feed_url);
    if (items.length) return finish(items, "rss", src.feed_url);
  }
  const page = await fetcher(src.url).catch((e) => {
    throw new Error(`Không mở được trang chuyên mục: ${e instanceof Error ? e.message : String(e)}`);
  });
  const ok = page.status >= 200 && page.status < 300;
  if (ok && looksLikeFeed(page.body)) {
    const items = parseFeed(page.body, page.url);
    if (items.length) return finish(items, "rss", page.url);
  }
  // RSS riêng của chuyên mục: link RSS trong trang có chứa tên chuyên mục, hoặc dạng WordPress …/feed/.
  const slug = new URL(src.url).pathname.split("/").filter(Boolean).pop()?.replace(/\.(s?html?)$/i, "").toLowerCase() ?? "";
  const candidates = ok ? discoverFeedLinks(page.body, page.url).filter((f) => slug && f.toLowerCase().includes(slug)) : [];
  candidates.push(src.url.replace(/\/?$/, "/") + "feed/");
  for (const feed of candidates.slice(0, 3)) {
    const items = await readFeed(fetcher, feed);
    if (items.length && feedMatchesSection(items, src.url)) return finish(items, "rss", feed);
  }
  if (ok) {
    const items = keepSectionLinks(extractArticleLinks(page.body, page.url), src.url);
    if (items.length) return finish(items, "html", null);
    throw new Error("Không tìm thấy bài báo nào trong chuyên mục này.");
  }
  throw new Error(
    page.status === 403 || page.status === 401 ? `Trang chặn truy cập tự động (${page.status}).` : `Trang trả về lỗi ${page.status}.`,
  );
}

const RSS_INDEX_PATHS = ["/rss", "/rss.html", "/rss/", "/tin-rss.html", "/rss-feeds", "/feeds"];

/** Dò các chuyên mục của một trang báo: ưu tiên trang danh sách RSS, sau đó menu của trang. */
export async function listSections(siteUrl: string, fetcher: Fetcher = defaultFetcher): Promise<{ site: string; sections: SectionOption[] }> {
  const home = await fetcher(siteUrl).catch(() => null);
  const ok = !!home && home.status >= 200 && home.status < 300;
  const base = ok ? home!.url : siteUrl;
  const origin = new URL(base).origin;

  // Trang danh sách RSS: link có chữ "rss" trên trang chủ + các đường dẫn hay gặp.
  const indexUrls = new Set<string>();
  if (ok) {
    for (const m of home!.body.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      if (/rss/i.test(m[1]) && !/\.(rss|xml)(\?|$)/i.test(m[1])) {
        try {
          const u = new URL(m[1], base);
          if (u.hostname.replace(/^www\./, "") === new URL(base).hostname.replace(/^www\./, "")) indexUrls.add(u.toString());
        } catch { /* bỏ qua */ }
      }
    }
  }
  for (const p of RSS_INDEX_PATHS) indexUrls.add(origin + p);

  let feeds: SectionOption[] = [];
  for (const u of [...indexUrls].slice(0, 6)) {
    const r = await tryGet(fetcher, u);
    if (!r || looksLikeFeed(r.body)) continue;
    const found = extractRssIndex(r.body, r.url);
    if (found.length >= 3) {
      feeds = found;
      break;
    }
  }

  const nav = ok ? extractNavSections(home!.body, base) : [];
  // RSS mà tên chỉ đoán từ đường link (không dấu): lấy tên có dấu từ menu nếu cùng đường dẫn.
  const navByPath = new Map(nav.map((n) => [new URL(n.url).pathname.replace(/\/+$/, "").toLowerCase(), n.name]));
  feeds = feeds.map((f) => {
    const path = new URL(f.url).pathname.replace(/\/(feed|rss)\/?$/i, "").replace(/\.(rss|xml)$/i, "").replace(/\/+$/, "").toLowerCase();
    const navName = navByPath.get(path);
    return navName ? { ...f, name: navName } : f;
  });
  const feedNames = new Set(feeds.map((f) => f.name.toLowerCase()));
  const feedPaths = new Set(feeds.map((f) => new URL(f.url).pathname.replace(/\/(feed|rss)\/?$/i, "").replace(/\/+$/, "").toLowerCase()));
  const sections = [
    ...feeds,
    ...nav.filter((n) => !feedNames.has(n.name.toLowerCase()) && !feedPaths.has(new URL(n.url).pathname.replace(/\/+$/, "").toLowerCase())),
  ];
  if (!sections.length && !ok) throw new Error(home ? `Trang trả về lỗi ${home.status}.` : "Không mở được trang.");
  return { site: base, sections: sections.slice(0, 120) };
}

// ---------------------------------------------------------------------------
// Kênh YouTube: mỗi kênh/playlist có RSS videos.xml (15 video mới nhất).
// ---------------------------------------------------------------------------

async function collectYouTube(src: SourceInput, fetcher: Fetcher): Promise<CollectResult> {
  let feed = src.feed_url ?? youtubeFeedFromUrl(src.url);
  if (!feed) {
    const page = await fetcher(src.url).catch((e) => {
      throw new Error(`Không mở được trang YouTube: ${e instanceof Error ? e.message : String(e)}`);
    });
    if (page.status < 200 || page.status >= 300) throw new Error(`YouTube trả về lỗi ${page.status}.`);
    feed = youtubeFeedFromPage(page.body);
    if (!feed) throw new Error("Không tìm thấy kênh YouTube ở link này. Hãy dán link trang kênh, ví dụ youtube.com/@tenkenh.");
  }
  const r = await tryGet(fetcher, feed);
  const items = r && looksLikeFeed(r.body) ? parseFeed(r.body, r.url) : [];
  if (!items.length) throw new Error("Kênh YouTube chưa có video nào, hoặc YouTube không trả về danh sách video.");
  const title = r!.body.match(/<feed[\s\S]*?<title>([^<]{1,120})<\/title>/)?.[1]?.trim() ?? null;
  return { ...finish(items.map((i) => ({ ...i, category: "Video" })), "rss", feed), title };
}
