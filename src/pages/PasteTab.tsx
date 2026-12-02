import { useEffect, useMemo, useState, type ClipboardEvent } from "react";
import { HEAD_MODES, linesFromHtml, linesFromText, splitItems, type HeadMode, type Line, type PastedItem } from "../lib/pasteParse";
import { importManualNews, listSources, type Source } from "../lib/api";

/** Dán nội dung từ ngoài vào, tự tách thành từng mẩu tin, xem trước rồi lưu. */
export default function PasteTab({ onSaved }: { onSaved: () => void }) {
  const [raw, setRaw] = useState("");
  const [html, setHtml] = useState<string | null>(null);
  const [mode, setMode] = useState<HeadMode>("auto");
  const [items, setItems] = useState<PastedItem[]>([]);
  const [usedMode, setUsedMode] = useState<Exclude<HeadMode, "auto"> | null>(null);
  const [sourceName, setSourceName] = useState("");
  const [topic, setTopic] = useState("");
  const [dest, setDest] = useState<"processed" | "saved">("processed");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string; href?: string } | null>(null);
  const [manualSources, setManualSources] = useState<Source[]>([]);

  useEffect(() => {
    listSources()
      .then((s) => setManualSources(s.filter((x) => x.url.startsWith("manual://"))))
      .catch(() => {});
  }, []);

  const lines: Line[] = useMemo(() => (html ? linesFromHtml(html) : linesFromText(raw)), [html, raw]);
  const hasStyle = !!html && lines.some((l) => l.bold || l.underline || l.heading || l.size > 0);

  // Tách lại mỗi khi nội dung hoặc cách nhận biết thay đổi.
  useEffect(() => {
    if (!lines.length) {
      setItems([]);
      setUsedMode(null);
      return;
    }
    const r = splitItems(lines, mode);
    setItems(r.items);
    setUsedMode(r.mode);
  }, [lines, mode]);

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const h = e.clipboardData.getData("text/html");
    const t = e.clipboardData.getData("text/plain");
    if (h && h.trim()) {
      e.preventDefault();
      setHtml(h);
      setRaw(t || h.replace(/<[^>]+>/g, " "));
    } else {
      setHtml(null); // để trình duyệt dán chữ bình thường
    }
    setNotice(null);
  }

  function update(i: number, patch: Partial<PastedItem>) {
    setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  }

  function mergeUp(i: number) {
    setItems((xs) => {
      if (i === 0) return xs;
      const prev = xs[i - 1];
      const cur = xs[i];
      const merged = { ...prev, body: [prev.body, cur.title, cur.body].filter(Boolean).join("\n"), url: prev.url || cur.url };
      return [...xs.slice(0, i - 1), merged, ...xs.slice(i + 1)];
    });
  }

  function clearAll() {
    setRaw("");
    setHtml(null);
    setItems([]);
    setMode("auto");
  }

  async function save() {
    const clean = items.filter((it) => it.title.trim() || it.body.trim());
    if (!clean.length) return;
    setBusy(true);
    try {
      const n = await importManualNews(clean, sourceName, topic, dest);
      setNotice({
        kind: "ok",
        text: `Đã lưu ${n} tin vào ${dest === "processed" ? "Kết quả" : "Tin đã lưu"}.`,
        href: dest === "processed" ? "#/ai/results" : "#/ai/saved",
      });
      clearAll();
      onSaved();
    } catch (e) {
      setNotice({ kind: "err", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const modeLabel = (m: HeadMode) => HEAD_MODES.find((x) => x.id === m)?.label ?? m;

  return (
    <>
      <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="row between">
          <h2>Dán nội dung từ ngoài vào</h2>
          {raw && (
            <button className="btn sm" onClick={clearAll}>
              Xóa nội dung
            </button>
          )}
        </div>
        <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
          Sao chép nội dung từ Facebook, Zalo, email, Word, Google Docs hay trang web rồi dán vào ô dưới (Ctrl+V). App tự tách thành từng
          tin, nhận ra tiêu đề nhờ kiểu chữ khác phần nội dung: <b>in đậm</b>, <u>gạch chân</u>, chữ to hơn, VIẾT HOA, hoặc ký hiệu đầu
          dòng như 🔴 📌 ▶ • 1.
        </p>
        <label className="sr-only" htmlFor="paste-area">
          Nội dung dán vào
        </label>
        <textarea
          id="paste-area"
          className="textarea"
          style={{ minHeight: 150 }}
          placeholder="Dán nội dung vào đây…"
          value={raw}
          onPaste={onPaste}
          onChange={(e) => {
            setRaw(e.target.value);
            setHtml(null); // sửa tay thì chỉ còn chữ thường
          }}
        />
        {raw && (
          <div className="row">
            <label className="row" style={{ gap: 8 }}>
              <span className="small">Nhận biết tiêu đề bằng</span>
              <select className="select" value={mode} onChange={(e) => setMode(e.target.value as HeadMode)}>
                {HEAD_MODES.filter((m) => hasStyle || !["bold", "underline", "size", "heading"].includes(m.id)).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id === "auto" && usedMode ? `Tự động (đang dùng: ${modeLabel(usedMode)})` : m.label}
                  </option>
                ))}
              </select>
            </label>
            {!hasStyle && (
              <span className="small muted">
                Nội dung dán vào không giữ kiểu chữ (đậm, gạch chân…), nên app dựa vào ký hiệu đầu dòng, chữ VIẾT HOA hoặc dòng trống.
              </span>
            )}
          </div>
        )}
      </section>

      {notice && (
        <div className={`notice ${notice.kind}`} role="status">
          <span style={{ flex: 1 }}>{notice.text}</span>
          {notice.href && (
            <a className="btn sm" href={notice.href}>
              Xem
            </a>
          )}
          <button className="btn sm" onClick={() => setNotice(null)}>
            Đóng
          </button>
        </div>
      )}

      {items.length > 0 && (
        <>
          <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="row" style={{ alignItems: "flex-end" }}>
              <label className="field" style={{ flex: "1 1 220px" }}>
                Nguồn (tên hiển thị)
                <input
                  className="input"
                  list="manual-sources"
                  placeholder="VD: Facebook · Báo Thanh Niên"
                  value={sourceName}
                  onChange={(e) => setSourceName(e.target.value)}
                  maxLength={120}
                />
                <datalist id="manual-sources">
                  {manualSources.map((s) => (
                    <option key={s.id} value={s.name} />
                  ))}
                </datalist>
              </label>
              <label className="field" style={{ flex: "1 1 180px" }}>
                Chủ đề (tùy chọn)
                <input className="input" placeholder="VD: Chính trị Hoa Kỳ" value={topic} onChange={(e) => setTopic(e.target.value)} />
              </label>
            </div>
            <div className="seg" role="group" aria-label="Lưu vào" style={{ alignSelf: "flex-start", flexWrap: "wrap" }}>
              <button aria-pressed={dest === "processed"} onClick={() => setDest("processed")}>
                Lưu vào Kết quả (coi như đã xử lý)
              </button>
              <button aria-pressed={dest === "saved"} onClick={() => setDest("saved")}>
                Lưu vào Tin đã lưu (để chạy kỹ năng AI)
              </button>
            </div>
            <div className="row between">
              <b>
                Tìm thấy {items.length} tin
              </b>
              <button className="btn primary" disabled={busy} onClick={save}>
                {busy ? "Đang lưu…" : `Lưu ${items.length} tin`}
              </button>
            </div>
          </section>

          <section className="list" aria-label="Xem trước các tin">
            {items.map((it, i) => (
              <article key={i} className="paste-item">
                <div className="row" style={{ gap: 8, flexWrap: "nowrap" }}>
                  <span className="skill-num" aria-hidden="true">
                    {i + 1}
                  </span>
                  <input
                    className="input"
                    aria-label={`Tiêu đề tin ${i + 1}`}
                    value={it.title}
                    onChange={(e) => update(i, { title: e.target.value })}
                    style={{ flex: 1, fontWeight: 700, minWidth: 0 }}
                  />
                </div>
                <textarea
                  className="textarea"
                  aria-label={`Nội dung tin ${i + 1}`}
                  value={it.body}
                  rows={Math.min(10, Math.max(2, it.body.split("\n").length + 1))}
                  onChange={(e) => update(i, { body: e.target.value })}
                  style={{ minHeight: 0 }}
                />
                <div className="row" style={{ gap: 8 }}>
                  <input
                    className="input"
                    aria-label={`Link bài gốc của tin ${i + 1}`}
                    placeholder="Link bài gốc (tùy chọn)"
                    value={it.url}
                    onChange={(e) => update(i, { url: e.target.value })}
                    style={{ flex: "1 1 240px", minHeight: 36, fontSize: 12 }}
                  />
                  {i > 0 && (
                    <button className="btn sm" onClick={() => mergeUp(i)} title="Gộp tin này vào nội dung của tin phía trên">
                      Gộp vào tin trên
                    </button>
                  )}
                  <button className="btn sm danger" onClick={() => setItems((xs) => xs.filter((_, j) => j !== i))}>
                    Bỏ
                  </button>
                </div>
              </article>
            ))}
          </section>
        </>
      )}
    </>
  );
}
