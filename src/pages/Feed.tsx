import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  emptyFilters,
  feedStats,
  listFeed,
  listSources,
  markFilteredRead,
  scan,
  setRead,
  setSaved,
  setSavedMany,
  groupNamesByArticle,
  feedCategories,
  isYouTubeUrl,
  type FeedFilters,
  type FeedItem,
  type FeedStats,
  type Source,
} from "../lib/api";
import { formatNumber, formatTime } from "../lib/format";
import { IconBookmark, IconExternal, IconRefresh, IconSearch } from "../components/Icons";
import ExtLink from "../components/ExtLink";
import AddToGroup from "../components/AddToGroup";
import SourceSelect from "../components/SourceSelect";

const PAGE = 60;

// Nhớ nguồn đã chọn lần cuối (trong trình duyệt này).
const SOURCE_KEY = "tkc.feed.source";
function savedSource(): string {
  try {
    return localStorage.getItem(SOURCE_KEY) ?? "";
  } catch {
    return "";
  }
}
function saveSource(id: string) {
  try {
    if (id) localStorage.setItem(SOURCE_KEY, id);
    else localStorage.removeItem(SOURCE_KEY);
  } catch {
    /* không lưu được thì thôi */
  }
}

export default function Feed() {
  const [filters, setFilters] = useState<FeedFilters>(() => ({ ...emptyFilters, source: savedSource() }));
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<FeedItem[]>([]);
  const [stats, setStats] = useState<FeedStats | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err" | "info"; text: string } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [groupTags, setGroupTags] = useState<Map<number, string[]>>(new Map());
  const [categories, setCategories] = useState<{ category: string; total: number }[]>([]);
  const reqId = useRef(0);
  const keyOf = (it: FeedItem) => `${it.source_id}:${it.article_id}`;

  const topics = useMemo(
    () => [...new Set(sources.map((s) => s.topic).filter((t): t is string => !!t))].sort((a, b) => a.localeCompare(b, "vi")),
    [sources],
  );
  const lastScan = useMemo(
    () => sources.reduce<string | null>((m, s) => (s.last_scan_at && (!m || s.last_scan_at > m) ? s.last_scan_at : m), null),
    [sources],
  );

  const load = useCallback(async (f: FeedFilters) => {
    const id = ++reqId.current;
    setLoading(true);
    try {
      const [list, st] = await Promise.all([listFeed(f, 0, PAGE), feedStats(f)]);
      if (id !== reqId.current) return;
      setItems(list);
      setStats(st);
      groupNamesByArticle(list.map((i) => i.article_id)).then((m) => id === reqId.current && setGroupTags(m)).catch(() => {});
      setHasMore(list.length === PAGE);
    } catch (e) {
      if (id === reqId.current) setNotice({ kind: "err", text: `Không tải được tin: ${(e as Error).message}` });
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, []);

  const refreshStats = useCallback(() => {
    feedStats(filters).then(setStats).catch(() => {});
  }, [filters]);

  useEffect(() => {
    listSources()
      .then((list) => {
        setSources(list);
        // Nguồn đã nhớ không còn (đã xóa) thì bỏ lọc.
        setFilters((f) => (f.source && !list.some((x) => x.id === f.source) ? { ...f, source: "" } : f));
      })
      .catch(() => {});
    feedCategories().then(setCategories).catch(() => {});
  }, []);

  useEffect(() => {
    load(filters);
  }, [filters, load]);

  useEffect(() => {
    saveSource(filters.source);
  }, [filters.source]);

  // Tìm kiếm: chờ người dùng gõ xong 0,4 giây.
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.q === query ? f : { ...f, q: query })), 400);
    return () => clearTimeout(t);
  }, [query]);

  const set = <K extends keyof FeedFilters>(k: K, v: FeedFilters[K]) => setFilters((f) => ({ ...f, [k]: v }));
  const isFiltered = JSON.stringify({ ...filters, q: query }) !== JSON.stringify(emptyFilters);

  async function loadMore() {
    setLoading(true);
    try {
      const more = await listFeed(filters, items.length, PAGE);
      setItems((x) => [...x, ...more]);
      groupNamesByArticle(more.map((i) => i.article_id)).then((m) => setGroupTags((g) => new Map([...g, ...m]))).catch(() => {});
      setHasMore(more.length === PAGE);
    } finally {
      setLoading(false);
    }
  }

  async function runScan() {
    setScanning(true);
    setNotice({ kind: "info", text: "Đang quét các kênh nguồn… có thể mất khoảng một phút." });
    try {
      const r = await scan();
      const failed = r.reports.filter((x) => !x.ok);
      setNotice({
        kind: failed.length ? "err" : "ok",
        text:
          `Quét xong ${r.scanned} kênh, thêm ${formatNumber(r.added)} tin mới.` +
          (failed.length ? ` ${failed.length} kênh bị lỗi: ${failed.map((f) => f.name).join(", ")} (xem trang Kênh nguồn).` : ""),
      });
      setSources(await listSources());
      feedCategories().then(setCategories).catch(() => {});
      await load(filters);
    } catch (e) {
      setNotice({ kind: "err", text: `Quét thất bại: ${(e as Error).message}` });
    } finally {
      setScanning(false);
    }
  }

  async function toggleRead(it: FeedItem, read = !it.is_read) {
    setItems((xs) => xs.map((x) => (x === it ? { ...x, is_read: read } : x)));
    try {
      await setRead(it, read);
      refreshStats();
    } catch (e) {
      setItems((xs) => xs.map((x) => (x.article_id === it.article_id && x.source_id === it.source_id ? it : x)));
      setNotice({ kind: "err", text: (e as Error).message });
    }
  }

  async function toggleSaved(it: FeedItem) {
    const saved = !it.saved;
    setItems((xs) => xs.map((x) => (x === it ? { ...x, saved } : x)));
    try {
      await setSaved(it, saved);
      refreshStats();
    } catch (e) {
      setItems((xs) => xs.map((x) => (x.article_id === it.article_id && x.source_id === it.source_id ? it : x)));
      setNotice({ kind: "err", text: (e as Error).message });
    }
  }

  async function moveToAi() {
    const chosen = items.filter((i) => picked.has(keyOf(i)));
    if (!chosen.length) return;
    try {
      await setSavedMany(chosen, true);
      setItems((xs) => xs.map((x) => (picked.has(keyOf(x)) ? { ...x, saved: true } : x)));
      setPicked(new Set());
      refreshStats();
      setNotice({ kind: "ok", text: `Đã chuyển ${chosen.length} tin sang Xử lý AI.` });
    } catch (e) {
      setNotice({ kind: "err", text: (e as Error).message });
    }
  }

  async function markAllRead() {
    if (!stats?.unread) return;
    if (!confirm(`Đánh dấu đã đọc ${formatNumber(stats.unread)} tin đang hiển thị?`)) return;
    try {
      const n = await markFilteredRead(filters);
      setNotice({ kind: "ok", text: `Đã đánh dấu đọc ${formatNumber(n)} tin.` });
      await load(filters);
    } catch (e) {
      setNotice({ kind: "err", text: (e as Error).message });
    }
  }

  const maxBar = Math.max(1, ...(stats?.by_source.map((s) => s.total) ?? [1]));

  return (
    <main className="page">
      <div className="row between">
        <h1>Tin tức</h1>
        <div className="row">
          <span className="muted small">Quét lần cuối: {formatTime(lastScan)}</span>
          <button className="btn primary" onClick={runScan} disabled={scanning || sources.length === 0}>
            <IconRefresh className={scanning ? "spin" : undefined} />
            {scanning ? "Đang quét…" : "Quét tin ngay"}
          </button>
        </div>
      </div>

      {notice && (
        <div className={`notice ${notice.kind}`} role="status">
          <span style={{ flex: 1 }}>{notice.text}</span>
          <button className="btn sm" onClick={() => setNotice(null)}>
            Đóng
          </button>
        </div>
      )}

      <section className="stats" aria-label="Thống kê số lượng tin">
        <div className="panel" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="muted small">{isFiltered ? "Khớp bộ lọc" : "Tất cả tin"}</div>
          <div className="bignum">
            <b>{stats ? formatNumber(stats.total) : "…"}</b>
            <span>tin</span>
          </div>
          <div className="minis">
            <button className="mini" style={{ border: 0, textAlign: "left", cursor: "pointer" }} onClick={() => set("status", "unread")}>
              <b style={{ color: "#7cc0ff" }}>{stats ? formatNumber(stats.unread) : "…"}</b>
              <span>Chưa đọc</span>
            </button>
            <div className="mini">
              <b style={{ color: "#6ee7a8" }}>{stats ? formatNumber(stats.total - stats.unread) : "…"}</b>
              <span>Đã đọc</span>
            </div>
            <button className="mini" style={{ border: 0, textAlign: "left", cursor: "pointer" }} onClick={() => set("status", "saved")}>
              <b style={{ color: "var(--orange)" }}>{stats ? formatNumber(stats.saved) : "…"}</b>
              <span>Đã lưu</span>
            </button>
          </div>
        </div>

        <div className="panel" style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="row between">
            <h2>Số tin theo từng nguồn</h2>
            <span className="muted small">Bấm vào một nguồn để lọc</span>
          </div>
          <div className="bars">
            {stats?.by_source.length === 0 && <div className="muted">Chưa có tin nào.</div>}
            {stats?.by_source.map((s) => (
              <button
                key={s.source_id}
                className="bar"
                aria-pressed={filters.source === s.source_id}
                onClick={() => set("source", filters.source === s.source_id ? "" : s.source_id)}
              >
                <span className="name">{s.name}</span>
                <span className="track">
                  <span className="fill" style={{ width: `${Math.max(2, (s.total / maxBar) * 100)}%` }} />
                </span>
                <span className="num">
                  <b>{formatNumber(s.total)}</b> <span className="muted">· {formatNumber(s.unread)} chưa đọc</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="panel row" aria-label="Bộ lọc" style={{ padding: 14 }}>
        <label className="search">
          <IconSearch style={{ color: "var(--muted)" }} />
          <span className="sr-only">Tìm kiếm</span>
          <input placeholder="Tìm từ khóa trong tiêu đề, mô tả, link…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <select className="select" aria-label="Trạng thái" value={filters.status} onChange={(e) => set("status", e.target.value as FeedFilters["status"])}>
          <option value="all">Mọi trạng thái</option>
          <option value="unread">Chưa đọc</option>
          <option value="read">Đã đọc</option>
          <option value="saved">Đã lưu</option>
        </select>
        <select className="select" aria-label="Chủ đề" value={filters.topic} onChange={(e) => set("topic", e.target.value)}>
          <option value="">Mọi chủ đề</option>
          {topics.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <select className="select" aria-label="Chuyên mục" value={filters.category} onChange={(e) => set("category", e.target.value)}>
          <option value="">Mọi chuyên mục</option>
          {categories.map((c) => (
            <option key={c.category} value={c.category}>
              {c.category} ({formatNumber(Number(c.total))})
            </option>
          ))}
        </select>
        <SourceSelect
          label="Nguồn"
          value={filters.source}
          options={sources
            .map((s) => ({ value: s.id, label: s.name }))
            .sort((a, b) => a.label.localeCompare(b.label, "vi", { sensitivity: "base", numeric: true }))}
          onChange={(v) => set("source", v)}
        />
        <label className="row" style={{ gap: 6 }}>
          <span className="muted small">Từ</span>
          <input className="input" type="date" value={filters.from} onChange={(e) => set("from", e.target.value)} />
        </label>
        <label className="row" style={{ gap: 6 }}>
          <span className="muted small">Đến</span>
          <input className="input" type="date" value={filters.to} onChange={(e) => set("to", e.target.value)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={filters.media} onChange={(e) => set("media", e.target.checked)} />
          Có ảnh
        </label>
        {isFiltered && (
          <button
            className="btn"
            onClick={() => {
              setQuery("");
              setFilters(emptyFilters);
            }}
          >
            Xóa lọc
          </button>
        )}
      </section>

      <div className="row between">
        <div style={{ fontSize: 15 }}>
          <b>Hiển thị {formatNumber(items.length)}</b>
          {stats && stats.total > items.length && <span className="muted"> / {formatNumber(stats.total)} tin</span>}
        </div>
        <div className="row">
          {picked.size > 0 && (
            <>
              <span className="muted">Đã chọn {picked.size}</span>
              <button className="btn green" onClick={moveToAi}>
                Chuyển {picked.size} tin sang Xử lý AI
              </button>
              <AddToGroup
                items={items
                  .filter((i) => picked.has(keyOf(i)))
                  .map((i) => ({ article_id: i.article_id, source_name: i.source_name, title: i.title, url: i.url, published_at: i.published_at ?? i.ts }))}
                onDone={(r) => {
                  setNotice({ kind: r.ok ? "ok" : "err", text: r.text });
                  if (r.ok) {
                    setPicked(new Set());
                    groupNamesByArticle(items.map((i) => i.article_id)).then(setGroupTags).catch(() => {});
                  }
                }}
              />
              <button className="btn" onClick={() => setPicked(new Set())}>
                Bỏ chọn
              </button>
            </>
          )}
          {picked.size === 0 && notice?.text.startsWith("Đã chuyển") && (
            <a className="btn" href="#/ai/saved">
              Mở Xử lý AI →
            </a>
          )}
          <button className="btn" onClick={markAllRead} disabled={!stats?.unread}>
            Đánh dấu tất cả đã đọc
          </button>
        </div>
      </div>

      {!loading && items.length === 0 && (
        <div className="empty">
          {sources.length === 0 ? (
            <>
              <b>Chưa có kênh nguồn nào</b>
              Vào trang <a href="#/sources">Kênh nguồn</a> để thêm trang báo bạn muốn theo dõi.
            </>
          ) : (
            <>
              <b>Không có tin nào</b>
              {isFiltered ? "Thử bỏ bớt bộ lọc." : "Bấm “Quét tin ngay” để lấy tin mới."}
            </>
          )}
        </div>
      )}

      <section className="cards" aria-label="Danh sách tin" aria-busy={loading}>
        {items.map((it) => (
          <article key={`${it.source_id}-${it.article_id}`} className={`card${it.is_read ? " read" : ""}`}>
            <div className="card-head">
              <input
                type="checkbox"
                className="pick"
                checked={picked.has(keyOf(it))}
                aria-label={`Chọn: ${it.title}`}
                onChange={() =>
                  setPicked((p) => {
                    const n = new Set(p);
                    if (n.has(keyOf(it))) n.delete(keyOf(it));
                    else n.add(keyOf(it));
                    return n;
                  })
                }
              />
              <span className="src">{it.source_name}</span>
              <time dateTime={it.ts}>{formatTime(it.ts)}</time>
            </div>
            <div className="tags">
              {!it.is_read && <span className="tag new">MỚI</span>}
              {it.topic && <span className="tag topic">{it.topic}</span>}
              {it.category && it.category !== it.topic && (
                <button className="tag cat" onClick={() => set("category", it.category!)} title="Lọc theo chuyên mục này">
                  {it.category}
                </button>
              )}
              {isYouTubeUrl(it.url) ? <span className="tag video">▶ Video</span> : it.image_url && <span className="tag">Có ảnh</span>}
              {it.saved && <span className="tag green">Đã lưu · chờ xử lý AI</span>}
              {(groupTags.get(it.article_id) ?? []).map((g) => (
                <span key={g} className="tag group">▣ {g}</span>
              ))}
            </div>
            {isYouTubeUrl(it.url) && it.image_url && (
              <a className="video-thumb" href={it.url} target="_blank" rel="noopener noreferrer" onClick={() => !it.is_read && toggleRead(it, true)} aria-label={`Xem video: ${it.title}`}>
                <img src={it.image_url} alt="" loading="lazy" />
                <span className="play" aria-hidden="true">▶</span>
              </a>
            )}
            <h3 className="card-title">
              <ExtLink href={it.url} onClick={() => !it.is_read && toggleRead(it, true)}>
                {it.title}
              </ExtLink>
            </h3>
            {it.summary && <p className="card-sum">{it.summary}</p>}
            <div className="card-foot">
              <button className="state" onClick={() => toggleRead(it)} title="Bấm để đổi trạng thái">
                {it.is_read ? "Đã đọc ✓" : "Chưa đọc"}
              </button>
              <button
                className={`btn icon${it.saved ? " on" : ""}`}
                aria-label={it.saved ? "Bỏ lưu" : "Lưu để xử lý AI"}
                aria-pressed={it.saved}
                title={it.saved ? "Bỏ lưu" : "Lưu để xử lý AI"}
                onClick={() => toggleSaved(it)}
              >
                <IconBookmark />
              </button>
              <ExtLink hideIfManual className="btn sm primary" href={it.url} onClick={() => !it.is_read && toggleRead(it, true)}>
                Bài gốc <IconExternal />
              </ExtLink>
            </div>
          </article>
        ))}
      </section>

      {hasMore && (
        <div className="row" style={{ justifyContent: "center" }}>
          <button className="btn" onClick={loadMore} disabled={loading}>
            {loading ? "Đang tải…" : "Tải thêm tin"}
          </button>
        </div>
      )}
    </main>
  );
}
