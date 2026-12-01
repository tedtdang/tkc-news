import { describe, expect, it } from "vitest";
import {
  decodeEntities,
  discoverFeedLinks,
  extractArticleLinks,
  normalizeUrl,
  parseFeed,
  parseSitemap,
  pickSitemaps,
  stripHtml,
  titleFromSlug,
} from "../supabase/functions/_shared/parse.ts";

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel>
  <title>VietNamNet</title>
  <item>
    <title><![CDATA[Nguyên Thủ tướng Phạm Minh Chính nhận danh hiệu Tiến sĩ danh dự]]></title>
    <link>https://vietnamnet.vn/nguyen-thu-tuong-2468.html?utm_source=rss</link>
    <description><![CDATA[<a href="x"><img src="https://static.vnn.vn/a.jpg" /></a>Chiều nay, tại trụ sở Chính phủ &amp; Bộ...]]></description>
    <pubDate>Sun, 30 Nov 2025 13:21:00 +0700</pubDate>
  </item>
  <item>
    <title>Bài có media</title>
    <link>https://vietnamnet.vn/bai-2.html</link>
    <media:content url="https://static.vnn.vn/b.jpg" medium="image" />
    <pubDate>not a date</pubDate>
  </item>
  <item>
    <title>Trùng link</title>
    <link>https://vietnamnet.vn/bai-2.html#comments</link>
  </item>
</channel>
</rss>`;

const ATOM = `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <title type="html">Breaking &amp;amp; more</title>
    <link rel="replies" href="https://example.com/a/comments"/>
    <link rel="alternate" href="https://example.com/a"/>
    <summary>Short &lt;b&gt;summary&lt;/b&gt;</summary>
    <updated>2025-11-30T10:00:00Z</updated>
  </entry>
</feed>`;

describe("parseFeed", () => {
  it("đọc RSS: tiêu đề, link sạch, tóm tắt, ảnh, ngày", () => {
    const items = parseFeed(RSS, "https://vietnamnet.vn/rss/home.rss");
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      url: "https://vietnamnet.vn/nguyen-thu-tuong-2468.html",
      title: "Nguyên Thủ tướng Phạm Minh Chính nhận danh hiệu Tiến sĩ danh dự",
      summary: "Chiều nay, tại trụ sở Chính phủ & Bộ...",
      image_url: "https://static.vnn.vn/a.jpg",
      published_at: "2025-11-30T06:21:00.000Z",
      category: null,
    });
    expect(items[1].image_url).toBe("https://static.vnn.vn/b.jpg");
    expect(items[1].published_at).toBeNull();
  });

  it("đọc Atom và chọn link alternate", () => {
    const [e] = parseFeed(ATOM, "https://example.com/feed");
    expect(e.url).toBe("https://example.com/a");
    expect(e.title).toBe("Breaking & more");
    expect(e.summary).toBe("Short summary");
    expect(e.published_at).toBe("2025-11-30T10:00:00.000Z");
  });

  it("trả về rỗng với nội dung không phải XML", () => {
    expect(parseFeed("<html><body>hi</body></html>", "https://x.com")).toEqual([]);
  });
});

describe("parseSitemap", () => {
  it("đọc sitemap tin tức", () => {
    const sm = parseSitemap(
      `<?xml version="1.0"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
        <url>
          <loc>https://www.foxnews.com/politics/some-story</loc>
          <news:news><news:publication_date>2025-11-30T12:00:00Z</news:publication_date><news:title>Some story</news:title></news:news>
        </url>
        <url><loc>https://www.foxnews.com/us/another-long-story-title-here</loc><lastmod>2025-11-29</lastmod></url>
      </urlset>`,
      "https://www.foxnews.com/sitemap.xml",
    );
    expect(sm.kind).toBe("urlset");
    if (sm.kind !== "urlset") return;
    expect(sm.items[0].title).toBe("Some story");
    expect(sm.items[0].published_at).toBe("2025-11-30T12:00:00.000Z");
    expect(sm.items[1].title).toBe("Another long story title here");
  });

  it("đọc sitemap index và ưu tiên sitemap tin tức", () => {
    const sm = parseSitemap(
      `<sitemapindex><sitemap><loc>https://a.com/post-2025-11.xml</loc><lastmod>2025-11-30</lastmod></sitemap>
       <sitemap><loc>https://a.com/news-sitemap.xml</loc></sitemap>
       <sitemap><loc>https://a.com/post-2025-10.xml</loc><lastmod>2025-10-30</lastmod></sitemap></sitemapindex>`,
      "https://a.com/sitemap.xml",
    );
    expect(sm.kind).toBe("index");
    if (sm.kind !== "index") return;
    expect(pickSitemaps(sm.sitemaps)).toEqual(["https://a.com/news-sitemap.xml", "https://a.com/post-2025-11.xml"]);
  });
});

describe("HTML", () => {
  const html = `<html><head>
    <link rel="alternate" type="application/rss+xml" title="RSS" href="/rss/home.rss">
    <link rel="stylesheet" href="/a.css">
  </head><body>
    <a href="/">Trang chủ</a>
    <a href="/thoi-su">Thời sự</a>
    <a href="/tag/abc-def-ghi-jkl">Một cái tag rất dài nhưng không phải bài</a>
    <a href="/danh-nhan-sau-20-nam-qua-doi-moi-xet-dat-ten-duong-2468123.html"><img src="x.jpg"></a>
    <a href="/danh-nhan-sau-20-nam-qua-doi-moi-xet-dat-ten-duong-2468123.html">Danh nhân sau 20 năm qua đời mới xét đặt tên đường</a>
    <a href="https://other.com/some-long-article-slug-here-123456.html">Bài của trang khác nên bỏ qua nhé</a>
    <a href="/2025/11/30/story" title="A story from the thirtieth of November">Read</a>
  </body></html>`;

  it("tìm link RSS trong <head>", () => {
    expect(discoverFeedLinks(html, "https://vietnamnet.vn/")).toEqual(["https://vietnamnet.vn/rss/home.rss"]);
  });

  it("đoán link bài báo trên trang chủ", () => {
    const items = extractArticleLinks(html, "https://www.vietnamnet.vn/");
    expect(items.map((i) => [i.url, i.title])).toEqual([
      [
        "https://www.vietnamnet.vn/danh-nhan-sau-20-nam-qua-doi-moi-xet-dat-ten-duong-2468123.html",
        "Danh nhân sau 20 năm qua đời mới xét đặt tên đường",
      ],
      ["https://www.vietnamnet.vn/2025/11/30/story", "A story from the thirtieth of November"],
    ]);
  });
});

describe("tiện ích", () => {
  it("giải mã ký tự HTML", () => {
    expect(decodeEntities("A &amp; B &#39;x&#39; &#x1EA1;")).toBe("A & B 'x' ạ");
  });
  it("bỏ thẻ HTML và cắt ngắn", () => {
    expect(stripHtml("<p>Xin   <b>chào</b></p>")).toBe("Xin chào");
    expect(stripHtml("một hai ba bốn năm", 12)).toBe("một hai ba…");
  });
  it("làm sạch link", () => {
    expect(normalizeUrl("/a?utm_source=x&id=1#top", "https://x.com/b")).toBe("https://x.com/a?id=1");
    expect(normalizeUrl("javascript:void(0)")).toBeNull();
  });
  it("tạo tiêu đề từ đường link", () => {
    expect(titleFromSlug("https://x.com/tin/gia-vang-hom-nay-tang-manh-2468123.html")).toBe("Gia vang hom nay tang manh");
  });
});
