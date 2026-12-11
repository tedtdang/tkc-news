import { useEffect, useState } from "react";
import { importManualNews, listSources, type Source } from "../lib/api";

/** Nhập tay một bản tin: tiêu đề, nội dung, link (tùy chọn), rồi lưu. */
export default function PasteTab({ onSaved }: { onSaved: () => void }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("");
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

  // Không gõ tiêu đề thì lấy dòng đầu của nội dung.
  const firstLine = body.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const finalTitle = title.trim() || (firstLine.length > 160 ? `${firstLine.slice(0, 157)}…` : firstLine);
  const canSave = !!body.trim() || !!title.trim();

  function clearAll() {
    setTitle("");
    setBody("");
    setUrl("");
  }

  async function save() {
    if (!canSave) return;
    setBusy(true);
    try {
      await importManualNews([{ title: finalTitle, body: body.trim(), url: url.trim() }], sourceName, topic, dest);
      setNotice({
        kind: "ok",
        text: `Đã lưu tin “${finalTitle}” vào ${dest === "processed" ? "Kết quả" : "Tin đã lưu"}.`,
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

  return (
    <>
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

      <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="row between">
          <h2>Nhập một bản tin</h2>
          {(title || body || url) && (
            <button className="btn sm" onClick={clearAll}>
              Xóa nội dung
            </button>
          )}
        </div>
        <p className="muted" style={{ margin: 0, lineHeight: 1.55 }}>
          Sao chép một bản tin từ Facebook, Zalo, email, Word hay trang web rồi dán vào ô Nội dung (Ctrl+V). Mỗi lần nhập một tin. Bỏ trống
          tiêu đề thì app lấy dòng đầu của nội dung làm tiêu đề.
        </p>
        <label className="field">
          Tiêu đề (tùy chọn)
          <input
            className="input"
            placeholder={firstLine ? `Để trống sẽ dùng: ${finalTitle}` : "VD: Giá xăng giảm từ chiều nay"}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={300}
            style={{ fontWeight: 700 }}
          />
        </label>
        <label className="field">
          Nội dung
          <textarea
            id="paste-area"
            className="textarea"
            style={{ minHeight: 220 }}
            placeholder="Dán nội dung bản tin vào đây…"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </label>
        <label className="field">
          Link bài gốc (tùy chọn)
          <input className="input" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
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
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button className="btn primary" disabled={busy || !canSave} onClick={save}>
            {busy ? "Đang lưu…" : "Lưu tin"}
          </button>
        </div>
      </section>
    </>
  );
}
