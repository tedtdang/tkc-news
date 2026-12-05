import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  addSources,
  cleanSourceUrl,
  deleteSource,
  listSources,
  scan,
  sourceStats,
  updateSource,
  type NewSource,
  type Source,
  type SourceStat,
} from "../lib/api";
import SectionPicker from "../components/SectionPicker";
import CopySources from "../components/CopySources";
import { formatNumber, formatTime, methodLabel } from "../lib/format";
import { IconRefresh } from "../components/Icons";

export default function Sources() {
  const [sources, setSources] = useState<Source[]>([]);
  const [stats, setStats] = useState<Map<string, SourceStat>>(new Map());
  const [topicFilter, setTopicFilter] = useState("");
  const [busy, setBusy] = useState<string | null>(null); // id đang quét, "all", "add"
  const [notice, setNotice] = useState<{ kind: "ok" | "err" | "info"; text: string } | null>(null);

  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [bulk, setBulk] = useState("");
  const [bulkTopic, setBulkTopic] = useState("");
  const [picker, setPicker] = useState<{ url: string; topic: string } | null>(null);
  const [showCopy, setShowCopy] = useState(false);

  const reload = useCallback(async () => {
    const [s, st] = await Promise.all([listSources(), sourceStats()]);
    setSources(s);
    setStats(st);
  }, []);

  useEffect(() => {
    reload().catch((e) => setNotice({ kind: "err", text: (e as Error).message }));
  }, [reload]);

  const topics = useMemo(
    () => [...new Set(sources.map((s) => s.topic).filter((t): t is string => !!t))].sort((a, b) => a.localeCompare(b, "vi")),
    [sources],
  );
  const shown = topicFilter ? sources.filter((s) => s.topic === topicFilter) : sources;
  const total24h = [...stats.values()].reduce((n, s) => n + Number(s.last_24h), 0);
  const lastScan = sources.reduce<string | null>((m, s) => (s.last_scan_at && (!m || s.last_scan_at > m) ? s.last_scan_at : m), null);

  /** Quét lần đầu các kênh vừa copy từ tài khoản khác. */
  async function scanCopied(ids: string[]) {
    if (!ids.length) {
      setNotice({ kind: "info", text: "Các kênh đã chọn đều có sẵn trong danh sách của bạn." });
      return;
    }
    await reload();
    let found = 0;
    const failed: string[] = [];
    for (const id of ids) {
      setBusy(id);
      setNotice({ kind: "info", text: `Đã copy ${ids.length} kênh. Đang quét tin lần đầu…` });
      try {
        const r = await scan(id);
        const rep = r.reports[0];
        if (rep?.ok) found += rep.added;
        else failed.push(rep?.name ?? id);
      } catch {
        failed.push(id);
      }
    }
    setBusy(null);
    setNotice({
      kind: failed.length ? "err" : "ok",
      text: `Đã copy ${ids.length} kênh, lấy được ${formatNumber(found)} tin.` + (failed.length ? ` Không quét được: ${failed.join(", ")}.` : ""),
    });
    await reload();
  }

  async function addAndScan(rows: NewSource[], disableId: string | null = null) {
    setBusy("add");
    try {
      const added = await addSources(rows);
      if (disableId) await updateSource(disableId, { enabled: false });
      const skipped = rows.length - added.length;
      setNotice({
        kind: "info",
        text: `Đã thêm ${added.length} kênh${skipped ? ` (${skipped} kênh đã có sẵn, bỏ qua)` : ""}. Đang quét tin lần đầu…`,
      });
      await reload();
      let ok = 0;
      let found = 0;
      const failed: string[] = [];
      for (const s of added) {
        setBusy(s.id);
        try {
          const r = await scan(s.id);
          const rep = r.reports[0];
          if (rep?.ok) {
            ok++;
            found += rep.added;
          } else failed.push(s.name);
        } catch {
          failed.push(s.name);
        }
      }
      setNotice({
        kind: failed.length ? "err" : "ok",
        text:
          `Đã thêm ${added.length} kênh, lấy được ${formatNumber(found)} tin.` +
          (failed.length ? ` Không quét được: ${failed.join(", ")}.` : ""),
      });
      await reload();
    } catch (e) {
      setNotice({ kind: "err", text: `Không thêm được: ${(e as Error).message}` });
    } finally {
      setBusy(null);
    }
  }

  async function submitOne(e: FormEvent) {
    e.preventDefault();
    const clean = cleanSourceUrl(url);
    if (!clean) {
      setNotice({ kind: "err", text: "Đường link không hợp lệ. Ví dụ đúng: https://vietnamnet.vn" });
      return;
    }
    await addAndScan([{ url: clean, name, topic }]);
    setUrl("");
    setName("");
  }

  async function submitBulk(e: FormEvent) {
    e.preventDefault();
    const lines = bulk.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const rows: { url: string; topic?: string }[] = [];
    const bad: string[] = [];
    for (const line of lines) {
      // Mỗi dòng: link, có thể kèm " | chủ đề"
      const [rawUrl, rawTopic] = line.split("|").map((x) => x.trim());
      const clean = cleanSourceUrl(rawUrl);
      if (clean) rows.push({ url: clean, topic: rawTopic || bulkTopic });
      else bad.push(rawUrl);
    }
    if (!rows.length) {
      setNotice({ kind: "err", text: "Không có đường link hợp lệ nào." });
      return;
    }
    if (bad.length) setNotice({ kind: "err", text: `Bỏ qua link không hợp lệ: ${bad.join(", ")}` });
    await addAndScan(rows);
    setBulk("");
  }

  async function scanOne(s: Source) {
    setBusy(s.id);
    try {
      const r = await scan(s.id);
      const rep = r.reports[0];
      setNotice(
        rep?.ok
          ? { kind: "ok", text: `${s.name}: tìm thấy ${rep.found} tin, ${rep.added} tin mới.` }
          : { kind: "err", text: `${s.name}: ${rep?.error ?? "không quét được"}` },
      );
      await reload();
    } catch (e) {
      setNotice({ kind: "err", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function scanAll() {
    setBusy("all");
    setNotice({ kind: "info", text: "Đang quét tất cả kênh đang bật…" });
    try {
      const r = await scan();
      const failed = r.reports.filter((x) => !x.ok);
      setNotice({
        kind: failed.length ? "err" : "ok",
        text: `Quét xong ${r.scanned} kênh, thêm ${formatNumber(r.added)} tin mới.` + (failed.length ? ` ${failed.length} kênh bị lỗi.` : ""),
      });
      await reload();
    } catch (e) {
      setNotice({ kind: "err", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function toggle(s: Source) {
    await updateSource(s.id, { enabled: !s.enabled }).catch((e) => setNotice({ kind: "err", text: e.message }));
    await reload();
  }

  async function changeTopic(s: Source, t: string) {
    await updateSource(s.id, { topic: t.trim() || null }).catch((e) => setNotice({ kind: "err", text: e.message }));
    await reload();
  }

  async function remove(s: Source) {
    if (!confirm(`Xóa kênh "${s.name}"? Các tin của kênh này trong danh sách của bạn cũng bị xóa.`)) return;
    await deleteSource(s.id).catch((e) => setNotice({ kind: "err", text: e.message }));
    await reload();
  }

  return (
    <main className="page">
      <div className="row between">
        <div>
          <h1>Kênh nguồn ({sources.length})</h1>
          <div className="muted" style={{ marginTop: 6 }}>
            {formatNumber(total24h)} tin trong 24 giờ qua · lần quét gần nhất {formatTime(lastScan)}
          </div>
        </div>
        <div className="row">
          <button className="btn" onClick={() => setShowCopy((v) => !v)} disabled={!!busy}>
            Copy từ tài khoản khác
          </button>
          <button className="btn primary" onClick={scanAll} disabled={!!busy || sources.length === 0}>
            <IconRefresh className={busy === "all" ? "spin" : undefined} />
            Quét tất cả kênh
          </button>
        </div>
      </div>

      {showCopy && <CopySources onCopied={scanCopied} onClose={() => setShowCopy(false)} />}

      {notice && (
        <div className={`notice ${notice.kind}`} role="status">
          <span style={{ flex: 1 }}>{notice.text}</span>
          <button className="btn sm" onClick={() => setNotice(null)}>
            Đóng
          </button>
        </div>
      )}

      <datalist id="topics">
        {topics.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>

      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16 }}>
        <form className="panel" onSubmit={submitOne} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h2>Thêm một kênh</h2>
          <label className="field">
            Đường link trang báo
            <input className="input" placeholder="https://vietnamnet.vn" value={url} onChange={(e) => setUrl(e.target.value)} required />
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 10 }}>
            <label className="field">
              Tên (tùy chọn)
              <input className="input" placeholder="Tự lấy theo tên miền" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="field">
              Chủ đề (tùy chọn)
              <input className="input" list="topics" placeholder="VD: Chính trị Hoa Kỳ" value={topic} onChange={(e) => setTopic(e.target.value)} />
            </label>
          </div>
          <div className="row">
            <button className="btn primary" type="submit" disabled={!!busy}>
              Thêm cả trang và quét
            </button>
            <button
              type="button"
              className="btn"
              disabled={!!busy}
              onClick={() => {
                const clean = cleanSourceUrl(url);
                if (!clean) setNotice({ kind: "err", text: "Nhập đường link trang báo trước, ví dụ https://vietnamnet.vn" });
                else setPicker({ url: clean, topic });
              }}
            >
              Chọn chuyên mục…
            </button>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            “Thêm cả trang” lấy tin mọi chuyên mục. “Chọn chuyên mục” để chỉ lấy những chuyên mục bạn quan tâm. Cũng có thể dán thẳng link chuyên mục, link RSS, link kênh YouTube (youtube.com/@tenkenh), hoặc link RSS của Fanpage Facebook tạo từ rss.app.
          </p>
        </form>

        <form className="panel" onSubmit={submitBulk} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h2>Nạp hàng loạt</h2>
          <label className="field">
            Mỗi dòng một link (có thể thêm “| chủ đề” ở cuối)
            <textarea
              className="textarea"
              placeholder={"https://vietnamnet.vn\nhttps://www.foxnews.com | Chính trị Hoa Kỳ"}
              value={bulk}
              onChange={(e) => setBulk(e.target.value)}
              required
            />
          </label>
          <div className="row">
            <input className="input" list="topics" aria-label="Chủ đề chung" placeholder="Chủ đề chung (tùy chọn)" value={bulkTopic} onChange={(e) => setBulkTopic(e.target.value)} style={{ flex: "1 1 180px" }} />
            <button className="btn primary" type="submit" disabled={!!busy}>
              Tiến hành nạp
            </button>
          </div>
        </form>
      </section>

      {picker && (
        <SectionPicker
          key={picker.url}
          siteUrl={picker.url}
          topic={picker.topic}
          existing={sources}
          onAdd={(rows, disableId) => addAndScan(rows, disableId)}
          onClose={() => setPicker(null)}
        />
      )}

      <div className="row between">
        <h2>Danh sách kênh</h2>
        <select className="select" aria-label="Lọc chủ đề" value={topicFilter} onChange={(e) => setTopicFilter(e.target.value)}>
          <option value="">Tất cả chủ đề</option>
          {topics.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </div>

      {sources.length === 0 ? (
        <div className="empty">
          <b>Chưa có kênh nào</b>Thêm trang báo đầu tiên ở khung phía trên.
        </div>
      ) : (
        <div className="table-wrap">
          <table style={{ minWidth: 1000 }}>
            <thead>
              <tr>
                <th>TÊN KÊNH / LINK</th>
                <th>CHỦ ĐỀ</th>
                <th className="num">TIN 24H</th>
                <th className="num">CHƯA ĐỌC</th>
                <th className="num">TỔNG</th>
                <th>CÁCH LẤY TIN</th>
                <th>LẦN QUÉT CUỐI</th>
                <th style={{ textAlign: "right" }}>THAO TÁC</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => {
                const st = stats.get(s.id);
                return (
                  <tr key={s.id} className={s.enabled ? undefined : "disabled"}>
                    <td>
                      <div style={{ fontWeight: 600 }}>
                        {s.name} {s.section ? <span className="tag topic">Chuyên mục</span> : null}
                      </div>
                      {s.url.startsWith("manual://") ? (
                        <div className="small muted">Tin dán từ ngoài vào</div>
                      ) : (
                        <a className="url" href={s.url} target="_blank" rel="noopener noreferrer">
                          {s.url}
                        </a>
                      )}
                    </td>
                    <td>
                      <input
                        className="input"
                        list="topics"
                        aria-label={`Chủ đề của ${s.name}`}
                        defaultValue={s.topic ?? ""}
                        placeholder="—"
                        style={{ minHeight: 36, width: 160, fontSize: 12 }}
                        onBlur={(e) => e.target.value.trim() !== (s.topic ?? "") && changeTopic(s, e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                      />
                    </td>
                    <td className="num" style={{ fontSize: 17, fontWeight: 700 }}>
                      {formatNumber(Number(st?.last_24h ?? 0))}
                    </td>
                    <td className="num" style={{ color: "#7cc0ff", fontWeight: 600 }}>
                      {formatNumber(Number(st?.unread ?? 0))}
                    </td>
                    <td className="num">{formatNumber(Number(st?.total ?? 0))}</td>
                    <td className="muted">{s.url.startsWith("manual://") ? "Dán tay" : methodLabel(s.last_scan_at ? s.method : null)}</td>
                    <td>
                      {s.url.startsWith("manual://") ? (
                        <span className="muted">Không quét</span>
                      ) : !s.enabled ? (
                        <span>
                          <span className="dot off" />
                          Đang tắt
                        </span>
                      ) : s.last_status === "error" ? (
                        <div>
                          <span className="dot err" />
                          {formatTime(s.last_scan_at)}
                          <div className="err-text">{s.last_error}</div>
                        </div>
                      ) : s.last_scan_at ? (
                        <span>
                          <span className="dot ok" />
                          {formatTime(s.last_scan_at)}
                        </span>
                      ) : (
                        <span className="muted">Chưa quét</span>
                      )}
                    </td>
                    <td>
                      <div className="actions">
                        {!s.section && !s.url.startsWith("manual://") && (
                          <button
                            className="btn sm"
                            onClick={() => {
                              setPicker({ url: s.url, topic: s.topic ?? "" });
                              window.scrollTo({ top: 0, behavior: "smooth" });
                            }}
                            disabled={!!busy}
                          >
                            Chuyên mục…
                          </button>
                        )}
                        {!s.url.startsWith("manual://") && (
                          <>
                            <button className="btn sm" onClick={() => scanOne(s)} disabled={!!busy}>
                              {busy === s.id ? "Đang quét…" : "Quét"}
                            </button>
                            <button className="btn sm" onClick={() => toggle(s)} disabled={!!busy}>
                              {s.enabled ? "Tắt" : "Bật"}
                            </button>
                          </>
                        )}
                        <button className="btn sm danger" onClick={() => remove(s)} disabled={!!busy}>
                          Xóa
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
