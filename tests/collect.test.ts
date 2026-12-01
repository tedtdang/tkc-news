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
