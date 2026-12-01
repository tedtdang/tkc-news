import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  AI_MODELS,
  aiKey,
  aiMonthUsage,
  deleteReadResults,
  deleteResults,
  deleteSkill,
  emptyFilters,
  getAiSettings,
  listFeed,
  listResults,
  listSkills,
  resultSkillsByArticle,
  runSkillOn,
  saveAiPrefs,
  saveSkill,
  setResultsRead,
  setSaved,
  setSavedMany,
  type AiModel,
  type AiResult,
  type AiSettings,
  type FeedItem,
  type Skill,
} from "../lib/api";
import { formatNumber, formatTime } from "../lib/format";
import { IconCheck, IconExternal } from "../components/Icons";

export type AiTab = "saved" | "results" | "skills" | "key";

export function notifyResultsChanged() {
  window.dispatchEvent(new Event("tkc:results-changed"));
}

export default function Ai({ tab }: { tab: AiTab }) {
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [skills, setSkills] = useState<Skill[]>([]);

  const reloadSettings = useCallback(() => getAiSettings().then(setSettings).catch(() => {}), []);
  const reloadSkills = useCallback(() => listSkills().then(setSkills).catch(() => {}), []);
  useEffect(() => {
    reloadSettings();
    reloadSkills();
  }, [reloadSettings, reloadSkills]);

  const sub = (t: AiTab, label: string) => (
    <a href={`#/ai/${t}`} aria-current={tab === t ? "page" : undefined}>
      {label}
    </a>
  );

  return (
    <main className="page">
      <div className="row between">
        <div>
          <h1>Xử lý AI</h1>
          <div className="muted" style={{ marginTop: 6 }}>
            Chạy kỹ năng (tóm tắt, dịch…) cho các tin bạn đã lưu, bằng API key Claude của riêng bạn.
          </div>
        </div>
      </div>
      <nav className="subnav" aria-label="Mục trong Xử lý AI">
        {sub("saved", "Tin đã lưu")}
        {sub("results", "Kết quả")}
        {sub("skills", "Kỹ năng")}
        {sub("key", "API key")}
      </nav>
      {tab === "saved" && <SavedTab skills={skills} settings={settings} />}
      {tab === "results" && <ResultsTab skills={skills} />}
      {tab === "skills" && <SkillsTab skills={skills} reload={reloadSkills} />}
      {tab === "key" && <KeyTab settings={settings} reload={reloadSettings} />}
    </main>
  );
}

// ======================================================================= Tin đã lưu
function SavedTab({ skills, settings }: { skills: Skill[]; settings: AiSettings | null }) {
  const [items, setItems] = useState<FeedItem[]>([]);
  const [done, setDone] = useState<Map<number, string[]>>(new Map());
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [skillId, setSkillId] = useState("");
  const [unsaveAfter, setUnsaveAfter] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number; failed: number } | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err" | "info"; text: string } | null>(null);

  const keyOf = (it: FeedItem) => `${it.source_id}:${it.article_id}`;

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const list = await listFeed({ ...emptyFilters, status: "saved" }, 0, 300);
      setItems(list);
      setDone(await resultSkillsByArticle(list.map((i) => i.article_id)));
      setPicked((p) => new Set([...p].filter((k) => list.some((i) => keyOf(i) === k))));
    } catch (e) {
      setNotice({ kind: "err", text: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);
  useEffect(() => {
    if (!skillId && skills.length) setSkillId(skills[0].id);
  }, [skills, skillId]);

  const chosen = items.filter((i) => picked.has(keyOf(i)));
  const allPicked = items.length > 0 && chosen.length === items.length;
  const hasKey = !!settings?.key_last4;
  const running = progress !== null && progress.done < progress.total;

  function toggle(it: FeedItem) {
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(keyOf(it))) n.delete(keyOf(it));
      else n.add(keyOf(it));
      return n;
    });
  }

  async function run() {
    const skill = skills.find((s) => s.id === skillId);
    if (!skill || !chosen.length) return;
    const queue = [...chosen];
    const succeeded: FeedItem[] = [];
    const errors: string[] = [];
    setNotice({ kind: "info", text: `Đang chạy “${skill.name}” cho ${queue.length} tin…` });
    setProgress({ done: 0, total: queue.length, failed: 0 });
    let fatal: string | null = null;
    async function worker() {
      for (let it = queue.shift(); it && !fatal; it = queue.shift()) {
        try {
          const r = await runSkillOn(skill!.id, it);
          if (r.error) {
            errors.push(r.error);
            // Lỗi do key/tiền/giới hạn: dừng luôn, không chạy tiếp các tin còn lại.
            if (/API key|hết tiền|giới hạn chi tiêu|chưa cài/i.test(r.error)) fatal = r.error;
          } else succeeded.push(it);
        } catch (e) {
          const msg = (e as Error).message;
          errors.push(msg);
          if (/API key|hết tiền|giới hạn chi tiêu|chưa cài/i.test(msg)) fatal = msg;
        }
        setProgress((p) => p && { ...p, done: p.done + 1, failed: errors.length });
      }
    }
    await Promise.all([worker(), worker()]);
    setProgress((p) => p && { ...p, done: p.total });
    if (unsaveAfter && succeeded.length) await setSavedMany(succeeded, false);
    notifyResultsChanged();
    setPicked(new Set());
    setNotice({
      kind: errors.length ? "err" : "ok",
      text:
        `Xong: ${succeeded.length} tin đã xử lý.` +
        (fatal ? ` Dừng lại vì: ${fatal}` : errors.length ? ` ${errors.length} tin bị lỗi: ${[...new Set(errors)].join("; ")}` : ""),
    });
    await reload();
  }

  async function unsave(it: FeedItem) {
    await setSaved(it, false).catch((e) => setNotice({ kind: "err", text: e.message }));
    await reload();
  }

  return (
    <>
      {!hasKey && settings && (
        <div className="notice info">
          <span style={{ flex: 1 }}>Bạn chưa cài API key Claude nên chưa chạy được kỹ năng.</span>
          <a className="btn sm primary" href="#/ai/key">
            Cài API key
          </a>
        </div>
      )}

      <section className="panel row" style={{ padding: 14 }} aria-label="Chạy kỹ năng">
        <label className="check">
          <input
            type="checkbox"
            checked={allPicked}
            disabled={!items.length}
            onChange={() => setPicked(allPicked ? new Set() : new Set(items.map(keyOf)))}
          />
          Chọn tất cả
        </label>
        <span className="muted">· đã chọn {chosen.length}</span>
        <div className="spacer" />
        <select className="select" aria-label="Kỹ năng" value={skillId} onChange={(e) => setSkillId(e.target.value)}>
          {skills.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <label className="check">
          <input type="checkbox" checked={unsaveAfter} onChange={(e) => setUnsaveAfter(e.target.checked)} />
          Xong thì bỏ khỏi danh sách này
        </label>
        <button className="btn primary" disabled={!hasKey || !chosen.length || !skillId || running} onClick={run}>
          {running ? `Đang chạy ${progress!.done}/${progress!.total}…` : `Chạy kỹ năng cho ${chosen.length} tin`}
        </button>
      </section>

      {progress && (
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
          <span style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
        </div>
      )}

      {notice && (
        <div className={`notice ${notice.kind}`} role="status">
          <span style={{ flex: 1 }}>{notice.text}</span>
          {notice.kind !== "info" && (
            <a className="btn sm" href="#/ai/results">
              Xem kết quả
            </a>
          )}
          <button className="btn sm" onClick={() => setNotice(null)}>
            Đóng
          </button>
        </div>
      )}

      {!loading && items.length === 0 && (
        <div className="empty">
          <b>Chưa có tin nào được lưu</b>
          Ở trang <a href="#/">Tin tức</a>, bấm biểu tượng lưu trên từng tin, hoặc chọn nhiều tin rồi bấm “Chuyển sang Xử lý AI”.
        </div>
      )}

      <section className="list" aria-busy={loading}>
        {items.map((it) => {
          const k = keyOf(it);
          const ran = done.get(it.article_id) ?? [];
          return (
            <article key={k} className="list-row">
              <input type="checkbox" checked={picked.has(k)} onChange={() => toggle(it)} aria-label={`Chọn: ${it.title}`} />
              <div className="list-main">
                <div className="row small" style={{ gap: 8 }}>
                  <span style={{ color: "var(--link)", fontWeight: 600 }}>{it.source_name}</span>
                  <span className="muted">{formatTime(it.ts)}</span>
                  {ran.map((s) => (
                    <span key={s} className="tag green">
                      ✓ {s}
                    </span>
                  ))}
                </div>
                <a className="list-title" href={it.url} target="_blank" rel="noopener noreferrer">
                  {it.title}
                </a>
                {it.summary && <p className="card-sum" style={{ WebkitLineClamp: 2 }}>{it.summary}</p>}
              </div>
              <button className="btn sm" onClick={() => unsave(it)}>
                Bỏ lưu
              </button>
            </article>
          );
        })}
      </section>
    </>
  );
}

// ======================================================================= Kết quả
function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  const dm = `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
  return same(d, today) ? `Hôm nay · ${dm}` : same(d, y) ? `Hôm qua · ${dm}` : `${dm}/${d.getFullYear()}`;
}

function ResultsTab({ skills }: { skills: Skill[] }) {
  const [status, setStatus] = useState<"unread" | "read" | "all">("unread");
  const [skillId, setSkillId] = useState("");
  const [limit, setLimit] = useState(100);
  const [rows, setRows] = useState<AiResult[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await listResults({ status, skillId, limit }));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [status, skillId, limit]);
  useEffect(() => {
    reload();
  }, [reload]);

  const groups = useMemo(() => {
    const m = new Map<string, AiResult[]>();
    for (const r of rows) {
      const k = dayLabel(r.created_at);
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m.entries()];
  }, [rows]);

  async function act(fn: () => Promise<void>) {
    try {
      await fn();
      setPicked(new Set());
      notifyResultsChanged();
      await reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function toggleRead(r: AiResult) {
    setRows((xs) => xs.map((x) => (x.id === r.id ? { ...x, is_read: !r.is_read } : x)));
    await setResultsRead([r.id], !r.is_read).catch((e) => setError(e.message));
    notifyResultsChanged();
  }

  const allPicked = rows.length > 0 && picked.size === rows.length;

  return (
    <>
      <section className="panel row" style={{ padding: 14 }} aria-label="Bộ lọc kết quả">
        <div className="seg" role="group" aria-label="Trạng thái">
          {(["unread", "read", "all"] as const).map((s) => (
            <button key={s} aria-pressed={status === s} onClick={() => setStatus(s)}>
              {s === "unread" ? "Chưa đọc" : s === "read" ? "Đã đọc" : "Tất cả"}
            </button>
          ))}
        </div>
        <select className="select" aria-label="Kỹ năng" value={skillId} onChange={(e) => setSkillId(e.target.value)}>
          <option value="">Mọi kỹ năng</option>
          {skills.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </section>

      <section className="row" aria-label="Thao tác hàng loạt">
        <label className="check">
          <input type="checkbox" checked={allPicked} disabled={!rows.length} onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map((r) => r.id)))} />
          Chọn tất cả
        </label>
        <span className="muted">· đã chọn {picked.size}</span>
        <div className="spacer" />
        <button className="btn sm" disabled={!picked.size} onClick={() => act(() => setResultsRead([...picked], true))}>
          ✓ Đánh dấu đã đọc
        </button>
        <button
          className="btn sm danger"
          disabled={!picked.size}
          onClick={() => confirm(`Xóa ${picked.size} kết quả đã chọn?`) && act(() => deleteResults([...picked]))}
        >
          Xóa tin đã chọn
        </button>
        <button className="btn sm danger" onClick={() => confirm("Xóa tất cả kết quả đã đọc?") && act(deleteReadResults)}>
          Xóa hết tin đã đọc
        </button>
      </section>

      {error && <div className="notice err">{error}</div>}

      {!loading && rows.length === 0 && (
        <div className="empty">
          <b>{status === "unread" ? "Không còn kết quả chưa đọc" : "Chưa có kết quả nào"}</b>
          Vào <a href="#/ai/saved">Tin đã lưu</a>, chọn tin và chạy một kỹ năng.
        </div>
      )}

      {groups.map(([day, list]) => (
        <section key={day} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <h2 className="day">
            {day} <span className="muted">· {list.length} tin</span>
          </h2>
          {list.map((r) => (
            <article key={r.id} className={`result${r.is_read ? " read" : ""}`}>
              <input
                type="checkbox"
                checked={picked.has(r.id)}
                aria-label={`Chọn: ${r.title}`}
                onChange={() =>
                  setPicked((p) => {
                    const n = new Set(p);
                    if (n.has(r.id)) n.delete(r.id);
                    else n.add(r.id);
                    return n;
                  })
                }
              />
              <div className="list-main">
                <div className="row small" style={{ gap: 8 }}>
                  {!r.is_read && <span className="dot-unread" aria-label="Chưa đọc" />}
                  <span style={{ color: "var(--link)", fontWeight: 600 }}>{r.source_name}</span>
                  <span className="muted">{formatTime(r.created_at)}</span>
                  <span className={`tag ${r.status === "done" ? "green" : "err"}`}>{r.skill_name}</span>
                  {r.status === "error" && <span className="tag err">Lỗi</span>}
                </div>
                <a className="list-title" href={r.url} target="_blank" rel="noopener noreferrer">
                  {r.title}
                </a>
                {r.status === "done" ? <div className="output">{r.output}</div> : <div className="err-text">{r.error}</div>}
              </div>
              <div className="result-actions">
                <button
                  className={`btn icon${r.is_read ? " on" : ""}`}
                  aria-label={r.is_read ? "Đánh dấu chưa đọc" : "Đánh dấu đã đọc"}
                  title={r.is_read ? "Đánh dấu chưa đọc" : "Đánh dấu đã đọc"}
                  onClick={() => toggleRead(r)}
                >
                  <IconCheck />
                </button>
                <a className="btn icon" href={r.url} target="_blank" rel="noopener noreferrer" aria-label="Mở bài gốc" title="Mở bài gốc">
                  <IconExternal />
                </a>
                {r.output && (
                  <button
                    className="btn icon"
                    aria-label="Sao chép kết quả"
                    title="Sao chép"
                    onClick={() => navigator.clipboard?.writeText(`${r.title}\n${r.url}\n\n${r.output}`)}
                  >
                    ⧉
                  </button>
                )}
                <button
                  className="btn icon danger"
                  aria-label="Xóa"
                  title="Xóa"
                  onClick={() => confirm("Xóa kết quả này?") && act(() => deleteResults([r.id]))}
                >
                  ✕
                </button>
              </div>
            </article>
          ))}
        </section>
      ))}

      {rows.length === limit && (
        <div className="row" style={{ justifyContent: "center" }}>
          <button className="btn" onClick={() => setLimit((l) => l + 100)}>
            Tải thêm
          </button>
        </div>
      )}
    </>
  );
}

// ======================================================================= Kỹ năng
function SkillsTab({ skills, reload }: { skills: Skill[]; reload: () => void }) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [error, setError] = useState<string | null>(null);

  function open(s: Skill | null) {
    setEditing(s ? s.id : "new");
    setName(s?.name ?? "");
    setInstructions(s?.instructions ?? "");
    setError(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await saveSkill({
        id: editing === "new" ? undefined : editing!,
        name: name.trim(),
        instructions: instructions.trim(),
        sort: skills.length + 1,
      });
      setEditing(null);
      reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function remove(s: Skill) {
    if (!confirm(`Xóa kỹ năng “${s.name}”? Các kết quả đã tạo vẫn được giữ.`)) return;
    await deleteSkill(s.id).catch((e) => setError(e.message));
    reload();
  }

  const form = (
    <form className="panel" onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 12, borderColor: "var(--blue-line)" }}>
      <h2>{editing === "new" ? "Kỹ năng mới" : "Sửa kỹ năng"}</h2>
      <label className="field">
        Tên kỹ năng
        <input className="input" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="VD: Tóm tắt 5 ý" />
      </label>
      <label className="field">
        Hướng dẫn cho AI (viết như đang dặn một người trợ lý)
        <textarea
          className="textarea"
          required
          maxLength={4000}
          rows={7}
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          placeholder={"VD: Tóm tắt bài báo thành 5 ý chính bằng tiếng Việt.\nGiữ lại các con số quan trọng."}
        />
      </label>
      {error && <div className="notice err">{error}</div>}
      <div className="row">
        <button className="btn primary">Lưu</button>
        <button type="button" className="btn" onClick={() => setEditing(null)}>
          Hủy
        </button>
      </div>
    </form>
  );

  return (
    <>
      <div className="row between">
        <p className="muted" style={{ margin: 0 }}>
          Mỗi kỹ năng là một cách AI giúp bạn đọc tin. Bạn tự viết hướng dẫn bằng tiếng Việt.
        </p>
        <button className="btn primary" onClick={() => open(null)}>
          + Tạo kỹ năng mới
        </button>
      </div>
      {editing === "new" && form}
      <section className="cards" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))" }}>
        {skills.map((s) =>
          editing === s.id ? (
            <div key={s.id} style={{ gridColumn: "1 / -1" }}>
              {form}
            </div>
          ) : (
            <article key={s.id} className="card">
              <h3 className="card-title">{s.name}</h3>
              <p className="output" style={{ margin: 0, color: "var(--text-2)", fontSize: 13 }}>
                {s.instructions}
              </p>
              <div className="card-foot">
                <span className="spacer" />
                <button className="btn sm" onClick={() => open(s)}>
                  Sửa
                </button>
                <button className="btn sm danger" onClick={() => remove(s)}>
                  Xóa
                </button>
              </div>
            </article>
          ),
        )}
      </section>
      {error && !editing && <div className="notice err">{error}</div>}
    </>
  );
}

// ======================================================================= API key
function KeyTab({ settings, reload }: { settings: AiSettings | null; reload: () => void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [usage, setUsage] = useState<{ runs: number; cost_usd: number } | null>(null);
  const [limit, setLimit] = useState("");

  useEffect(() => {
    aiMonthUsage().then(setUsage).catch(() => {});
  }, []);
  useEffect(() => {
    if (settings) setLimit(settings.monthly_limit_usd == null ? "" : String(settings.monthly_limit_usd));
  }, [settings]);

  async function saveKey(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await aiKey.save(key.trim());
      setKey("");
      setMsg({ kind: "ok", text: "Đã kiểm tra và lưu API key." });
      reload();
    } catch (err) {
      setMsg({ kind: "err", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function removeKey() {
    if (!confirm("Xóa API key? Các kỹ năng AI sẽ không chạy được cho tới khi bạn cài key mới.")) return;
    setBusy(true);
    try {
      await aiKey.remove();
      setMsg({ kind: "ok", text: "Đã xóa API key." });
      reload();
    } catch (err) {
      setMsg({ kind: "err", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function savePrefs(model: AiModel, limitText: string) {
    const n = limitText.trim() === "" ? null : Number(limitText.replace(",", "."));
    if (n !== null && (!Number.isFinite(n) || n < 0)) {
      setMsg({ kind: "err", text: "Giới hạn chi tiêu phải là số không âm." });
      return;
    }
    try {
      await saveAiPrefs({ model, monthly_limit_usd: n });
      setMsg({ kind: "ok", text: "Đã lưu cài đặt." });
      reload();
    } catch (err) {
      setMsg({ kind: "err", text: (err as Error).message });
    }
  }

  const model = settings?.model ?? "claude-opus-5-5";

  return (
    <div className="two-col">
      <div style={{ display: "flex", flexDirection: "column", gap: 16, flex: "999 1 520px", minWidth: 0 }}>
        <form className="panel" onSubmit={saveKey} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="row between">
            <h2>API key Claude của tôi</h2>
            {settings?.key_last4 ? (
              <span className="tag green">● Đã kết nối</span>
            ) : (
              <span className="tag">Chưa cài</span>
            )}
          </div>
          <p className="muted" style={{ margin: 0 }}>
            Các kỹ năng AI dùng key này và tính tiền vào tài khoản Claude của bạn.
          </p>
          <label className="field">
            {settings?.key_last4 ? "Thay bằng key mới" : "API key"}
            <div className="row">
              <input
                className="input"
                type="password"
                autoComplete="off"
                placeholder="sk-ant-…"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                style={{ flex: "1 1 260px", fontFamily: "ui-monospace, monospace" }}
                required
              />
              <button className="btn primary" disabled={busy || !key.trim()}>
                {busy ? "Đang kiểm tra…" : "Kiểm tra và lưu"}
              </button>
            </div>
          </label>
          {settings?.key_last4 && (
            <div className="small muted">
              Đang dùng key kết thúc bằng <b style={{ color: "var(--text-2)" }}>…{settings.key_last4}</b> · lưu lúc{" "}
              {formatTime(settings.key_saved_at)} ·{" "}
              <button type="button" className="linkbtn" onClick={removeKey} disabled={busy}>
                Xóa key
              </button>
            </div>
          )}
          <div className="notice ok small">
            🔒 Key được mã hóa và cất trên máy chủ. Sau khi lưu, không ai xem lại được toàn bộ key, kể cả quản trị viên. Chỉ hiện 4 ký tự cuối.
          </div>
          {msg && <div className={`notice ${msg.kind}`} role="status">{msg.text}</div>}
        </form>

        <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h2>Mô hình AI</h2>
          <div className="models">
            {AI_MODELS.map((m) => (
              <label key={m.id} className={`model${model === m.id ? " on" : ""}`}>
                <input type="radio" name="model" checked={model === m.id} onChange={() => savePrefs(m.id, limit)} />
                <span>
                  <b>{m.name}</b>
                  <span className="small">{m.note}</span>
                  <span className="small muted">{m.price}</span>
                </span>
              </label>
            ))}
          </div>
        </section>

        <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <h2>Mức dùng tháng này</h2>
          <div className="minis" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
            <div className="mini">
              <b>{usage ? formatNumber(usage.runs) : "…"}</b>
              <span>Lần chạy kỹ năng</span>
            </div>
            <div className="mini">
              <b>{usage ? `${Number(usage.cost_usd).toFixed(3)} USD` : "…"}</b>
              <span>Chi phí ước tính</span>
            </div>
          </div>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              savePrefs(model, limit);
            }}
          >
            <label className="row" style={{ gap: 8 }}>
              <span className="small">Tự dừng khi chi phí tháng vượt</span>
              <input className="input" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="không giới hạn" style={{ width: 130 }} />
              <span className="small">USD</span>
            </label>
            <button className="btn sm">Lưu</button>
          </form>
          <div className="small muted">Con số trong app là ước tính. Hóa đơn chính xác xem ở Claude Console.</div>
        </section>
      </div>

      <aside className="panel" style={{ flex: "1 1 300px", minWidth: 0, display: "flex", flexDirection: "column", gap: 12, alignSelf: "flex-start" }}>
        <h2>Chưa có API key? Làm theo 4 bước</h2>
        <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 10, lineHeight: 1.55 }}>
          <li>
            Vào{" "}
            <a href="https://platform.claude.com/" target="_blank" rel="noopener noreferrer">
              platform.claude.com
            </a>{" "}
            và đăng ký bằng email.
          </li>
          <li>
            Vào mục <b>Billing</b>, nạp tiền (ví dụ 5 USD).
          </li>
          <li>
            Vào mục <b>API Keys</b> → <b>Create Key</b> → sao chép key (bắt đầu bằng <span className="code">sk-ant-</span>).
          </li>
          <li>
            Dán vào ô <b>API key</b> rồi bấm <b>Kiểm tra và lưu</b>.
          </li>
        </ol>
        <div className="small muted" style={{ borderTop: "1px solid #26262b", paddingTop: 12 }}>
          Không cài key vẫn quét, đếm và đọc tin được. Chỉ các kỹ năng AI bị khóa.
        </div>
      </aside>
    </div>
  );
}
