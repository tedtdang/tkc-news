import { describe, expect, it } from "vitest";
import { collectSource, type Fetcher } from "../supabase/functions/_shared/collect.ts";

function fakeWeb(pages: Record<string, { status?: number; body: string }>): { fetcher: Fetcher; calls: string[] } {
  const calls: string[] = [];
  const fetcher: Fetcher = async (url) => {
    calls.push(url);
    const p = pages[url];
    return p ? { status: p.status ?? 200, body: p.body, url } : { status: 404, body: "not found", url };
  };
  return { fetcher, calls };
}

const feed = (n: number, host = "https://site.com") =>
  `<rss><channel>${Array.from({ length: n }, (_, i) =>
    `<item><title>Tin số ${i}</title><link>${host}/tin-${i}.html</link><pubDate>Sun, 30 Nov 2025 0${i % 10}:00:00 GMT</pubDate></item>`).join("")}</channel></rss>`;

describe("collectSource", () => {
  it("dùng RSS khai báo trong trang chủ", async () => {
    const { fetcher } = fakeWeb({
      "https://site.com/": { body: '<head><link type="application/rss+xml" href="/feed/x.rss"></head>' },
      "https://site.com/feed/x.rss": { body: feed(3) },
    });
    const r = await collectSource({ url: "https://site.com/", method: "auto", feed_url: null }, fetcher);
    expect(r.method).toBe("rss");
    expect(r.feed_url).toBe("https://site.com/feed/x.rss");
    expect(r.items.map((i) => i.title)).toEqual(["Tin số 2", "Tin số 1", "Tin số 0"]);
  });

  it("dùng lại RSS đã dò được lần trước mà không mở trang chủ", async () => {
    const { fetcher, calls } = fakeWeb({ "https://site.com/feed/x.rss": { body: feed(2) } });
    const r = await collectSource({ url: "https://site.com/", method: "rss", feed_url: "https://site.com/feed/x.rss" }, fetcher);
    expect(r.items).toHaveLength(2);
    expect(calls).toEqual(["https://site.com/feed/x.rss"]);
  });

  it("thử đường dẫn RSS quen thuộc khi trang chủ chặn truy cập", async () => {
    const { fetcher } = fakeWeb({
      "https://blocked.com/": { status: 403, body: "Forbidden" },
      "https://blocked.com/feed": { body: feed(1, "https://blocked.com") },
    });
    const r = await collectSource({ url: "https://blocked.com/", method: "auto", feed_url: null }, fetcher);
    expect(r.method).toBe("rss");
    expect(r.feed_url).toBe("https://blocked.com/feed");
  });

  it("dùng sitemap khi không có RSS", async () => {
    const { fetcher } = fakeWeb({
      "https://s.com/": { body: "<html><body>no links</body></html>" },
      "https://s.com/sitemap.xml": {
        body: '<sitemapindex><sitemap><loc>https://s.com/news-sitemap-1.xml</loc></sitemap></sitemapindex>',
      },
      "https://s.com/news-sitemap-1.xml": {
        body: "<urlset><url><loc>https://s.com/a-big-story-about-things</loc></url></urlset>",
      },
    });
    const r = await collectSource({ url: "https://s.com/", method: "auto", feed_url: null }, fetcher);
    expect(r.method).toBe("sitemap");
    expect(r.items[0].title).toBe("A big story about things");
  });

  it("đọc link bài trên trang khi không có RSS hay sitemap", async () => {
    const { fetcher } = fakeWeb({
      "https://h.com/": { body: '<a href="/bai-viet-moi-nhat-hom-nay-123456.html">Bài viết mới nhất của hôm nay</a>' },
    });
    const r = await collectSource({ url: "https://h.com/", method: "auto", feed_url: null }, fetcher);
    expect(r.method).toBe("html");
    expect(r.items).toHaveLength(1);
  });

  it("báo lỗi dễ hiểu khi trang chặn và không có cách nào khác", async () => {
    const { fetcher } = fakeWeb({ "https://no.com/": { status: 403, body: "x" } });
    await expect(collectSource({ url: "https://no.com/", method: "auto", feed_url: null }, fetcher))
      .rejects.toThrow("Trang chặn truy cập tự động (403).");
  });
});

import { listSections } from "../supabase/functions/_shared/collect.ts";
import { categoryFromUrl, extractNavSections, extractRssIndex, parseFeed } from "../supabase/functions/_shared/parse.ts";

describe("chuyên mục", () => {
  it("đoán chuyên mục từ link và từ RSS", () => {
    expect(categoryFromUrl("https://www.foxnews.com/politics/some-story")).toBe("Politics");
    expect(categoryFromUrl("https://www.breitbart.com/politics/2026/12/01/x/")).toBe("Politics");
    expect(categoryFromUrl("https://www.thegatewaypundit.com/2026/12/story/")).toBeNull();
    expect(categoryFromUrl("https://vietnamnet.vn/bai-viet-123.html")).toBeNull();
    expect(categoryFromUrl("https://site.com/category/world-news/story")).toBe("World news");
    const [it] = parseFeed('<rss><channel><item><title>T</title><link>https://a.com/x-1.html</link><category><![CDATA[Thời sự]]></category></item></channel></rss>', "https://a.com/rss");
    expect(it.category).toBe("Thời sự");
  });

  it("đọc trang danh sách RSS", () => {
    const html = `<ul><li><a href="/rss/thoi-su.rss">Thời sự</a></li><li><a href="/rss/the-gioi.rss" title="Thế giới">RSS</a></li>
      <li><a href="https://feeds.example.com/kinh-doanh.xml">RSS - Kinh doanh</a></li><li><a href="/sitemap.xml">Sitemap</a></li></ul>`;
    expect(extractRssIndex(html, "https://vnn.vn/rss").map((s) => [s.name, s.feed_url])).toEqual([
      ["Thời sự", "https://vnn.vn/rss/thoi-su.rss"],
      ["Thế giới", "https://vnn.vn/rss/the-gioi.rss"],
      ["Kinh doanh", "https://feeds.example.com/kinh-doanh.xml"],
    ]);
  });

  it("đọc menu chuyên mục", () => {
    const html = `<header><nav><a href="/">Trang chủ</a><a href="/thoi-su">Thời sự</a><a href="/the-gioi/">Thế giới</a>
      <a href="/category/politics/">Politics</a><a href="/tag/abc">Tag ABC</a><a href="/lien-he">Liên hệ</a>
      <a href="https://other.com/x">Khác</a><a href="/bai-viet-dai-123456.html">Một bài báo dài</a></nav></header><a href="/footer-link">Footer</a>`;
    expect(extractNavSections(html, "https://site.vn/").map((s) => s.name)).toEqual(["Thời sự", "Thế giới", "Politics"]);
  });

  it("listSections: ưu tiên trang RSS, thêm mục menu chưa có", async () => {
    const pages: Record<string, string> = {
      "https://vnn.vn/": '<header><a href="/thoi-su">Thời sự</a><a href="/giai-tri">Giải trí</a></header><footer><a href="/rss-feeds.html">RSS</a></footer>',
      "https://vnn.vn/rss-feeds.html": '<a href="/rss/thoi-su.rss">Thời sự</a><a href="/rss/the-gioi.rss">Thế giới</a><a href="/rss/kinh-doanh.rss">Kinh doanh</a>',
    };
    const fetcher = async (url: string) => (pages[url] ? { status: 200, body: pages[url], url } : { status: 404, body: "", url });
    const r = await listSections("https://vnn.vn/", fetcher);
    expect(r.sections.map((s) => [s.name, !!s.feed_url])).toEqual([
      ["Thời sự", true], ["Thế giới", true], ["Kinh doanh", true], ["Giải trí", false],
    ]);
  });

  it("quét một chuyên mục: dùng RSS riêng, không lấy RSS cả trang", async () => {
    const feed = (n: string) => `<rss><channel><item><title>${n}</title><link>https://wp.com/${n}-story-here/</link></item></channel></rss>`;
    const pages: Record<string, string> = {
      "https://wp.com/category/politics/": '<head><link type="application/rss+xml" href="https://wp.com/feed/"><link type="application/rss+xml" href="https://wp.com/category/politics/feed/"></head>',
      "https://wp.com/category/politics/feed/": feed("politics"),
      "https://wp.com/feed/": feed("all"),
    };
    const fetcher = async (url: string) => (pages[url] ? { status: 200, body: pages[url], url } : { status: 404, body: "", url });
    const r = await collectSource({ url: "https://wp.com/category/politics/", method: "auto", feed_url: null, section: true }, fetcher);
    expect(r.feed_url).toBe("https://wp.com/category/politics/feed/");
    expect(r.items[0].title).toBe("politics");
  });
});

describe("chuyên mục – các trường hợp thật", () => {
  it("bỏ mã GUID trong RSS, lấy chuyên mục từ link", () => {
    const [it] = parseFeed('<rss><channel><item><title>T</title><link>https://www.foxnews.com/sports/x-story</link><category>06f7ff95-c440-5729-a9b1-28722f1eef9d</category><category>fox-news/sports/nfl</category></item></channel></rss>', "https://x.com/rss");
    expect(it.category).toBe("Sports");
    const [it2] = parseFeed('<rss><channel><item><title>T</title><link>https://www.foxnews.com/sports/x-story</link><category>06f7ff95-c440-5729-a9b1-28722f1eef9d</category></item></channel></rss>', "https://x.com/rss");
    expect(it2.category).toBe("Sports");
  });

  it("đặt tên RSS khi chữ của link là đường link, lấy tên có dấu từ menu", async () => {
    const pages: Record<string, string> = {
      "https://tt.net/": '<header><a href="/the-gioi">Thế giới</a><a href="/donate">Please Donate</a><a href="/home">Home</a></header><a href="/rss">RSS</a>',
      "https://tt.net/rss": '<a href="https://tt.net/feed">https://tt.net/feed</a><a href="https://tt.net/the-gioi/feed">https://tt.net/the-gioi/feed</a><a href="https://tt.net/kinh-te/feed">https://tt.net/kinh-te/feed</a>',
    };
    const fetcher = async (url: string) => (pages[url] ? { status: 200, body: pages[url], url } : { status: 404, body: "", url });
    const r = await listSections("https://tt.net/", fetcher);
    expect(r.sections.map((s) => s.name)).toEqual(["Tất cả tin mới", "Thế giới", "Kinh te"]);
  });
});

describe("chuyên mục – RSS giả", () => {
  it("bỏ RSS trả về tin cả trang, đọc trang chuyên mục thay thế", async () => {
    const mixed = `<rss><channel>${["sports", "weather", "politics", "sports", "media", "world"].map((c, i) =>
      `<item><title>t${i}</title><link>https://bb.com/${c}/2026/12/01/story-${i}/</link></item>`).join("")}</channel></rss>`;
    const sectionPage = ["politics", "politics", "politics", "sports", "politics", "tech"].map((c, i) =>
      `<a href="/${c}/2026/12/01/a-long-story-${i}/">A long headline for story number ${i}</a>`).join("");
    const pages: Record<string, string> = {
      "https://bb.com/politics/": sectionPage,
      "https://bb.com/politics/feed/": mixed,
    };
    const fetcher = async (url: string) => (pages[url] ? { status: 200, body: pages[url], url } : { status: 404, body: "", url });
    const r = await collectSource({ url: "https://bb.com/politics/", method: "auto", feed_url: null, section: true }, fetcher);
    expect(r.method).toBe("html");
    expect(r.items).toHaveLength(4);
    expect(r.items.every((i) => i.url.includes("/politics/"))).toBe(true);
  });
});

describe("YouTube", () => {
  const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/" xmlns:yt="http://www.youtube.com/xml/schemas/2015">
    <title>Kênh Thời Sự</title>
    <entry><yt:videoId>abc123</yt:videoId><title>Bản tin sáng 1/12</title>
      <link rel="alternate" href="https://www.youtube.com/watch?v=abc123"/>
      <published>2026-12-01T01:00:00+00:00</published>
      <media:group><media:title>Bản tin sáng 1/12</media:title>
        <media:thumbnail url="https://i.ytimg.com/vi/abc123/hqdefault.jpg" width="480" height="360"/>
        <media:description>Tin chính trong ngày: thời tiết, giao thông, kinh tế.</media:description></media:group></entry></feed>`;

  it("dò kênh từ link @tenkenh và đọc video", async () => {
    const pages: Record<string, string> = {
      "https://www.youtube.com/@kenhthoisu": '<html><script>var x = {"externalId":"UC1234567890123456789012"}</script></html>',
      "https://www.youtube.com/feeds/videos.xml?channel_id=UC1234567890123456789012": atom,
    };
    const fetcher = async (url: string) => (pages[url] ? { status: 200, body: pages[url], url } : { status: 404, body: "", url });
    const r = await collectSource({ url: "https://www.youtube.com/@kenhthoisu", method: "auto", feed_url: null }, fetcher);
    expect(r.feed_url).toBe("https://www.youtube.com/feeds/videos.xml?channel_id=UC1234567890123456789012");
    expect(r.items[0]).toMatchObject({
      url: "https://www.youtube.com/watch?v=abc123",
      title: "Bản tin sáng 1/12",
      summary: "Tin chính trong ngày: thời tiết, giao thông, kinh tế.",
      image_url: "https://i.ytimg.com/vi/abc123/hqdefault.jpg",
      category: "Video",
    });
  });

  it("đọc thẳng link /channel/UC… và playlist", async () => {
    const calls: string[] = [];
    const fetcher = async (url: string) => { calls.push(url); return { status: 200, body: atom, url }; };
    await collectSource({ url: "https://www.youtube.com/channel/UC1234567890123456789012/videos", method: "auto", feed_url: null }, fetcher);
    await collectSource({ url: "https://www.youtube.com/playlist?list=PLxyz", method: "auto", feed_url: null }, fetcher);
    expect(calls).toEqual([
      "https://www.youtube.com/feeds/videos.xml?channel_id=UC1234567890123456789012",
      "https://www.youtube.com/feeds/videos.xml?playlist_id=PLxyz",
    ]);
  });
});

import { feedTitle } from "../supabase/functions/_shared/parse.ts";

describe("Facebook qua rss.app", () => {
  const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title><![CDATA[Báo Thanh Niên | Facebook]]></title>
    <item><title>Tin nóng: giá xăng giảm từ chiều nay</title><link>https://www.facebook.com/thanhnien/posts/pfbid0abc</link>
    <description><![CDATA[<div>Tin nóng: giá xăng giảm từ chiều nay, mỗi lít giảm 500 đồng.</div>]]></description>
    <pubDate>Mon, 01 Dec 2026 05:00:00 GMT</pubDate></item></channel></rss>`;

  it("lấy tên Fanpage và gắn chuyên mục Facebook", async () => {
    expect(feedTitle(rss)).toBe("Báo Thanh Niên");
    const fetcher = async (url: string) => ({ status: 200, body: rss, url });
    const r = await collectSource({ url: "https://rss.app/feeds/abc123.xml", method: "auto", feed_url: null }, fetcher);
    expect(r.title).toBe("Báo Thanh Niên");
    expect(r.items[0]).toMatchObject({ category: "Facebook", summary: "Tin nóng: giá xăng giảm từ chiều nay, mỗi lít giảm 500 đồng." });
  });
});
