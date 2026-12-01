import { useEffect, useMemo, useState } from "react";
import { defaultSourceName, listSections, type NewSource, type SectionOption, type Source } from "../lib/api";

/** Dò và chọn chuyên mục của một trang báo. */
export default function SectionPicker({
  siteUrl,
  topic,
  existing,
  onAdd,
  onClose,
}: {
  siteUrl: string;
  topic: string;
  existing: Source[];
  onAdd: (rows: NewSource[], disableWholeSiteId: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [site, setSite] = useState(siteUrl);
  const [sections, setSections] = useState<SectionOption[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [whole, setWhole] = useState(false);
  const [topicText, setTopicText] = useState(topic);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);

  const host = defaultSourceName(site);
  const existingUrls = useMemo(() => new Set(existing.map((s) => s.url.replace(/\/+$/, ""))), [existing]);
  const has = (url: string) => existingUrls.has(url.replace(/\/+$/, ""));
  const wholeSiteSource = existing.find((s) => !s.section && defaultSourceName(s.url) === host) ?? null;
  const [disableWhole, setDisableWhole] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    listSections(siteUrl)
      .then((r) => {
        if (!alive) return;
        setSite(r.site);
        setSections(r.sections);
      })
      .catch((e) => alive && setError((e as Error).message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [siteUrl]);

  const shown = sections.filter((s) => !q || s.name.toLowerCase().includes(q.toLowerCase()));
  const count = picked.size + (whole ? 1 : 0);

  function toggle(url: string) {
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(url)) n.delete(url);
      else n.add(url);
      return n;
    });
  }

  async function add() {
    const rows: NewSource[] = [];
    if (whole) rows.push({ url: site, name: host, topic: topicText, site });
    for (const s of sections) {
      if (!picked.has(s.url)) continue;
      rows.push({ url: s.url, name: `${host} · ${s.name}`, topic: topicText, section: s.name, site, feed_url: s.feed_url });
    }
    setBusy(true);
    try {
      await onAdd(rows, picked.size && wholeSiteSource && wholeSiteSource.enabled && disableWhole ? wholeSiteSource.id : null);
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 12, borderColor: "var(--blue-line)" }} aria-label="Chọn chuyên mục">
      <div className="row between">
        <h2>Chuyên mục của {host}</h2>
        <button className="btn sm" onClick={onClose}>
          Đóng
        </button>
      </div>

      {loading && <div className="muted">Đang dò chuyên mục của trang… (khoảng 5–20 giây)</div>}
      {error && <div className="notice err">{error}</div>}

      {!loading && !error && (
        <>
          {sections.length === 0 ? (
            <div className="muted">Không dò được chuyên mục nào trên trang này. Bạn có thể dán thẳng link của chuyên mục vào ô “Đường link trang báo”.</div>
          ) : (
            <>
              <div className="row">
                <span className="muted small">
                  Tìm thấy {sections.length} chuyên mục. Mục có nhãn <span className="tag green">RSS</span> lấy tin ổn định nhất.
                </span>
                <div className="spacer" />
                {sections.length > 12 && (
                  <label className="search" style={{ flex: "0 1 220px" }}>
                    <span className="sr-only">Tìm chuyên mục</span>
                    <input placeholder="Tìm chuyên mục…" value={q} onChange={(e) => setQ(e.target.value)} />
                  </label>
                )}
                <button className="btn sm" onClick={() => setPicked(new Set(sections.filter((s) => !has(s.url)).map((s) => s.url)))}>
                  Chọn tất cả
                </button>
                <button className="btn sm" onClick={() => setPicked(new Set())}>
                  Bỏ chọn
                </button>
              </div>
              <div className="section-grid">
                <label className={`section-opt${whole ? " on" : ""}${wholeSiteSource ? " done" : ""}`}>
                  <input type="checkbox" checked={!!wholeSiteSource || whole} disabled={!!wholeSiteSource} onChange={(e) => setWhole(e.target.checked)} />
                  <span>
                    <b>Toàn bộ trang</b>
                    <span className="small muted">{wholeSiteSource ? "đã có" : "mọi chuyên mục"}</span>
                  </span>
                </label>
                {shown.map((s) => {
                  const done = has(s.url);
                  return (
                    <label key={s.url} className={`section-opt${picked.has(s.url) ? " on" : ""}${done ? " done" : ""}`} title={s.url}>
                      <input type="checkbox" checked={done || picked.has(s.url)} disabled={done} onChange={() => toggle(s.url)} />
                      <span>
                        <b>{s.name}</b>
                        <span className="small muted">
                          {done ? "đã có" : s.feed_url ? <span className="tag green">RSS</span> : "trang chuyên mục"}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </>
          )}

          <div className="row">
            <input
              className="input"
              list="topics"
              aria-label="Chủ đề cho các kênh mới"
              placeholder="Chủ đề (tùy chọn)"
              value={topicText}
              onChange={(e) => setTopicText(e.target.value)}
              style={{ flex: "1 1 200px" }}
            />
            {wholeSiteSource && wholeSiteSource.enabled && picked.size > 0 && (
              <label className="check">
                <input type="checkbox" checked={disableWhole} onChange={(e) => setDisableWhole(e.target.checked)} />
                Tắt kênh “toàn bộ trang” (chỉ lấy chuyên mục đã chọn)
              </label>
            )}
            <button className="btn primary" disabled={!count || busy} onClick={add}>
              {busy ? "Đang thêm…" : `Thêm ${count} kênh và quét`}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
