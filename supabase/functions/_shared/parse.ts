// Đọc RSS/Atom, sitemap và trang HTML để lấy danh sách bài báo.
// Không phụ thuộc Deno hay Node: dùng được trong Edge Function và trong bài kiểm thử.
import { XMLParser } from "npm:fast-xml-parser@5";

export interface ParsedItem {
  url: string;
  title: string;
  summary: string | null;
  image_url: string | null;
  published_at: string | null;
  /** Chuyên mục của bài, nếu đoán được (từ RSS hoặc đường link). */
  category?: string | null;
}

export interface SitemapRef {
  loc: string;
  lastmod: string | null;
}

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  processEntities: true,
  htmlEntities: true,
});

// ---------------------------------------------------------------------------
// Tiện ích chung
// ---------------------------------------------------------------------------

function arr<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

// deno-lint-ignore no-explicit-any
function text(v: any): string {
  if (v === undefined || v === null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return text(v[0]);
  if (typeof v === "object") {
    if ("#text" in v) return text(v["#text"]);
    if ("__cdata" in v) return text(v["__cdata"]);
  }
  return "";
}

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

export function stripHtml(s: string, max = 500): string {
  let t = s
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  t = decodeEntities(decodeEntities(t)).replace(/\s+/g, " ").trim();
  if (t.length > max) t = t.slice(0, max - 1).replace(/\s+\S*$/, "") + "…";
  return t;
}

const TRACKING = /^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$)/i;

export function normalizeUrl(raw: string, base?: string): string | null {
  try {
    const u = new URL(decodeEntities(raw.trim()), base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
    return u.toString();
  } catch {
    return null;
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function parseDate(s: string | null | undefined): string | null {
  if (!s) return null;
  const d = new Date(s.trim());
  if (Number.isNaN(d.getTime())) return null;
  if (d.getTime() > Date.now() + 36 * 3600 * 1000) return null; // ngày tương lai vô lý
  if (d.getUTCFullYear() < 2000) return null;
  return d.toISOString();
}

function firstImg(html: string, base: string): string | null {
  const m = html.match(/<img[^>]+src\s*=\s*["']([^"']+)["']/i);
  return m ? normalizeUrl(m[1], base) : null;
}

export function titleFromSlug(url: string): string {
  try {
    const segs = new URL(url).pathname.split("/").filter(Boolean);
    let s = decodeURIComponent(segs[segs.length - 1] ?? "");
    s = s.replace(/\.(s?html?|php|aspx?|ece)$/i, "").replace(/[-_]?\d{5,}$/, "").replace(/[-_]+/g, " ").trim();
    return s ? s[0].toUpperCase() + s.slice(1) : url;
  } catch {
    return url;
  }
}

// ---------------------------------------------------------------------------
// Nhận dạng nội dung
// ---------------------------------------------------------------------------

export function looksLikeFeed(body: string): boolean {
  const head = body.slice(0, 2000);
  return /<(rss|feed|rdf:RDF)[\s>]/i.test(head);
}

export function looksLikeSitemap(body: string): boolean {
  const head = body.slice(0, 2000);
  return /<(urlset|sitemapindex)[\s>]/i.test(head);
}

// ---------------------------------------------------------------------------
// RSS / Atom
// ---------------------------------------------------------------------------

// deno-lint-ignore no-explicit-any
function mediaUrl(item: any, base: string): string | null {
  for (const key of ["media:content", "media:thumbnail", "enclosure", "media:group"]) {
    for (const m of arr(item[key])) {
      if (!m || typeof m !== "object") continue;
      if (key === "media:group") {
        const inner = mediaUrl(m, base);
        if (inner) return inner;
        continue;
      }
      const url = m["@_url"];
      const type = String(m["@_type"] ?? m["@_medium"] ?? "image");
      if (url && /image/i.test(type)) return normalizeUrl(url, base);
    }
  }
  return null;
}

export function parseFeed(body: string, baseUrl: string): ParsedItem[] {
  let doc;
  try {
    doc = xml.parse(body);
  } catch {
    return [];
  }
  const out: ParsedItem[] = [];

  const rssItems = [
    ...arr(doc?.rss?.channel?.item),
    ...arr(doc?.rss?.channel).flatMap((c) => arr(c?.item)),
    ...arr(doc?.["rdf:RDF"]?.item),
  ];
  const seen = new Set<string>();
  for (const it of rssItems) {
    if (!it || typeof it !== "object") continue;
    let link = text(it.link);
    if (!link && it.guid && String(it.guid?.["@_isPermaLink"] ?? "true") !== "false") link = text(it.guid);
    const url = link ? normalizeUrl(link, baseUrl) : null;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const rawDesc = text(it.description) || text(it["content:encoded"]);
    const title = stripHtml(text(it.title), 300) || titleFromSlug(url);
    out.push({
      url,
      title,
      summary: rawDesc ? stripHtml(rawDesc) || null : null,
      image_url: mediaUrl(it, url) ?? (rawDesc ? firstImg(decodeEntities(rawDesc), url) : null),
      published_at: parseDate(text(it.pubDate) || text(it["dc:date"]) || text(it.published)),
      category: categoryFromUrl(url) ?? firstCategory([...arr(it.category).map(text), text(it["dc:subject"])]),
    });
  }

  for (const e of arr(doc?.feed?.entry)) {
    if (!e || typeof e !== "object") continue;
    const links = arr(e.link);
    // deno-lint-ignore no-explicit-any
    const alt = links.find((l: any) => !l?.["@_rel"] || l["@_rel"] === "alternate") ?? links[0];
    const href = typeof alt === "string" ? alt : alt?.["@_href"];
    const url = href ? normalizeUrl(href, baseUrl) : null;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const rawDesc = text(e.summary) || text(e.content) || text(e["media:group"]?.["media:description"]);
    out.push({
      url,
      title: stripHtml(text(e.title), 300) || titleFromSlug(url),
      summary: rawDesc ? stripHtml(rawDesc) || null : null,
      image_url: mediaUrl(e, url) ?? (rawDesc ? firstImg(decodeEntities(rawDesc), url) : null),
      published_at: parseDate(text(e.published) || text(e.updated)),
      // deno-lint-ignore no-explicit-any
      category: categoryFromUrl(url) ?? firstCategory(arr(e.category).map((c: any) => c?.["@_label"] ?? c?.["@_term"] ?? text(c))),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Sitemap
// ---------------------------------------------------------------------------

export type SitemapResult =
  | { kind: "index"; sitemaps: SitemapRef[] }
  | { kind: "urlset"; items: ParsedItem[] }
  | { kind: "none" };

export function parseSitemap(body: string, baseUrl: string): SitemapResult {
  let doc;
  try {
    doc = xml.parse(body);
  } catch {
    return { kind: "none" };
  }
  if (doc?.sitemapindex) {
    const sitemaps = arr(doc.sitemapindex.sitemap)
      .map((s) => ({ loc: normalizeUrl(text(s?.loc), baseUrl) ?? "", lastmod: parseDate(text(s?.lastmod)) }))
      .filter((s) => s.loc);
    return { kind: "index", sitemaps };
  }
  if (doc?.urlset) {
    const items: ParsedItem[] = [];
    for (const u of arr(doc.urlset.url)) {
      const url = normalizeUrl(text(u?.loc), baseUrl);
      if (!url) continue;
      const news = u?.["news:news"];
      const img = arr(u?.["image:image"])[0];
      items.push({
        url,
        title: stripHtml(text(news?.["news:title"]), 300) || titleFromSlug(url),
        summary: null,
        image_url: img ? normalizeUrl(text(img?.["image:loc"]), url) : null,
        published_at: parseDate(text(news?.["news:publication_date"]) || text(u?.lastmod)),
        category: categoryFromUrl(url),
      });
    }
    return { kind: "urlset", items };
  }
  return { kind: "none" };
}

/** Chọn sitemap con phù hợp nhất: ưu tiên sitemap tin tức, sau đó mới nhất. */
export function pickSitemaps(list: SitemapRef[], max = 2): string[] {
  const score = (s: SitemapRef) => (/news/i.test(s.loc) ? 1 : 0);
  return [...list]
    .sort((a, b) => score(b) - score(a) || (b.lastmod ?? "").localeCompare(a.lastmod ?? ""))
    .slice(0, max)
    .map((s) => s.loc);
}

// ---------------------------------------------------------------------------
// HTML
// ---------------------------------------------------------------------------

/** Tìm link RSS/Atom được khai báo trong <head>. */
export function discoverFeedLinks(html: string, baseUrl: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/type\s*=\s*["']application\/(rss|atom)\+xml["']/i.test(tag)) continue;
    const href = tag.match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
    const url = href ? normalizeUrl(href, baseUrl) : null;
    if (url && !out.includes(url)) out.push(url);
  }
  return out;
}

const SKIP_PATH = /\/(tag|tags|topic|chu-de|category|categories|author|tac-gia|search|tim-kiem|login|dang-nhap|video|videos|podcast|contact|lien-he|about|gioi-thieu|privacy|terms)(\/|$)/i;

/** Đoán các link bài báo trên trang chủ khi trang không có RSS hay sitemap. */
export function extractArticleLinks(html: string, baseUrl: string, max = 60): ParsedItem[] {
  const baseHost = hostOf(baseUrl);
  const found = new Map<string, string>();
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = m[1];
    const href = attrs.match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!href || /^(#|mailto:|tel:|javascript:)/i.test(href)) continue;
    const url = normalizeUrl(href, baseUrl);
    if (!url || hostOf(url) !== baseHost) continue;
    const u = new URL(url);
    const path = u.pathname;
    if (path === "/" || SKIP_PATH.test(path)) continue;
    const looksArticle =
      /\.(s?html?|ece|php)$/i.test(path) || /\d{5,}/.test(path) || /\/\d{4}\/\d{1,2}\//.test(path) ||
      path.replace(/\/$/, "").split("/").pop()!.split("-").length >= 4;
    if (!looksArticle) continue;
    const titleAttr = attrs.match(/title\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
    let title = stripHtml(m[2], 300);
    if (title.length < 20) title = stripHtml(titleAttr, 300);
    if (title.length < 20) continue;
    const prev = found.get(url);
    if (!prev || title.length > prev.length) found.set(url, title);
  }
  return [...found.entries()].slice(0, max).map(([url, title]) => ({
    url,
    title,
    summary: null,
    image_url: null,
    published_at: null,
    category: categoryFromUrl(url),
  }));
}

// ---------------------------------------------------------------------------
// Lấy nội dung chính của một bài báo (để đưa cho AI)
// ---------------------------------------------------------------------------

const MAX_ARTICLE_CHARS = 30000;

export function extractArticleText(html: string): { text: string; truncated: boolean } {
  let h = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|figure|iframe)\b[\s\S]*?<\/\1>/gi, " ");

  // Ưu tiên khối <article> dài nhất, nếu có.
  const articles = [...h.matchAll(/<article\b[\s\S]*?<\/article>/gi)].map((m) => m[0]);
  if (articles.length) {
    const longest = articles.sort((a, b) => b.length - a.length)[0];
    if (stripHtml(longest, 1e9).length > 400) h = longest;
  }

  const paras: string[] = [];
  for (const m of h.matchAll(/<(p|h2|h3|li|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const t = stripHtml(m[2], 1e9);
    if (t.length >= 30 || (m[1].toLowerCase().startsWith("h") && t.length >= 8)) paras.push(t);
  }
  // Bỏ đoạn trùng (menu, chia sẻ…) xuất hiện nhiều lần.
  const seen = new Set<string>();
  let text = paras.filter((p) => (seen.has(p) ? false : (seen.add(p), true))).join("\n\n");
  if (text.length < 200) text = stripHtml(h, 1e9);

  const truncated = text.length > MAX_ARTICLE_CHARS;
  if (truncated) text = text.slice(0, MAX_ARTICLE_CHARS).replace(/\s+\S*$/, "");
  return { text, truncated };
}


// ---------------------------------------------------------------------------
// Chuyên mục
// ---------------------------------------------------------------------------

/** Làm gọn tên chuyên mục lấy từ RSS (bỏ mã máy, chuỗi quá dài; chữ hoa đầu). */
export function cleanCategory(raw: string): string | null {
  let t = stripHtml(raw, 200).replace(/\s+/g, " ").trim();
  if (t.includes("/")) t = t.split("/").filter(Boolean).pop() ?? "";
  if (/^[a-z0-9]+(-[a-z0-9]+)+$/.test(t)) t = t.replace(/-/g, " ");
  if (t.length < 2 || t.length > 40 || /^\d+$/.test(t)) return null;
  if (/[0-9a-f]{8}[- ][0-9a-f]{4}/i.test(t) || /^[0-9a-f]{16,}$/i.test(t)) return null; // mã máy (GUID)
  return t[0].toUpperCase() + t.slice(1);
}

function firstCategory(list: string[]): string | null {
  for (const c of list) {
    const v = c ? cleanCategory(c) : null;
    if (v) return v;
  }
  return null;
}

/** Tên dễ đọc từ đường link của RSS chuyên mục: …/the-gioi/feed → "The gioi", …/politics.xml → "Politics". */
export function nameFromFeedUrl(url: string): string {
  try {
    const segs = new URL(url).pathname.split("/").filter(Boolean)
      .map((x) => x.replace(/\.(rss|xml)$/i, ""))
      .filter((x) => !/^(feed|rss|atom|feeds|google-publisher|index)$/i.test(x));
    const last = segs.pop();
    if (!last || /^(latest|home|all|tin-moi-nhat|trang-chu)$/i.test(last)) return "Tất cả tin mới";
    const w = decodeURIComponent(last).replace(/[-_]+/g, " ");
    return w[0].toUpperCase() + w.slice(1);
  } catch {
    return url;
  }
}

const JUNK_SECTION = /(donat|advertis|register|news tips|send tips|privacy|subscri|newsletter|support|tip line|inquir|censor|help|login|log in|sign in|sign up|ad free|ad-free|shop|store|careers|terms|about|contact|liên hệ|quảng cáo|đăng nhập|đăng ký|^home$|^trang chủ$|^menu$|^more$|^xem thêm$)/i;

const NOT_CATEGORY = new Set([
  "news", "tin-tuc", "tin", "article", "articles", "story", "stories", "amp", "en", "vi", "post", "posts", "p",
  "a", "content", "detail", "chi-tiet", "bai-viet", "index", "www", "m", "mobile", "video", "videos",
]);

/** Đoán chuyên mục từ phần đầu đường link, ví dụ foxnews.com/politics/… → "Politics". */
export function categoryFromUrl(url: string): string | null {
  try {
    if (isSocial(url)) return "Facebook";
    const segs = new URL(url).pathname.split("/").filter(Boolean);
    if (segs.length < 2) return null;
    let seg = segs[0].toLowerCase();
    if (seg === "category" || seg === "section" || seg === "chuyen-muc") seg = (segs[1] ?? "").toLowerCase();
    if (!/^[a-z][a-z-]{1,30}$/.test(seg) || NOT_CATEGORY.has(seg)) return null;
    const words = seg.replace(/-/g, " ");
    return words[0].toUpperCase() + words.slice(1);
  } catch {
    return null;
  }
}

export interface SectionOption {
  name: string;
  url: string;
  feed_url: string | null;
}

const FEED_HREF = /(\.rss|\.xml|\/rss\/?|\/feed\/?|\/atom\/?)(\?.*)?$/i;

/** Trang liệt kê RSS (ví dụ vietnamnet.vn/rss): mỗi link .rss là một chuyên mục. */
export function extractRssIndex(html: string, baseUrl: string): SectionOption[] {
  const out = new Map<string, SectionOption>();
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = m[1].match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!href || !FEED_HREF.test(href)) continue;
    const feed = normalizeUrl(href, baseUrl);
    if (!feed || /sitemap/i.test(feed)) continue;
    let name = stripHtml(m[2], 80);
    if (!name || /^(rss|xml|feed|atom|subscribe)$/i.test(name) || name.length > 60) {
      name = stripHtml(m[1].match(/title\s*=\s*["']([^"']+)["']/i)?.[1] ?? "", 80);
    }
    name = name.replace(/^rss\s*[-:|]?\s*/i, "").trim();
    if (/^https?:\/\//i.test(name) || name.includes("/")) name = nameFromFeedUrl(feed);
    if (name.length < 2 || name.length > 60 || /^(rss|xml|feed|atom)$/i.test(name) || JUNK_SECTION.test(name)) continue;
    if (!out.has(feed)) out.set(feed, { name, url: feed, feed_url: feed });
  }
  return [...out.values()];
}

/** Link chuyên mục trên menu của trang (trong <nav>/<header>, hoặc cả trang nếu không có). */
export function extractNavSections(html: string, baseUrl: string, max = 60): SectionOption[] {
  const baseHost = hostOf(baseUrl);
  const blocks = [...html.matchAll(/<(nav|header)\b[\s\S]*?<\/\1>/gi)].map((m) => m[0]);
  const scope = blocks.length ? blocks.join("\n") : html;
  const out = new Map<string, SectionOption>();
  for (const m of scope.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = m[1].match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!href || /^(#|mailto:|tel:|javascript:)/i.test(href)) continue;
    const url = normalizeUrl(href, baseUrl);
    if (!url || hostOf(url) !== baseHost) continue;
    const u = new URL(url);
    if (u.search) continue;
    const segs = u.pathname.split("/").filter(Boolean);
    const isCat = segs.length === 1 || (segs.length === 2 && /^(category|section|chuyen-muc|tag)$/i.test(segs[0]) === true && segs[0].toLowerCase() !== "tag");
    if (!isCat) continue;
    const last = segs[segs.length - 1].replace(/\.(s?html?|htm)$/i, "");
    if (!/^[a-z0-9][a-z0-9-]{1,40}$/i.test(last) || /\d{4,}/.test(last)) continue;
    if (SKIP_PATH.test("/" + last + "/") || /^(rss|feed|lien-he|contact|about|login|dang-ky|register|subscribe|newsletter|podcasts?|games?|shop|store|weather|thoi-tiet)$/i.test(last)) continue;
    const name = stripHtml(m[2], 80) || stripHtml(m[1].match(/title\s*=\s*["']([^"']+)["']/i)?.[1] ?? "", 80);
    if (name.length < 2 || name.length > 40 || JUNK_SECTION.test(name)) continue;
    if (!out.has(url)) out.set(url, { name, url, feed_url: null });
    if (out.size >= max) break;
  }
  return [...out.values()];
}


// ---------------------------------------------------------------------------
// YouTube
// ---------------------------------------------------------------------------

export function isYouTube(url: string): boolean {
  const h = hostOf(url);
  return h === "youtube.com" || h === "m.youtube.com" || h === "youtu.be" || h === "music.youtube.com";
}

/** Link RSS của kênh/playlist nếu đọc được ngay từ đường link (không cần mở trang). */
export function youtubeFeedFromUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.pathname.startsWith("/feeds/videos.xml")) return u.toString();
    const list = u.searchParams.get("list");
    if (list && u.pathname === "/playlist") return `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(list)}`;
    const m = u.pathname.match(/^\/channel\/(UC[\w-]{22})/);
    if (m) return `https://www.youtube.com/feeds/videos.xml?channel_id=${m[1]}`;
  } catch { /* bỏ qua */ }
  return null;
}

/** Tìm mã kênh (UC…) trong trang kênh YouTube. */
export function youtubeFeedFromPage(html: string): string | null {
  const direct = html.match(/https:\/\/www\.youtube\.com\/feeds\/videos\.xml\?channel_id=(UC[\w-]{22})/);
  if (direct) return `https://www.youtube.com/feeds/videos.xml?channel_id=${direct[1]}`;
  const id = html.match(/"(?:externalId|channelId|browseId)":"(UC[\w-]{22})"/)?.[1] ??
    html.match(/<meta itemprop="(?:identifier|channelId)" content="(UC[\w-]{22})"/)?.[1];
  return id ? `https://www.youtube.com/feeds/videos.xml?channel_id=${id}` : null;
}


// ---------------------------------------------------------------------------
// Mạng xã hội (bài lấy qua dịch vụ tạo RSS như rss.app)
// ---------------------------------------------------------------------------

export function isSocial(url: string): boolean {
  const h = hostOf(url);
  return h === "facebook.com" || h === "m.facebook.com" || h === "fb.com" || h === "fb.watch" || h.endsWith(".facebook.com");
}

/** Tên nguồn trong RSS/Atom (thẻ <title> đầu tiên của kênh). */
export function feedTitle(body: string): string | null {
  const m = body.match(/<(?:channel|feed)\b[\s\S]*?<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m) return null;
  const t = stripHtml(m[1].replace(/^<!\[CDATA\[|\]\]>$/g, ""), 120).replace(/\s*\|\s*Facebook$/i, "").trim();
  return t.length >= 2 ? t : null;
}
