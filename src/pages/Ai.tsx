import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  PROVIDERS,
  aiKey,
  aiMonthUsage,
  deleteReadResults,
  deleteResults,
  deleteSkill,
  reorderSkills,
  emptyFilters,
  getAiSettings,
  listFeed,
  listResults,
  listSkills,
  resultSkillsByArticle,
  runSkillOn,
  listAiKeys,
  getSharedAi,
  type SharedAi,
  providerName,
  saveAiSettings,
  saveSkill,
  setResultsRead,
  setSaved,
  setSavedMany,
  type AiKey,
  type ModelOption,
  type MonthUsage,
  type Provider,
  type AiResult,
  type AiSettings,
  type FeedItem,
  type Skill,
} from "../lib/api";
import { formatNumber, formatTime } from "../lib/format";
import { IconCheck, IconExternal } from "../components/Icons";
import ExtLink from "../components/ExtLink";
import AddToGroup from "../components/AddToGroup";
import PasteTab from "./PasteTab";
import LocalModelPicker from "../components/LocalModelPicker";
import { isLocalEngine, isWebLLMDownloaded, runLocalSkill } from "../lib/localAi";

/** AI trong trình duyệt mà chưa tải mô hình thì chưa chạy được. */
async function localNotReady(settings: AiSettings | null): Promise<string | null> {
  if (settings?.provider !== "webllm") return null;
  return (await isWebLLMDownloaded(settings.model))
    ? null
    : "Bạn chưa tải mô hình AI về trình duyệt. Vào thẻ “API key” → khung “AI chạy trên máy” → bấm “Tải mô hình này về máy” (làm một lần).";
}

export type AiTab = "saved" | "results" | "skills" | "key" | "paste";

/** Chạy kỹ năng bằng hãng AI qua API, hoặc bằng AI trên máy nếu người dùng chọn vậy. */
function runAny(settings: AiSettings | null, skillId: string, item: { source_id?: string | null; article_id: number }) {
  if (settings && isLocalEngine(settings.provider)) return runLocalSkill(settings.provider, settings.model, skillId, item);
  return runSkillOn(skillId, item);
}

export function notifyResultsChanged() {
  window.dispatchEvent(new Event("tkc:results-changed"));
}

export default function Ai({ tab }: { tab: AiTab }) {
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [keys, setKeys] = useState<AiKey[]>([]);
  const [shared, setShared] = useState<SharedAi | null>(null);

  const reloadSettings = useCallback(() => {
    getAiSettings().then(setSettings).catch(() => {});
    listAiKeys().then(setKeys).catch(() => {});
    getSharedAi().then(setShared).catch(() => {});
  }, []);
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
            Chạy kỹ năng (tóm tắt, dịch…) cho các tin bạn đã lưu, bằng API key AI của riêng bạn.
          </div>
        </div>
      </div>
      <nav className="subnav" aria-label="Mục trong Xử lý AI">
        {sub("saved", "Tin đã lưu")}
        {sub("paste", "Dán tin")}
        {sub("results", "Kết quả")}
        {sub("skills", "Kỹ năng")}
        {sub("key", "API key")}
      </nav>
      {tab === "saved" && <SavedTab skills={skills} settings={settings} keys={keys} shared={shared} />}
      {tab === "paste" && <PasteTab onSaved={notifyResultsChanged} />}
      {tab === "results" && <ResultsTab skills={skills} settings={settings} keys={keys} shared={shared} />}
      {tab === "skills" && <SkillsTab skills={skills} reload={reloadSkills} />}
      {tab === "key" && <KeyTab settings={settings} keys={keys} shared={shared} reload={reloadSettings} />}
    </main>
  );
}

// ======================================================================= Tin đã lưu
function SavedTab({ skills, settings, keys, shared }: { skills: Skill[]; settings: AiSettings | null; keys: AiKey[]; shared: SharedAi | null }) {
  const [items, setItems] = useState<FeedItem[]>([]);
  const [done, setDone] = useState<Map<number, string[]>>(new Map());
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [skillId, setSkillId] = useState("");
  const [unsaveAfter, setUnsaveAfter] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number; failed: number } | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err" | "info"; text: string } | null>(null);

  const keyOf = (it: FeedItem) => `${it.source_id}:${it.article_id}`;
  const [needDownload, setNeedDownload] = useState(false);
  useEffect(() => {
    localNotReady(settings).then((m) => setNeedDownload(!!m));
  }, [settings]);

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
  const hasKey = !!settings && (isLocalEngine(settings.provider) || keys.some((k) => k.provider === settings.provider) || (!!shared?.enabled && shared.provider === settings.provider));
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
    const notReady = await localNotReady(settings);
    if (notReady) {
      setNotice({ kind: "err", text: notReady });
      return;
    }
    const queue = [...chosen];
    const succeeded: FeedItem[] = [];
    const errors: string[] = [];
    setNotice({ kind: "info", text: `Đang chạy “${skill.name}” cho ${queue.length} tin…` });
    setProgress({ done: 0, total: queue.length, failed: 0 });
    let fatal: string | null = null;
    async function worker() {
      for (let it = queue.shift(); it && !fatal; it = queue.shift()) {
        try {
          const r = await runAny(settings, skill!.id, it);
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
    // AI trên máy chạy từng tin một (máy chỉ chạy được một mô hình mỗi lúc).
    await Promise.all(settings && isLocalEngine(settings.provider) ? [worker()] : [worker(), worker()]);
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
      {needDownload && (
        <div className="notice info">
          <span style={{ flex: 1 }}>
            App đang dùng <b>AI chạy trong trình duyệt</b> nhưng bạn chưa tải mô hình về máy. Tải một lần (vài GB) rồi chạy kỹ năng miễn phí, hoặc
            cài API key của một hãng AI.
          </span>
          <a className="btn sm primary" href="#/ai/key">
            Tải mô hình
          </a>
        </div>
      )}
      {!hasKey && settings && (
        <div className="notice info">
          <span style={{ flex: 1 }}>
            Bạn chưa cài API key cho {providerName(settings.provider)} (hãng AI đang chọn) nên chưa chạy được kỹ năng.
          </span>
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
        {settings && (
          <a className="small muted" href="#/ai/key" title="Đổi hãng / mô hình">
            {providerName(settings.provider)} · {settings.model}
          </a>
        )}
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

      {chosen.length > 0 && (
        <div className="row">
          <span className="small muted">Hoặc gom {chosen.length} tin đã chọn vào nhóm:</span>
          <AddToGroup
            items={chosen.map((i) => ({ article_id: i.article_id, source_name: i.source_name, title: i.title, url: i.url, published_at: i.published_at ?? i.ts }))}
            onDone={(r) => setNotice({ kind: r.ok ? "ok" : "err", text: r.text })}
          />
        </div>
      )}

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
                <ExtLink className="list-title" href={it.url}>
                  {it.title}
                </ExtLink>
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

function ResultsTab({
  skills,
  settings,
  keys,
  shared,
}: {
  skills: Skill[];
  settings: AiSettings | null;
  keys: AiKey[];
  shared: SharedAi | null;
}) {
  const [status, setStatus] = useState<"unread" | "read" | "all">("unread");
  const [runSkill, setRunSkill] = useState("");
  const [running, setRunning] = useState<{ done: number; total: number } | null>(null);
  const [busyArticles, setBusyArticles] = useState<Set<number>>(new Set());
  const hasKey = !!settings && (isLocalEngine(settings.provider) || keys.some((k) => k.provider === settings.provider) || (!!shared?.enabled && shared.provider === settings.provider));
  useEffect(() => {
    if (!runSkill && skills.length) setRunSkill(skills[0].id);
  }, [skills, runSkill]);
  const [skillId, setSkillId] = useState("");
  const [limit, setLimit] = useState(100);
  const [rows, setRows] = useState<AiResult[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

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

  /** Chạy kỹ năng đang chọn cho các bài (mỗi bài một lần), ra kết quả mới. */
  async function runAi(articleIds: number[]) {
    const skill = skills.find((x) => x.id === runSkill);
    const ids = [...new Set(articleIds)];
    if (!skill || !ids.length) return;
    if (!hasKey) {
      setError("Bạn chưa có API key cho hãng AI đang chọn. Vào thẻ “API key” để cài.");
      return;
    }
    const notReady = await localNotReady(settings);
    if (notReady) {
      setError(notReady);
      return;
    }
    setError(null);
    setInfo(null);
    setBusyArticles(new Set(ids));
    setRunning({ done: 0, total: ids.length });
    const queue = [...ids];
    const errors: string[] = [];
    let ok = 0;
    let fatal: string | null = null;
    async function worker() {
      for (let id = queue.shift(); id !== undefined && !fatal; id = queue.shift()) {
        try {
          const r = await runAny(settings, skill!.id, { article_id: id });
          if (r.error) {
            errors.push(r.error);
            if (/API key|hết tiền|giới hạn|chưa cài|hết \d+ lần/i.test(r.error)) fatal = r.error;
          } else ok++;
        } catch (e) {
          const m = (e as Error).message;
          errors.push(m);
          if (/API key|hết tiền|giới hạn|chưa cài|hết \d+ lần/i.test(m)) fatal = m;
        }
        setRunning((p) => p && { ...p, done: p.done + 1 });
      }
    }
    await Promise.all(settings && isLocalEngine(settings.provider) ? [worker()] : [worker(), worker()]);
    setRunning(null);
    setBusyArticles(new Set());
    setPicked(new Set());
    notifyResultsChanged();
    await reload();
    if (errors.length) setError(`Xong ${ok} tin. ` + (fatal ? `Dừng lại vì: ${fatal}` : `${errors.length} tin bị lỗi: ${[...new Set(errors)].join("; ")}`));
    else setInfo(`Đã chạy “${skill.name}” cho ${ok} tin. Kết quả mới nằm trên cùng.`);
  }

  const pickedArticles = rows.filter((r) => picked.has(r.id) && r.article_id != null).map((r) => r.article_id!);
  const runSkillName = skills.find((x) => x.id === runSkill)?.name ?? "kỹ năng";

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
        <select className="select" aria-label="Lọc theo kỹ năng" value={skillId} onChange={(e) => setSkillId(e.target.value)}>
          <option value="">Mọi kỹ năng</option>
          {skills.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <div className="spacer" />
        <span className="small muted">Xử lý lại bằng AI:</span>
        <select className="select" aria-label="Kỹ năng để chạy" value={runSkill} onChange={(e) => setRunSkill(e.target.value)}>
          {skills.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <button className="btn green" disabled={!pickedArticles.length || !!running} onClick={() => runAi(pickedArticles)}>
          {running ? `Đang chạy ${running.done}/${running.total}…` : `✨ Chạy cho ${pickedArticles.length} tin đã chọn`}
        </button>
      </section>

      {running && (
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={running.total} aria-valuenow={running.done}>
          <span style={{ width: `${(running.done / Math.max(1, running.total)) * 100}%` }} />
        </div>
      )}

      <section className="row" aria-label="Thao tác hàng loạt">
        <label className="check">
          <input type="checkbox" checked={allPicked} disabled={!rows.length} onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map((r) => r.id)))} />
          Chọn tất cả
        </label>
        <span className="muted">· đã chọn {picked.size}</span>
        <div className="spacer" />
        {picked.size > 0 && (
          <AddToGroup
            items={rows
              .filter((r) => picked.has(r.id) && r.article_id != null)
              .filter((r, i, a) => a.findIndex((x) => x.article_id === r.article_id) === i)
              .map((r) => ({ article_id: r.article_id!, source_name: r.source_name, title: r.title, url: r.url }))}
            onDone={(r) => (r.ok ? setInfo(r.text) : setError(r.text))}
          />
        )}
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
      {info && (
        <div className="notice ok" role="status">
          <span style={{ flex: 1 }}>{info}</span>
          <a className="btn sm" href="#/groups">
            Mở Nhóm tin
          </a>
          <button className="btn sm" onClick={() => setInfo(null)}>
            Đóng
          </button>
        </div>
      )}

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
                  {r.model && (
                    <span className="small muted">
                      {providerName(r.provider)} · {r.model}
                    </span>
                  )}
                </div>
                <ExtLink className="list-title" href={r.url}>
                  {r.title}
                </ExtLink>
                {r.status === "done" ? <div className="output">{r.output}</div> : <div className="err-text">{r.error}</div>}
              </div>
              <div className="result-actions">
                {r.article_id != null && (
                  <button
                    className="btn sm green"
                    disabled={!!running}
                    title={`Chạy “${runSkillName}” cho tin này`}
                    aria-label={`Chạy kỹ năng ${runSkillName} cho tin: ${r.title}`}
                    onClick={() => runAi([r.article_id!])}
                  >
                    {busyArticles.has(r.article_id) ? "Đang chạy…" : "✨ Chạy AI"}
                  </button>
                )}
                <button
                  className={`btn icon${r.is_read ? " on" : ""}`}
                  aria-label={r.is_read ? "Đánh dấu chưa đọc" : "Đánh dấu đã đọc"}
                  title={r.is_read ? "Đánh dấu chưa đọc" : "Đánh dấu đã đọc"}
                  onClick={() => toggleRead(r)}
                >
                  <IconCheck />
                </button>
                <ExtLink hideIfManual className="btn icon" href={r.url} aria-label="Mở bài gốc" title="Mở bài gốc">
                  <IconExternal />
                </ExtLink>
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
  const [order, setOrder] = useState<Skill[]>(skills);
  const [dragId, setDragId] = useState<string | null>(null);
  useEffect(() => setOrder(skills), [skills]);

  async function applyOrder(next: Skill[]) {
    const prev = order;
    setOrder(next);
    try {
      await reorderSkills(next.map((s) => s.id));
      reload();
    } catch (e) {
      setOrder(prev);
      setError((e as Error).message);
    }
  }

  function move(index: number, delta: number) {
    const to = index + delta;
    if (to < 0 || to >= order.length) return;
    const next = [...order];
    const [item] = next.splice(index, 1);
    next.splice(to, 0, item);
    applyOrder(next);
  }

  function dropOn(targetId: string) {
    if (!dragId || dragId === targetId) return;
    const next = order.filter((s) => s.id !== dragId);
    const at = next.findIndex((s) => s.id === targetId);
    const from = order.findIndex((s) => s.id === dragId);
    const to = order.findIndex((s) => s.id === targetId);
    next.splice(from < to ? at + 1 : at, 0, order[from]);
    setDragId(null);
    applyOrder(next);
  }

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
        sort: Math.max(0, ...skills.map((x) => x.sort)) + 1,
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
          Mỗi kỹ năng là một cách AI giúp bạn đọc tin. Kéo thả hoặc bấm ↑ ↓ để đổi thứ tự; kỹ năng đầu tiên được chọn sẵn khi chạy.
        </p>
        <button className="btn primary" onClick={() => open(null)}>
          + Tạo kỹ năng mới
        </button>
      </div>
      {editing === "new" && form}
      <section className="cards" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))" }}>
        {order.map((s, i) =>
          editing === s.id ? (
            <div key={s.id} style={{ gridColumn: "1 / -1" }}>
              {form}
            </div>
          ) : (
            <article
              key={s.id}
              className={`card skill${dragId === s.id ? " dragging" : ""}`}
              draggable
              onDragStart={(e) => {
                setDragId(s.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragEnd={() => setDragId(null)}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
              }}
              onDrop={(e) => {
                e.preventDefault();
                dropOn(s.id);
              }}
            >
              <div className="row" style={{ gap: 10, flexWrap: "nowrap" }}>
                <span className="skill-num" aria-hidden="true">{i + 1}</span>
                <h3 className="card-title" style={{ flex: 1 }}>{s.name}</h3>
                <span className="grip" aria-hidden="true" title="Kéo để đổi thứ tự">⋮⋮</span>
              </div>
              <p className="output" style={{ margin: 0, color: "var(--text-2)", fontSize: 13 }}>
                {s.instructions}
              </p>
              <div className="card-foot">
                <button className="btn icon" aria-label={`Đưa “${s.name}” lên trên`} title="Lên trên" disabled={i === 0} onClick={() => move(i, -1)}>
                  ↑
                </button>
                <button className="btn icon" aria-label={`Đưa “${s.name}” xuống dưới`} title="Xuống dưới" disabled={i === order.length - 1} onClick={() => move(i, 1)}>
                  ↓
                </button>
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
function KeyTab({ settings, keys, shared, reload }: { settings: AiSettings | null; keys: AiKey[]; shared: SharedAi | null; reload: () => void }) {
  const [usage, setUsage] = useState<MonthUsage | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    aiMonthUsage().then(setUsage).catch(() => {});
  }, []);

  return (
    <div className="two-col">
      <div style={{ display: "flex", flexDirection: "column", gap: 16, flex: "999 1 560px", minWidth: 0 }}>
        {shared?.enabled && !shared.is_owner && !keys.some((k) => k.provider === shared.provider) && (
          <div className="notice info">
            Bạn đang dùng <b>key {providerName(shared.provider)} chung</b> của nhóm (quản trị viên cài)
            {shared.monthly_runs != null && <>, tối đa {shared.monthly_runs} lần chạy mỗi tháng</>}. Muốn dùng hãng khác hoặc không bị giới hạn, hãy tự cài key riêng bên dưới.
          </div>
        )}
        {settings && <ModelPicker settings={settings} keys={keys} shared={shared} reload={reload} onMsg={setMsg} />}
        {settings && <LocalModelPicker settings={settings} reload={reload} onMsg={setMsg} />}
        {msg && <div className={`notice ${msg.kind}`} role="status">{msg.text}</div>}

        <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <h2>API key của tôi</h2>
          <p className="muted" style={{ margin: 0 }}>
            Cài key cho hãng nào thì dùng được hãng đó. Tiền tính vào tài khoản của bạn ở từng hãng.
          </p>
          {PROVIDERS.map((p) => (
            <KeyRow key={p.id} provider={p} saved={keys.find((k) => k.provider === p.id) ?? null} reload={reload} />
          ))}
          <div className="notice ok small">
            🔒 Key được mã hóa và cất trên máy chủ. Sau khi lưu, không ai xem lại được toàn bộ key, kể cả quản trị viên. Chỉ hiện 4 ký tự cuối.
          </div>
        </section>

        {settings && <UsagePanel settings={settings} usage={usage} reload={reload} onMsg={setMsg} />}
      </div>

      <aside className="panel" style={{ flex: "1 1 300px", minWidth: 0, display: "flex", flexDirection: "column", gap: 12, alignSelf: "flex-start" }}>
        <h2>Lấy API key ở đâu?</h2>
        {PROVIDERS.map((p) => (
          <div key={p.id} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <a href={p.keyUrl} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 600 }}>
              {p.name} ↗
            </a>
            <span className="small muted" style={{ lineHeight: 1.5 }}>{p.steps}</span>
          </div>
        ))}
        <div className="small muted" style={{ borderTop: "1px solid #26262b", paddingTop: 12 }}>
          Không cài key vẫn quét, đếm và đọc tin được. Chỉ các kỹ năng AI bị khóa.
        </div>
      </aside>
    </div>
  );
}

function KeyRow({ provider, saved, reload }: { provider: (typeof PROVIDERS)[number]; saved: AiKey | null; reload: () => void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const r = await aiKey.save(provider.id, key.trim());
      setKey("");
      setMsg({ kind: "ok", text: `Key hợp lệ, đã lưu. Có ${r.models.length} mô hình dùng được.` });
      reload();
    } catch (err) {
      setMsg({ kind: "err", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirm(`Xóa API key ${provider.name}?`)) return;
    setBusy(true);
    try {
      await aiKey.remove(provider.id);
      setMsg(null);
      reload();
    } catch (err) {
      setMsg({ kind: "err", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="keyrow" onSubmit={save}>
      <div className="row between">
        <div>
          <b>{provider.name}</b> <span className="small muted">({provider.company})</span>
        </div>
        {saved ? <span className="tag green">● Đã kết nối · …{saved.key_last4}</span> : <span className="tag">Chưa cài</span>}
      </div>
      <div className="row">
        <input
          className="input"
          type="password"
          autoComplete="off"
          aria-label={`API key ${provider.name}`}
          placeholder={saved ? `Thay bằng key mới (${provider.keyHint})` : provider.keyHint}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          style={{ flex: "1 1 240px", fontFamily: "ui-monospace, monospace" }}
        />
        <button className="btn primary" disabled={busy || !key.trim()}>
          {busy ? "Đang kiểm tra…" : "Kiểm tra và lưu"}
        </button>
        {saved && (
          <button type="button" className="btn danger" onClick={remove} disabled={busy}>
            Xóa
          </button>
        )}
      </div>
      {msg && <div className={`notice ${msg.kind} small`}>{msg.text}</div>}
    </form>
  );
}

function formatPrice(m: ModelOption): string {
  if (!m.price) return "";
  const f = (n: number) => (n === 0 ? "0" : n < 0.01 ? n.toFixed(4) : n < 1 ? n.toFixed(2) : String(Math.round(n * 100) / 100));
  return m.price.input === 0 && m.price.output === 0 ? "miễn phí" : `${f(m.price.input)} / ${f(m.price.output)} USD mỗi 1 triệu token`;
}

function ModelPicker({
  settings,
  keys,
  shared,
  reload,
  onMsg,
}: {
  settings: AiSettings;
  keys: AiKey[];
  shared: SharedAi | null;
  reload: () => void;
  onMsg: (m: { kind: "ok" | "err"; text: string } | null) => void;
}) {
  const [provider, setProvider] = useState<Provider>(isLocalEngine(settings.provider) ? "google" : settings.provider);
  const [model, setModel] = useState(settings.model);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const sharedFor = (p: Provider) => !!shared?.enabled && shared.provider === p;
  const hasKey = keys.some((k) => k.provider === provider) || sharedFor(provider);

  useEffect(() => {
    setProvider(isLocalEngine(settings.provider) ? "google" : settings.provider);
    setModel(settings.model);
  }, [settings]);

  useEffect(() => {
    setModels([]);
    setError(null);
    if (!hasKey) return;
    setLoading(true);
    aiKey
      .models(provider)
      .then((ms) => setModels(ms.sort((a, b) => a.name.localeCompare(b.name))))
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [provider, hasKey]);

  const shown = models.filter((m) => !q || (m.name + " " + m.id).toLowerCase().includes(q.toLowerCase())).slice(0, 200);
  const changed = provider !== settings.provider || model !== settings.model;

  async function save() {
    if (!models.some((m) => m.id === model)) {
      onMsg({ kind: "err", text: "Hãy chọn một mô hình trong danh sách." });
      return;
    }
    try {
      await saveAiSettings({ ...settings, provider, model });
      onMsg({ kind: "ok", text: `Từ giờ kỹ năng chạy bằng ${providerName(provider)} · ${model}.` });
      reload();
    } catch (e) {
      onMsg({ kind: "err", text: (e as Error).message });
    }
  }

  return (
    <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 12, borderColor: "var(--blue-line)" }}>
      <div className="row between">
        <h2>Dùng để chạy kỹ năng</h2>
        <span className="small muted">
          Đang dùng: <b style={{ color: "var(--text)" }}>{providerName(settings.provider)} · {settings.model}</b>
        </span>
      </div>
      <div className="seg" role="group" aria-label="Hãng AI" style={{ alignSelf: "flex-start", flexWrap: "wrap" }}>
        {PROVIDERS.map((p) => (
          <button
            key={p.id}
            aria-pressed={provider === p.id}
            onClick={() => {
              setProvider(p.id);
              setModel(p.id === settings.provider ? settings.model : "");
              setQ("");
            }}
          >
            {p.name}
            {!keys.some((k) => k.provider === p.id) && (sharedFor(p.id) ? " (key chung)" : " (chưa có key)")}
          </button>
        ))}
      </div>

      {!hasKey ? (
        <div className="muted small">Cài API key {providerName(provider)} ở khung bên dưới để xem danh sách mô hình.</div>
      ) : loading ? (
        <div className="muted small">Đang tải danh sách mô hình…</div>
      ) : error ? (
        <div className="notice err small">{error}</div>
      ) : (
        <>
          {models.length > 12 && (
            <label className="search" style={{ flex: "0 0 auto" }}>
              <span className="sr-only">Tìm mô hình</span>
              <input placeholder={`Tìm trong ${models.length} mô hình…`} value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
          )}
          <div className="model-list" role="radiogroup" aria-label="Mô hình">
            {shown.map((m) => (
              <label key={m.id} className={`model${model === m.id ? " on" : ""}`}>
                <input type="radio" name="model" checked={model === m.id} onChange={() => setModel(m.id)} />
                <span>
                  <b>{m.name}</b>
                  <span className="small muted">{m.id}</span>
                  {m.price && <span className="small muted">{formatPrice(m)}</span>}
                </span>
              </label>
            ))}
            {shown.length === 0 && <div className="muted small">Không có mô hình nào khớp.</div>}
          </div>
          <div className="row">
            <button className="btn primary" disabled={!changed || !model} onClick={save}>
              Dùng mô hình này
            </button>
            {provider === "anthropic" && <span className="small muted">Claude Opus 5.5 cho chất lượng cao nhất; Haiku 5.5 rẻ hơn nhiều.</span>}
          </div>
        </>
      )}
    </section>
  );
}

function UsagePanel({
  settings,
  usage,
  reload,
  onMsg,
}: {
  settings: AiSettings;
  usage: MonthUsage | null;
  reload: () => void;
  onMsg: (m: { kind: "ok" | "err"; text: string } | null) => void;
}) {
  const [usd, setUsd] = useState(settings.monthly_limit_usd == null ? "" : String(settings.monthly_limit_usd));
  const [runs, setRuns] = useState(settings.monthly_limit_runs == null ? "" : String(settings.monthly_limit_runs));

  async function save(e: FormEvent) {
    e.preventDefault();
    const num = (t: string) => (t.trim() === "" ? null : Number(t.replace(",", ".")));
    const u = num(usd);
    const r = num(runs);
    if ((u !== null && (!Number.isFinite(u) || u < 0)) || (r !== null && (!Number.isInteger(r) || r < 0))) {
      onMsg({ kind: "err", text: "Giới hạn phải là số không âm (số lần chạy là số nguyên)." });
      return;
    }
    try {
      await saveAiSettings({ ...settings, monthly_limit_usd: u, monthly_limit_runs: r });
      onMsg({ kind: "ok", text: "Đã lưu giới hạn." });
      reload();
    } catch (err) {
      onMsg({ kind: "err", text: (err as Error).message });
    }
  }

  return (
    <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h2>Mức dùng tháng này</h2>
      <div className="minis">
        <div className="mini">
          <b>{usage ? formatNumber(usage.runs) : "…"}</b>
          <span>Lần chạy kỹ năng</span>
        </div>
        <div className="mini">
          <b>{usage ? `${Number(usage.cost_usd).toFixed(3)} USD` : "…"}</b>
          <span>Chi phí ước tính</span>
        </div>
        <div className="mini">
          <b>{usage ? formatNumber(Number(usage.tokens)) : "…"}</b>
          <span>Token đã dùng</span>
        </div>
      </div>
      {!!usage?.runs_without_cost && (
        <div className="small muted">
          {usage.runs_without_cost} lần chạy bằng Gemini/DeepSeek không ước tính được chi phí. Xem hóa đơn trên trang của hãng.
        </div>
      )}
      <form className="row" onSubmit={save}>
        <label className="row" style={{ gap: 8 }}>
          <span className="small">Tự dừng khi chạy quá</span>
          <input className="input" inputMode="numeric" value={runs} onChange={(e) => setRuns(e.target.value)} placeholder="không giới hạn" style={{ width: 130 }} />
          <span className="small">lần/tháng</span>
        </label>
        <label className="row" style={{ gap: 8 }}>
          <span className="small">hoặc chi phí ước tính vượt</span>
          <input className="input" inputMode="decimal" value={usd} onChange={(e) => setUsd(e.target.value)} placeholder="không giới hạn" style={{ width: 130 }} />
          <span className="small">USD</span>
        </label>
        <button className="btn sm">Lưu</button>
      </form>
    </section>
  );
}
