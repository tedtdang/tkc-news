import { useEffect, useMemo, useState } from "react";
import { copySources, listSharedSources, type SharedSource } from "../lib/api";
import { methodLabel } from "../lib/format";

/** Xem danh sách kênh của các tài khoản khác và copy về danh sách của mình. */
export default function CopySources({ onCopied, onClose }: { onCopied: (newIds: string[]) => Promise<void>; onClose: () => void }) {
  const [rows, setRows] = useState<SharedSource[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    listSharedSources().then(setRows).catch((e) => setError((e as Error).message));
  }, []);

  const byOwner = useMemo(() => {
    const m = new Map<string, SharedSource[]>();
    for (const r of rows ?? []) {
      if (q && !(r.name + " " + r.url + " " + (r.topic ?? "")).toLowerCase().includes(q.toLowerCase())) continue;
      m.set(r.owner_email, [...(m.get(r.owner_email) ?? []), r]);
    }
    return [...m.entries()];
  }, [rows, q]);

  function toggle(id: string) {
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  function toggleOwner(list: SharedSource[]) {
    const avail = list.filter((r) => !r.already).map((r) => r.id);
    const all = avail.every((id) => picked.has(id));
    setPicked((p) => {
      const n = new Set(p);
      for (const id of avail) {
        if (all) n.delete(id);
        else n.add(id);
      }
      return n;
    });
  }

  async function copy() {
    setBusy(true);
    try {
      const ids = await copySources([...picked]);
      setPicked(new Set());
      await onCopied(ids);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 12, borderColor: "var(--blue-line)" }} aria-label="Copy kênh từ tài khoản khác">
      <div className="row between">
        <h2>Copy kênh từ tài khoản khác</h2>
        <button className="btn sm" onClick={onClose}>
          Đóng
        </button>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Chỉ copy danh sách kênh (trang báo, chuyên mục, kênh YouTube…). Tin, trạng thái đã đọc, kết quả AI và nhóm tin của người khác không bị copy.
      </p>
      {error && <div className="notice err">{error}</div>}
      {!rows && !error && <div className="muted">Đang tải…</div>}
      {rows && rows.length === 0 && <div className="muted">Các tài khoản khác chưa có kênh nào.</div>}
      {rows && rows.length > 8 && (
        <label className="search" style={{ flex: "0 0 auto" }}>
          <span className="sr-only">Tìm kênh</span>
          <input placeholder="Tìm theo tên, link, chủ đề…" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      )}
      <div className="copy-list">
        {byOwner.map(([owner, list]) => {
          const avail = list.filter((r) => !r.already);
          return (
            <div key={owner} className="copy-owner">
              <div className="row between">
                <b>{owner}</b>
                <span className="row small" style={{ gap: 8 }}>
                  <span className="muted">
                    {list.length} kênh{list.length - avail.length ? ` · bạn đã có ${list.length - avail.length}` : ""}
                  </span>
                  {avail.length > 0 && (
                    <button className="btn sm" onClick={() => toggleOwner(list)}>
                      {avail.every((r) => picked.has(r.id)) ? "Bỏ chọn" : "Chọn tất cả"}
                    </button>
                  )}
                </span>
              </div>
              {list.map((r) => (
                <label key={r.id} className={`copy-row${r.already ? " done" : ""}`}>
                  <input type="checkbox" checked={r.already || picked.has(r.id)} disabled={r.already} onChange={() => toggle(r.id)} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ fontWeight: 600 }}>{r.name}</span>
                    {r.section && <span className="tag topic" style={{ marginLeft: 6 }}>Chuyên mục</span>}
                    <span className="small muted" style={{ display: "block", overflowWrap: "anywhere" }}>
                      {r.url}
                    </span>
                  </span>
                  <span className="small muted" style={{ textAlign: "right", flexShrink: 0 }}>
                    {r.already ? "đã có" : [r.topic, methodLabel(r.method)].filter(Boolean).join(" · ")}
                  </span>
                </label>
              ))}
            </div>
          );
        })}
      </div>
      {rows && rows.length > 0 && (
        <div className="row">
          <button className="btn primary" disabled={!picked.size || busy} onClick={copy}>
            {busy ? "Đang copy…" : `Copy ${picked.size} kênh và quét`}
          </button>
          <span className="small muted">Kênh copy về giữ nguyên tên, chủ đề, chuyên mục; bạn sửa lại được sau.</span>
        </div>
      )}
    </section>
  );
}
