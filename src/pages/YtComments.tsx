import { useEffect, useMemo, useState } from "react";
import {
  channelComments,
  deleteYoutubeKey,
  listSavedChannels,
  listSources,
  saveChannel,
  setYoutubeKey,
  youtubeKeyLast4,
  type SavedChannel,
  type Source,
  type YtComment,
  type YtCommentsResult,
} from "../lib/api";
import { formatTime } from "../lib/format";
import { IconSearch } from "../components/Icons";
import { saveToDrive } from "../lib/gdrive";

const PREFS_KEY = "tkc.ytcomments";
const HOURS = [
  [6, "6 giờ"],
  [12, "12 giờ"],
  [24, "24 giờ"],
  [48, "2 ngày"],
  [72, "3 ngày"],
  [168, "7 ngày"],
] as const;

type View = "author" | "list";
type Field = "author" | "author_url" | "text" | "comment_url" | "video" | "time" | "likes";

const FIELDS: [Field, string][] = [
  ["author", "Tên người viết"],
  ["author_url", "Link kênh người viết"],
  ["text", "Nội dung bình luận"],
  ["comment_url", "Link bình luận"],
  ["video", "Tên video"],
  ["time", "Thời gian"],
  ["likes", "Lượt thích"],
];
const DEFAULT_FIELDS: Field[] = ["author", "text", "comment_url"];
const FIELDS_KEY = "tkc.ytcomments.fields";
type Sort = "length" | "time" | "likes";

interface Prefs {
  channel: string;
  hours: number;
  maxVideos: number;
  /** channel = quét toàn kênh (mọi video); videos = chỉ N video mới nhất */
  mode: "channel" | "videos";
}

function loadPrefs(): Prefs {
  try {
    return { channel: "", hours: 24, maxVideos: 20, mode: "channel", ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") };
  } catch {
    return { channel: "", hours: 24, maxVideos: 20, mode: "channel" };
  }
}

function savePrefs(p: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* không lưu được thì thôi */
  }
}

const videoUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;
const commentUrl = (c: YtComment) => `${videoUrl(c.video_id)}&lc=${encodeURIComponent(c.id)}`;

function fieldValue(c: YtComment, f: Field): string {
  switch (f) {
    case "author":
      return c.author;
    case "author_url":
      return c.author_url ?? "";
    case "text":
      return c.text;
    case "comment_url":
      return commentUrl(c);
    case "video":
      return c.video_title;
    case "time":
      return formatTime(c.published_at);
    case "likes":
      return String(c.likes);
  }
}

const LINE_LABEL: Partial<Record<Field, string>> = {
  author_url: "Link kênh",
  comment_url: "Link bình luận",
  video: "Video",
  time: "Thời gian",
  likes: "Lượt thích",
};

/** Ghép các mục đã tick theo thứ tự cố định. Chỉ một mục thì để nguyên giá trị, không kèm nhãn. */
function formatComment(c: YtComment, fields: Field[]): string {
  const chosen = FIELDS.map(([f]) => f).filter((f) => fields.includes(f));
  if (chosen.length === 1) return fieldValue(c, chosen[0]);
  return chosen
    .map((f) => {
      const v = fieldValue(c, f);
      return LINE_LABEL[f] ? `${LINE_LABEL[f]}: ${v || "(không có)"}` : v;
    })
    .join("\n");
}

function csvCell(v: string | number | boolean) {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function download(name: string, text: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

interface AuthorGroup {
  author: string;
  author_url: string | null;
  comments: YtComment[];
  chars: number;
  likes: number;
}

export default function YtComments() {
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [keyLast4, setKeyLast4] = useState<string | null | undefined>(undefined);
  const [keyInput, setKeyInput] = useState("");
  const [editingKey, setEditingKey] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [ytSources, setYtSources] = useState<Source[]>([]);
  const [saved, setSaved] = useState<SavedChannel[]>([]);
  const [minLen, setMinLen] = useState(0);
  const [hideReplies, setHideReplies] = useState(false);
  const [hideOwner, setHideOwner] = useState(true);
  const [videoFilter, setVideoFilter] = useState("");
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveLink, setDriveLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<YtCommentsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>("author");
  const [sort, setSort] = useState<Sort>("length");
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [fields, setFields] = useState<Field[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(FIELDS_KEY) ?? "null");
      return Array.isArray(v) && v.length ? v : DEFAULT_FIELDS;
    } catch {
      return DEFAULT_FIELDS;
    }
  });
  const presetHours = HOURS.some(([h]) => h === prefs.hours);
  const [customHours, setCustomHours] = useState(!presetHours);
  const [flash, setFlash] = useState<string | null>(null);

  useEffect(() => {
    youtubeKeyLast4().then(setKeyLast4).catch(() => setKeyLast4(null));
    listSources()
      .then((s) => setYtSources(s.filter((x) => /youtube\.com|youtu\.be/i.test(x.url))))
      .catch(() => {});
    listSavedChannels().then(setSaved).catch(() => {});
  }, []);

  /** Tên kênh trong danh sách đã lưu hoặc Kênh nguồn → link kênh. */
  const channelUrl = (v: string) => saved.find((c) => c.name === v)?.url ?? ytSources.find((s) => s.name === v)?.url ?? v;
  const isSaved = (v: string) => saved.some((c) => c.name === v || c.url === v.trim());

  async function saveCurrentChannel() {
    const v = prefs.channel.trim();
    if (!v) return;
    try {
      const url = channelUrl(v);
      const name = result && (url === v || ytSources.some((s) => s.name === v)) ? result.channel.title : v;
      await saveChannel(name, url, 1);
      setSaved(await listSavedChannels());
      update({ channel: name });
      setFlash("Đã lưu kênh ✓ (dùng chung với mục Lời thoại)");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function update(p: Partial<Prefs>) {
    const n = { ...prefs, ...p };
    setPrefs(n);
    savePrefs(n);
  }

  async function saveKey() {
    setKeyBusy(true);
    setError(null);
    try {
      const r = await setYoutubeKey(keyInput.trim());
      setKeyLast4(r.last4);
      setKeyInput("");
      setEditingKey(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setKeyBusy(false);
    }
  }

  async function removeKey() {
    if (!confirm("Xóa API key YouTube?")) return;
    try {
      await deleteYoutubeKey();
      setKeyLast4(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function fetchComments() {
    const ch = prefs.channel.trim();
    if (!ch) return;
    setBusy(true);
    setError(null);
    try {
      // Chọn kênh từ danh sách đã lưu / Kênh nguồn thì dùng link của kênh đó.
      setResult(await channelComments(channelUrl(ch), prefs.hours, prefs.maxVideos, prefs.mode));
      setPicked(new Set());
      setVideoFilter("");
      setDriveLink(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const filtered = useMemo(() => {
    if (!result) return [];
    const q = query.trim().toLowerCase();
    return result.comments.filter(
      (c) =>
        (!q || c.text.toLowerCase().includes(q) || c.author.toLowerCase().includes(q)) &&
        c.text.length >= minLen &&
        (!hideReplies || !c.is_reply) &&
        (!hideOwner || !c.author_channel_id || c.author_channel_id !== result.channel.id) &&
        (!videoFilter || c.video_id === videoFilter),
    );
  }, [result, query, minLen, hideReplies, hideOwner, videoFilter]);

  const videoOptions = useMemo(() => {
    if (!result) return [];
    const m = new Map<string, { title: string; n: number }>();
    for (const c of result.comments) {
      const v = m.get(c.video_id) ?? { title: c.video_title, n: 0 };
      v.n++;
      m.set(c.video_id, v);
    }
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n);
  }, [result]);
  const ownerCount = result ? result.comments.filter((c) => c.author_channel_id === result.channel.id).length : 0;

  const sortComments = useMemo(
    () => (list: YtComment[]) =>
      [...list].sort((a, b) =>
        sort === "length" ? b.text.length - a.text.length : sort === "likes" ? b.likes - a.likes : b.published_at.localeCompare(a.published_at),
      ),
    [sort],
  );

  const groups = useMemo(() => {
    const m = new Map<string, AuthorGroup>();
    for (const c of filtered) {
      const k = c.author_url ?? c.author;
      const g = m.get(k) ?? { author: c.author, author_url: c.author_url, comments: [], chars: 0, likes: 0 };
      g.comments.push(c);
      g.chars += c.text.length;
      g.likes += c.likes;
      m.set(k, g);
    }
    const list = [...m.values()].map((g) => ({ ...g, comments: sortComments(g.comments) }));
    return list.sort((a, b) =>
      sort === "length"
        ? b.chars - a.chars
        : sort === "likes"
          ? b.likes - a.likes
          : b.comments[0].published_at.localeCompare(a.comments[0].published_at),
    );
  }, [filtered, sort, sortComments]);

  const flat = useMemo(() => sortComments(filtered), [filtered, sortComments]);

  function asText(): string {
    if (view === "author") {
      return groups
        .map((g) => [`${g.author} (${g.comments.length} bình luận)`, ...g.comments.map((c) => `- ${c.text.replace(/\s*\n\s*/g, " ")}`)].join("\n"))
        .join("\n\n");
    }
    return flat.map((c) => `${c.author}: ${c.text.replace(/\s*\n\s*/g, " ")}`).join("\n\n");
  }

  async function copyAll() {
    await navigator.clipboard?.writeText(asText());
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  function toggleField(f: Field) {
    const n = fields.includes(f) ? fields.filter((x) => x !== f) : [...fields, f];
    setFields(n);
    try {
      localStorage.setItem(FIELDS_KEY, JSON.stringify(n));
    } catch {
      /* bỏ qua */
    }
  }

  function showFlash(text: string) {
    setFlash(text);
    setTimeout(() => setFlash((x) => (x === text ? null : x)), 1800);
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      showFlash(label);
    } catch {
      setError("Trình duyệt không cho sao chép. Thử bấm lại, hoặc dùng “Tải file CSV”.");
    }
  }

  const pickedList = flat.filter((c) => picked.has(c.id));
  const allVisiblePicked = flat.length > 0 && flat.every((c) => picked.has(c.id));

  function togglePick(ids: string[], on?: boolean) {
    setPicked((p) => {
      const n = new Set(p);
      const turnOn = on ?? !ids.every((id) => n.has(id));
      for (const id of ids) {
        if (turnOn) n.add(id);
        else n.delete(id);
      }
      return n;
    });
  }

  function copySelected() {
    const sep = fields.length > 1 ? "\n\n" : "\n";
    copyText(pickedList.map((c) => formatComment(c, fields)).join(sep), `Đã sao chép ${pickedList.length} bình luận ✓`);
  }

  function buildCsv(onlyPicked: boolean): string {
    let head: string[];
    let rows: (string | number)[][];
    if (onlyPicked) {
      // Phần đã chọn: chỉ các cột đã tick.
      const chosen = FIELDS.filter(([f]) => fields.includes(f));
      head = chosen.map(([, label]) => label);
      rows = pickedList.map((c) => chosen.map(([f]) => fieldValue(c, f)));
    } else {
      head = ["Người viết", "Link kênh người viết", "Bình luận", "Số ký tự", "Lượt thích", "Thời gian", "Là trả lời", "Video", "Link bình luận"];
      rows = flat.map((c) => [c.author, c.author_url ?? "", c.text, c.text.length, c.likes, c.published_at, c.is_reply ? "có" : "", c.video_title, commentUrl(c)]);
    }
    return [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
  }

  const fileBase = () =>
    `Bình luận ${(result?.channel.title ?? "kênh").replace(/[\\/:*?"<>|]+/g, " ").trim()} ${new Date().toLocaleString("sv-SE").slice(0, 16).replace("T", " ")}`;

  function downloadCsv(onlyPicked = false) {
    download(`${fileBase()}.csv`, "﻿" + buildCsv(onlyPicked), "text/csv;charset=utf-8");
  }

  async function toDrive(onlyPicked: boolean) {
    setDriveBusy(true);
    setError(null);
    try {
      const link = await saveToDrive({
        folder: "Bình luận YouTube",
        name: `${fileBase()}${onlyPicked ? " (đã chọn)" : ""}`,
        content: buildCsv(onlyPicked),
        as: "sheet",
      });
      setDriveLink(link);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDriveBusy(false);
    }
  }

  const commentBlock = (c: YtComment, showAuthor: boolean) => (
    <div key={c.id} className={`yt-comment${picked.has(c.id) ? " picked" : ""}`}>
      <div className="row small" style={{ gap: 8 }}>
        <input type="checkbox" checked={picked.has(c.id)} onChange={() => togglePick([c.id])} aria-label={`Chọn bình luận của ${c.author}`} />
        {showAuthor &&
          (c.author_url ? (
            <a href={c.author_url} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 600 }}>
              {c.author}
            </a>
          ) : (
            <b>{c.author}</b>
          ))}
        {c.is_reply && <span className="tag">Trả lời</span>}
        <span className="muted">{formatTime(c.published_at)}</span>
        {c.likes > 0 && <span className="muted">♥ {c.likes}</span>}
        <span className="muted">{c.text.length} ký tự</span>
        <a className="muted yt-video" href={commentUrl(c)} target="_blank" rel="noopener noreferrer" title="Mở bình luận trên YouTube">
          ▶ {c.video_title}
        </a>
      </div>
      <div className="yt-text">{c.text}</div>
      <div className="row" style={{ gap: 6 }}>
        <button className="btn sm" disabled={!fields.length} onClick={() => copyText(formatComment(c, fields), "Đã sao chép ✓")} title="Sao chép các mục đã tick ở thanh phía trên">
          ⧉ Sao chép
        </button>
        <button className="btn sm" onClick={() => copyText(commentUrl(c), "Đã sao chép link ✓")}>
          🔗 Link bình luận
        </button>
        {c.author_url && (
          <button className="btn sm" onClick={() => copyText(`${c.author} — ${c.author_url}`, "Đã sao chép tên + link kênh ✓")}>
            👤 Tên + link kênh
          </button>
        )}
      </div>
    </div>
  );

  const needKey = keyLast4 === null || editingKey;

  return (
    <>
      <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {keyLast4 === undefined ? (
          <span className="muted small">Đang tải…</span>
        ) : needKey ? (
          <>
            <h2>API key YouTube</h2>
            <p className="muted small" style={{ margin: 0, lineHeight: 1.6 }}>
              Lấy bình luận cần một API key YouTube Data API v3 (miễn phí, 10.000 đơn vị mỗi ngày, mỗi lần lấy thường tốn khoảng 30–100 đơn vị). Cách lấy:
              <br />
              1. Vào <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener noreferrer">Google Cloud Console → YouTube Data API v3</a>, chọn hoặc tạo một project, bấm <b>Enable</b>.
              <br />
              2. Vào <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer">Credentials</a> → <b>Create credentials → API key</b>, sao chép key (bắt đầu bằng “AIza…”).
              <br />
              3. Dán vào ô dưới. Key được cất kín trên máy chủ, chỉ hiện 4 ký tự cuối.
            </p>
            <div className="row">
              <input
                className="input"
                style={{ flex: "1 1 280px" }}
                type="password"
                autoComplete="off"
                placeholder="AIza…"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
              />
              <button className="btn primary" disabled={keyBusy || !keyInput.trim()} onClick={saveKey}>
                {keyBusy ? "Đang kiểm tra…" : "Lưu key"}
              </button>
              {editingKey && (
                <button className="btn" onClick={() => setEditingKey(false)}>
                  Hủy
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="row between">
            <span className="small">
              API key YouTube: <span className="code">••••{keyLast4}</span>
            </span>
            <div className="row" style={{ gap: 6 }}>
              <button className="btn sm" onClick={() => setEditingKey(true)}>
                Đổi key
              </button>
              <button className="btn sm danger" onClick={removeKey}>
                Xóa key
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="row" style={{ alignItems: "flex-end" }}>
          <label className="field" style={{ flex: "1 1 320px" }}>
            Kênh YouTube
            <input
              className="input"
              list="yt-channels"
              placeholder="Link kênh (youtube.com/@tenkenh), @tenkenh, hoặc link một video của kênh"
              value={prefs.channel}
              onChange={(e) => update({ channel: e.target.value })}
              onKeyDown={(e) => e.key === "Enter" && !busy && keyLast4 && fetchComments()}
            />
            <datalist id="yt-channels">
              {saved.map((c) => (
                <option key={c.id} value={c.name}>
                  Kênh đã lưu
                </option>
              ))}
              {ytSources
                .filter((s) => !saved.some((c) => c.name === s.name))
                .map((s) => (
                  <option key={s.id} value={s.name}>
                    Kênh nguồn
                  </option>
                ))}
            </datalist>
          </label>
          {prefs.channel.trim() && !isSaved(prefs.channel) && (
            <button className="btn" onClick={saveCurrentChannel} title="Lưu kênh để lần sau chọn nhanh (dùng chung với mục Lời thoại)">
              ☆ Lưu kênh
            </button>
          )}
          <label className="field">
            Bình luận trong
            <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
              <select
                className="select"
                value={customHours ? "custom" : prefs.hours}
                onChange={(e) => {
                  if (e.target.value === "custom") setCustomHours(true);
                  else {
                    setCustomHours(false);
                    update({ hours: Number(e.target.value) });
                  }
                }}
              >
                {HOURS.map(([h, l]) => (
                  <option key={h} value={h}>
                    {l} gần nhất
                  </option>
                ))}
                <option value="custom">Tự nhập số giờ…</option>
              </select>
              {customHours && (
                <>
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={720}
                    step={1}
                    style={{ width: 90 }}
                    aria-label="Số giờ gần nhất"
                    value={prefs.hours}
                    onChange={(e) => update({ hours: Math.max(1, Math.min(720, Math.round(Number(e.target.value) || 1))) })}
                  />
                  <span className="small">giờ</span>
                </>
              )}
            </div>
          </label>
          <label className="field">
            Quét ở
            <select
              className="select"
              value={prefs.mode === "channel" ? "channel" : prefs.maxVideos}
              onChange={(e) => (e.target.value === "channel" ? update({ mode: "channel" }) : update({ mode: "videos", maxVideos: Number(e.target.value) }))}
            >
              <option value="channel">Toàn kênh (mọi video)</option>
              {[10, 20, 50].map((n) => (
                <option key={n} value={n}>
                  Chỉ {n} video mới nhất
                </option>
              ))}
            </select>
          </label>
          <button className="btn primary" disabled={busy || !keyLast4 || !prefs.channel.trim()} onClick={fetchComments}>
            {busy ? "Đang lấy…" : "Lấy bình luận"}
          </button>
        </div>
        <span className="muted small">
          Gõ hoặc chọn kênh đã lưu (dùng chung với mục Lời thoại) hoặc kênh YouTube trong Kênh nguồn. “Toàn kênh” lấy mọi bình luận mới trong khoảng thời gian đã chọn, kể cả bình luận ở video cũ.
        </span>
      </section>

      {error && <div className="notice err">{error}</div>}

      {result && (
        <>
          <section className="panel row between" style={{ padding: 14 }}>
            <div>
              <b>{result.channel.title}</b>
              <span className="muted">
                {" "}
                · {result.comments.length.toLocaleString("vi-VN")} bình luận · {new Set(result.comments.map((c) => c.author_url ?? c.author)).size.toLocaleString("vi-VN")} người viết · xem {result.videos_checked} video
                {result.mode === "channel" ? " có bình luận mới" : result.videos_no_comments ? ` (${result.videos_no_comments} video tắt bình luận)` : ""} · tốn {result.units_used} đơn vị
              </span>
              {result.truncated && <div className="small" style={{ color: "var(--orange)" }}>Quá nhiều bình luận, chỉ lấy 5.000 bình luận mới nhất. Thử rút ngắn thời gian.</div>}
              {result.note && <div className="small" style={{ color: "var(--orange)" }}>{result.note}</div>}
            </div>
            <div className="row" style={{ gap: 6 }}>
              <button className="btn sm green" disabled={!filtered.length || driveBusy} onClick={() => toDrive(false)} title="Lưu các bình luận đang hiện thành một file Google Sheets trong thư mục TKC News / Bình luận YouTube">
                {driveBusy ? "Đang lưu…" : "Lưu lên Google Drive"}
              </button>
              <button className="btn sm" disabled={!filtered.length} onClick={copyAll}>
                {copied ? "Đã sao chép ✓" : "⧉ Sao chép tất cả"}
              </button>
              <button className="btn sm" disabled={!filtered.length} onClick={() => downloadCsv()}>
                Tải file CSV (mở bằng Excel / Google Sheets)
              </button>
            </div>
          </section>

          <section className="panel row" style={{ padding: 14 }}>
            <div className="seg" role="group" aria-label="Cách xem">
              <button aria-pressed={view === "author"} onClick={() => setView("author")}>
                Gộp theo người viết
              </button>
              <button aria-pressed={view === "list"} onClick={() => setView("list")}>
                Từng bình luận
              </button>
            </div>
            <select className="select" aria-label="Sắp xếp" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="length">Dài nhất trước</option>
              <option value="time">Mới nhất trước</option>
              <option value="likes">Nhiều lượt thích nhất</option>
            </select>
            <label className="search">
              <IconSearch style={{ color: "var(--muted)" }} />
              <span className="sr-only">Tìm trong bình luận</span>
              <input placeholder="Tìm trong bình luận hoặc tên người viết…" value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <div className="yt-fields">
              <label className="row small" style={{ gap: 6 }}>
                Dài tối thiểu
                <input
                  className="input"
                  type="number"
                  min={0}
                  step={10}
                  style={{ width: 80, minHeight: 34 }}
                  value={minLen}
                  onChange={(e) => e.target.value !== "" && setMinLen(Math.max(0, Math.round(Number(e.target.value)) || 0))}
                />
                ký tự
              </label>
              <label className="check small">
                <input type="checkbox" checked={hideReplies} onChange={(e) => setHideReplies(e.target.checked)} />
                Ẩn câu trả lời
              </label>
              <label className="check small">
                <input type="checkbox" checked={hideOwner} onChange={(e) => setHideOwner(e.target.checked)} />
                Ẩn bình luận của chủ kênh{ownerCount ? ` (${ownerCount})` : ""}
              </label>
              {videoOptions.length > 1 && (
                <select className="select" style={{ minHeight: 34, maxWidth: 360 }} aria-label="Lọc theo video" value={videoFilter} onChange={(e) => setVideoFilter(e.target.value)}>
                  <option value="">Mọi video ({videoOptions.length})</option>
                  {videoOptions.map(([id, v]) => (
                    <option key={id} value={id}>
                      {v.title.length > 70 ? v.title.slice(0, 67) + "…" : v.title} ({v.n})
                    </option>
                  ))}
                </select>
              )}
              {filtered.length !== result.comments.length && (
                <span className="muted small">
                  Đang hiện {filtered.length.toLocaleString("vi-VN")}/{result.comments.length.toLocaleString("vi-VN")} bình luận
                </span>
              )}
            </div>
          </section>

          {driveLink && (
            <div className="notice ok" role="status">
              <span style={{ flex: 1 }}>Đã lưu lên Google Drive (thư mục TKC News / Bình luận YouTube).</span>
              <a className="btn sm" href={driveLink} target="_blank" rel="noopener noreferrer">
                Mở file
              </a>
              <button className="btn sm" onClick={() => setDriveLink(null)}>
                Đóng
              </button>
            </div>
          )}

          <section className="panel row yt-pickbar" style={{ padding: 12 }}>
            <label className="check">
              <input type="checkbox" checked={allVisiblePicked} onChange={() => togglePick(flat.map((c) => c.id), !allVisiblePicked)} />
              Chọn tất cả{query ? " (đang lọc)" : ""}
            </label>
            <span className="muted">· đã chọn {pickedList.length}</span>
            <div className="yt-fields" role="group" aria-label="Mục cần sao chép">
              <span className="small">Sao chép gồm:</span>
              {FIELDS.map(([f, label]) => (
                <label key={f} className="check small">
                  <input type="checkbox" checked={fields.includes(f)} onChange={() => toggleField(f)} />
                  {label}
                </label>
              ))}
            </div>
            <button className="btn sm primary" disabled={!pickedList.length || !fields.length} onClick={copySelected}>
              ⧉ Sao chép {pickedList.length || ""} bình luận đã chọn
            </button>
            <button className="btn sm" disabled={!pickedList.length || !fields.length} onClick={() => downloadCsv(true)}>
              Tải CSV đã chọn
            </button>
            <button className="btn sm" disabled={!pickedList.length || !fields.length || driveBusy} onClick={() => toDrive(true)}>
              Lưu phần đã chọn lên Drive
            </button>
            {pickedList.length > 0 && (
              <button className="btn sm" onClick={() => setPicked(new Set())}>
                Bỏ chọn
              </button>
            )}
            {flash && <span className="small" style={{ color: "#6ee7a8" }}>{flash}</span>}
          </section>

          {filtered.length === 0 && (
            <div className="empty">
              <b>Không có bình luận nào</b>
              {query ? "Thử từ khóa khác." : "Kênh không có bình luận mới trong khoảng thời gian này. Thử chọn thời gian dài hơn."}
            </div>
          )}

          <section className="list" aria-label="Bình luận">
            {view === "author"
              ? groups.map((g) => (
                  <article key={g.author_url ?? g.author} className="panel yt-group">
                    <div className="row small" style={{ gap: 8 }}>
                      <input
                        type="checkbox"
                        checked={g.comments.every((c) => picked.has(c.id))}
                        onChange={() => togglePick(g.comments.map((c) => c.id))}
                        aria-label={`Chọn mọi bình luận của ${g.author}`}
                        title="Chọn mọi bình luận của người này"
                      />
                      {g.author_url ? (
                        <a href={g.author_url} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 700, fontSize: 15 }}>
                          {g.author}
                        </a>
                      ) : (
                        <b style={{ fontSize: 15 }}>{g.author}</b>
                      )}
                      <span className="tag">{g.comments.length} bình luận</span>
                      <span className="muted">{g.chars.toLocaleString("vi-VN")} ký tự</span>
                      {g.likes > 0 && <span className="muted">♥ {g.likes}</span>}
                    </div>
                    {g.comments.map((c) => commentBlock(c, false))}
                  </article>
                ))
              : flat.map((c) => (
                  <article key={c.id} className="panel yt-group">
                    {commentBlock(c, true)}
                  </article>
                ))}
          </section>
        </>
      )}
    </>
  );
}
