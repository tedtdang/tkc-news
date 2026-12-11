import { useCallback, useEffect, useMemo, useState } from "react";
import {
  addVideo,
  fetchTranscript,
  getAiSettings,
  listSkills,
  listVideos,
  markVideoOnDrive,
  removeVideo,
  resultsForArticles,
  setOwnTranscript,
  type AiResult,
  type AiSettings,
  type Skill,
  type LatestVideos,
  type VideoItem,
} from "../lib/api";
import SavedChannels from "../components/SavedChannels";
import { formatTime } from "../lib/format";
import { localNotReady, notifyResultsChanged, runAny } from "./Ai";
import ExtLink from "../components/ExtLink";
import { saveToDrive } from "../lib/gdrive";

const LESSONS_SKILL = "Bài học cuộc sống";
/** AI trong trình duyệt chỉ đọc được chừng này ký tự lời thoại. */
const WEBLLM_CHARS = 6000;

const SOURCE_LABEL: Record<string, string> = {
  captions: "phụ đề YouTube",
  gemini: "AI nghe video",
  manual: "tự dán",
};

function download(name: string, text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

function channelOf(v: VideoItem) {
  return v.channel_name ?? (v.summary?.startsWith("Kênh: ") ? v.summary.slice(6) : null);
}

/** Lời thoại thành trang HTML để Google tự chuyển sang Google Docs. */
function transcriptHtml(v: VideoItem) {
  const meta = [
    channelOf(v) ? `Kênh: ${channelOf(v)}` : "",
    v.published_at ? `Đăng: ${formatTime(v.published_at)}` : "",
    `Lưu lúc: ${formatTime(new Date().toISOString())}`,
  ].filter(Boolean);
  const paras = (v.transcript ?? "")
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(v.title)}</title></head><body><h1>${escapeHtml(v.title)}</h1><p><a href="${escapeHtml(v.url)}">${escapeHtml(v.url)}</a></p><p>${meta.map(escapeHtml).join("<br>")}</p><hr>${paras}</body></html>`;
}

function safeName(s: string) {
  return s.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "video";
}

export default function Videos() {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [results, setResults] = useState<AiResult[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [skillId, setSkillId] = useState("");
  const [links, setLinks] = useState("");
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<Map<number, string>>(new Map());
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [pasting, setPasting] = useState<{ id: number; text: string } | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err" | "info"; text: string } | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [batch, setBatch] = useState<string | null>(null);
  const [driveBusy, setDriveBusy] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const v = await listVideos();
      setVideos(v);
      setResults(await resultsForArticles(v.map((x) => x.article_id)));
    } catch (e) {
      setNotice({ kind: "err", text: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
    getAiSettings().then(setSettings).catch(() => {});
    listSkills()
      .then((s) => {
        setSkills(s);
        setSkillId((cur) => cur || (s.find((x) => x.name === LESSONS_SKILL) ?? s[0])?.id || "");
      })
      .catch(() => {});
  }, [reload]);

  const byArticle = useMemo(() => {
    const m = new Map<number, AiResult[]>();
    for (const r of results) if (r.article_id != null) m.set(r.article_id, [...(m.get(r.article_id) ?? []), r]);
    return m;
  }, [results]);

  const skill = skills.find((s) => s.id === skillId);
  const isWebLLM = settings?.provider === "webllm";

  function setBusyFor(id: number, label: string | null) {
    setBusy((b) => {
      const n = new Map(b);
      if (label) n.set(id, label);
      else n.delete(id);
      return n;
    });
  }

  async function getTranscript(id: number, quiet = false): Promise<boolean> {
    setBusyFor(id, "Đang lấy lời thoại…");
    try {
      const r = await fetchTranscript(id);
      if (r.error) {
        if (!quiet) setNotice({ kind: "err", text: r.error });
        return false;
      }
      setOpen((o) => new Set(o).add(id));
      return true;
    } catch (e) {
      if (!quiet) setNotice({ kind: "err", text: (e as Error).message });
      return false;
    } finally {
      setBusyFor(id, null);
      await reload();
    }
  }

  async function add() {
    const urls = [...new Set(links.split(/\s+/).map((s) => s.trim()).filter(Boolean))];
    if (!urls.length) return;
    await addUrls(urls);
    setLinks("");
  }

  /** Video lấy từ kênh đã lưu: bỏ qua video đã có trong danh sách. */
  async function fromChannel(r: LatestVideos, channelName: string) {
    const have = new Set(videos.map((v) => v.url));
    const fresh = r.videos.filter((v) => !have.has(v.url)).map((v) => v.url);
    const already = r.videos.length - fresh.length;
    const extra = [
      already ? `${already} video đã có sẵn trong danh sách.` : "",
      r.capped ? "Chưa có API key YouTube nên chỉ lấy được tối đa 15 video mới nhất." : "",
    ].filter(Boolean).join(" ");
    if (!fresh.length) {
      setNotice({ kind: "info", text: `${channelName}: không có video mới. ${extra}` });
      return;
    }
    await addUrls(fresh, `${channelName}: `, extra);
  }

  async function addUrls(urls: string[], prefix = "", extra = "") {
    setAdding(true);
    setNotice(null);
    const added: number[] = [];
    const errors: string[] = [];
    for (const u of urls) {
      try {
        added.push((await addVideo(u)).article_id);
      } catch (e) {
        errors.push(`${u}: ${(e as Error).message}`);
      }
    }
    setAdding(false);
    await reload();
    // Tự lấy lời thoại cho các video vừa thêm.
    let failed = 0;
    for (const id of added) if (!(await getTranscript(id, true))) failed++;
    setNotice({ kind: "info", text: `${prefix}Đã thêm ${added.length} video, đang lấy lời thoại…` });
    const parts = [`${prefix}Đã thêm ${added.length} video.`];
    if (extra) parts.push(extra);
    if (failed) parts.push(`${failed} video chưa lấy được lời thoại: bấm “Lấy lời thoại” để xem lý do, hoặc “Dán lời thoại” để tự dán.`);
    if (errors.length) parts.push(`Không thêm được: ${errors.join("; ")}`);
    setNotice({ kind: errors.length || failed ? "err" : "ok", text: parts.join(" ") });
  }

  /** Chạy kỹ năng cho một video. Trả về lỗi (nếu có) thay vì tự báo khi chạy hàng loạt. */
  async function runOne(v: VideoItem, quiet = false): Promise<string | null> {
    if (!skill) return "Chưa chọn kỹ năng";
    const label = `Đang chạy “${skill.name}”…`;
    setBusyFor(v.article_id, label);
    try {
      const r = await runAny(settings, skill.id, { article_id: v.article_id }, (t) => setBusyFor(v.article_id, `${label} ${t}`));
      if (r.error && !quiet) setNotice({ kind: "err", text: r.error });
      notifyResultsChanged();
      return r.error ?? null;
    } catch (e) {
      if (!quiet) setNotice({ kind: "err", text: (e as Error).message });
      return (e as Error).message;
    } finally {
      setBusyFor(v.article_id, null);
    }
  }

  async function runSkill(v: VideoItem) {
    const notReady = await localNotReady(settings);
    if (notReady) {
      setNotice({ kind: "err", text: notReady });
      return;
    }
    await runOne(v);
    await reload();
  }

  /** Chạy kỹ năng lần lượt cho các video đã chọn (chưa có lời thoại thì lấy trước). */
  async function runPicked() {
    if (!skill) return;
    const notReady = await localNotReady(settings);
    if (notReady) {
      setNotice({ kind: "err", text: notReady });
      return;
    }
    const list = videos.filter((v) => picked.has(v.article_id));
    let ok = 0;
    const errs: string[] = [];
    setNotice(null);
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      setBatch(`Đang xử lý ${i + 1}/${list.length}: ${v.title}`);
      if (!v.transcript && !(await getTranscript(v.article_id, true))) {
        errs.push(`${v.title}: chưa lấy được lời thoại`);
        continue;
      }
      const err = await runOne(v, true);
      if (err) errs.push(`${v.title}: ${err}`);
      else ok++;
    }
    setBatch(null);
    setPicked(new Set());
    await reload();
    setNotice({
      kind: errs.length ? "err" : "ok",
      text:
        `Xong ${ok}/${list.length} video. Xem và gom kết quả ở mục Thư viện bài học.` +
        (errs.length ? ` Lỗi: ${errs.join("; ")}` : ""),
    });
  }

  /** Lưu lời thoại một video thành Google Docs: TKC News / Lời thoại YouTube / <kênh>. */
  async function videoToDrive(v: VideoItem) {
    const day = (v.published_at ?? v.added_at).slice(0, 10);
    const link = await saveToDrive({
      folder: ["Lời thoại YouTube", safeName(channelOf(v) ?? "Khác")],
      name: `${day} - ${safeName(v.title)}`,
      content: transcriptHtml(v),
      as: "doc",
    });
    await markVideoOnDrive(v.article_id, link);
  }

  async function saveToDriveMany(list: VideoItem[]) {
    if (!list.length) return;
    setNotice(null);
    let ok = 0;
    const errs: string[] = [];
    for (let i = 0; i < list.length; i++) {
      setDriveBusy(list.length > 1 ? `Đang lưu lên Drive ${i + 1}/${list.length}…` : "Đang lưu lên Drive…");
      try {
        await videoToDrive(list[i]);
        ok++;
      } catch (e) {
        errs.push(`${list[i].title}: ${(e as Error).message}`);
        // Lỗi đăng nhập/cài đặt thì dừng luôn, không thử các video còn lại.
        if (/Client ID|đăng nhập|cửa sổ|Drive API|không cho phép/i.test((e as Error).message)) break;
      }
    }
    setDriveBusy(null);
    await reload();
    setNotice({
      kind: errs.length ? "err" : "ok",
      text:
        (ok ? `Đã lưu lời thoại của ${ok} video lên Google Drive (thư mục TKC News / Lời thoại YouTube / tên kênh).` : "") +
        (errs.length ? ` Lỗi: ${errs.join("; ")}` : ""),
    });
  }

  const togglePick = (id: number) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const notOnDrive = videos.filter((v) => v.transcript && !v.drive_url);
  const noResult = videos.filter((v) => !(byArticle.get(v.article_id) ?? []).some((r) => r.status === "done" && r.skill_id === skillId));

  async function savePasted() {
    if (!pasting) return;
    try {
      await setOwnTranscript(pasting.id, pasting.text);
      setOpen((o) => new Set(o).add(pasting.id));
      setPasting(null);
      await reload();
    } catch (e) {
      setNotice({ kind: "err", text: (e as Error).message });
    }
  }

  async function remove(v: VideoItem) {
    if (!confirm(`Bỏ video “${v.title}” khỏi danh sách? Lời thoại sẽ không còn trong app${v.drive_url ? " (bản trên Google Drive vẫn giữ nguyên)" : ""}; kết quả AI vẫn nằm ở Thư viện bài học.`)) return;
    try {
      await removeVideo(v.article_id);
      await reload();
    } catch (e) {
      setNotice({ kind: "err", text: (e as Error).message });
    }
  }

  const toggleOpen = (id: number) =>
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <>

      <SavedChannels busy={adding || busy.size > 0} onVideos={fromChannel} />

      <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <p className="muted small" style={{ margin: 0 }}>
          Lấy lời thoại (transcript) video YouTube, rồi nhờ AI trích ra những bài học cuộc sống để làm chất liệu viết sách hoặc làm video.
        </p>
        <label className="field">
          Link video YouTube (mỗi dòng một link)
          <textarea
            className="textarea"
            style={{ minHeight: 70 }}
            placeholder="https://www.youtube.com/watch?v=…"
            value={links}
            onChange={(e) => setLinks(e.target.value)}
          />
        </label>
        <div className="row between">
          <span className="muted small">
            App thử lấy phụ đề YouTube trước; nếu YouTube chặn thì nhờ Gemini nghe video (cần API key Gemini ở thẻ Xử lý AI → API key).
          </span>
          <button className="btn primary" disabled={adding || !links.trim()} onClick={add}>
            {adding ? "Đang thêm…" : "Thêm video"}
          </button>
        </div>
      </section>

      <section className="panel row" style={{ padding: 14 }}>
        <label className="row" style={{ gap: 8 }}>
          <span className="small">Kỹ năng AI</span>
          <select className="select" value={skillId} onChange={(e) => setSkillId(e.target.value)}>
            {skills.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <span className="muted small">
          Sửa nội dung kỹ năng “{LESSONS_SKILL}” ở <a href="#/ai/skills">Xử lý AI → Kỹ năng</a>. Kết quả cũng được lưu ở thẻ{" "}
          <a href="#/ai/results">Kết quả</a>.
        </span>
      </section>

      {videos.length > 0 && (
        <section className="panel row yt-pickbar" style={{ padding: 12, gap: 8 }}>
          <label className="check small">
            <input
              type="checkbox"
              checked={picked.size > 0 && picked.size === videos.length}
              onChange={(e) => setPicked(e.target.checked ? new Set(videos.map((v) => v.article_id)) : new Set())}
            />
            Chọn tất cả
          </label>
          <button className="btn sm" disabled={!!batch || !noResult.length} onClick={() => setPicked(new Set(noResult.map((v) => v.article_id)))}>
            Chọn video chưa chạy “{skill?.name ?? "kỹ năng"}” ({noResult.length})
          </button>
          <button className="btn sm green" disabled={!!batch || !picked.size || !skill} onClick={runPicked}>
            ✨ Chạy cho {picked.size} video đã chọn
          </button>
          <button
            className="btn sm"
            disabled={!!driveBusy || !notOnDrive.length}
            title="Lưu mỗi video thành một file Google Docs trên Drive của bạn"
            onClick={() => saveToDriveMany(notOnDrive)}
          >
            📁 Lưu lời thoại chưa lưu lên Drive ({notOnDrive.length})
          </button>
          {batch && <span className="muted small">{batch}</span>}
          {driveBusy && <span className="muted small">{driveBusy}</span>}
        </section>
      )}

      {notice && (
        <div className={`notice ${notice.kind}`} role="status">
          <span style={{ flex: 1 }}>{notice.text}</span>
          <button className="btn sm" onClick={() => setNotice(null)}>
            Đóng
          </button>
        </div>
      )}

      {!loading && videos.length === 0 && (
        <div className="empty">
          <b>Chưa có video nào</b>
          Dán link video YouTube vào ô phía trên rồi bấm “Thêm video”.
        </div>
      )}

      <section className="list" aria-label="Danh sách video">
        {videos.map((v) => {
          const working = busy.get(v.article_id);
          const res = byArticle.get(v.article_id) ?? [];
          const isOpen = open.has(v.article_id);
          const channel = channelOf(v);
          return (
            <article key={v.article_id} className="video-item panel">
              <div className="video-top">
                <input
                  type="checkbox"
                  aria-label={`Chọn video ${v.title}`}
                  checked={picked.has(v.article_id)}
                  onChange={() => togglePick(v.article_id)}
                  style={{ width: 20, height: 20, flex: "none", marginTop: 4 }}
                />
                {v.image_url && (
                  <a className="video-thumb small-thumb" href={v.url} target="_blank" rel="noopener noreferrer" aria-label={`Xem video: ${v.title}`}>
                    <img src={v.image_url} alt="" loading="lazy" />
                    <span className="play" aria-hidden="true">▶</span>
                  </a>
                )}
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                  <ExtLink className="list-title" href={v.url}>
                    {v.title}
                  </ExtLink>
                  <div className="row small" style={{ gap: 8 }}>
                    {channel && <span style={{ color: "var(--link)", fontWeight: 600 }}>{channel}</span>}
                    {v.auto && (
                      <span className="tag" title="Video được app tự lấy về theo lịch 9:45 sáng/tối (giờ Texas)">
                        Tự lấy
                      </span>
                    )}
                    <span className="muted">Thêm lúc {formatTime(v.added_at)}</span>
                    {v.transcript ? (
                      <span className="tag green">
                        Có lời thoại · {SOURCE_LABEL[v.transcript_source ?? ""] ?? "đã lưu"} · {v.transcript.length.toLocaleString("vi-VN")} ký tự
                      </span>
                    ) : (
                      <span className="tag">Chưa có lời thoại</span>
                    )}
                  </div>
                  {!v.transcript && v.transcript_error && (
                    <div className="small" style={{ color: "var(--red-text)" }}>Lần lấy tự động chưa được: {v.transcript_error}</div>
                  )}
                  <div className="row" style={{ gap: 6 }}>
                    {!v.transcript && (
                      <button className="btn sm primary" disabled={!!working} onClick={() => getTranscript(v.article_id)}>
                        Lấy lời thoại
                      </button>
                    )}
                    {v.transcript && (
                      <button className="btn sm" onClick={() => toggleOpen(v.article_id)}>
                        {isOpen ? "Ẩn lời thoại" : "Xem lời thoại"}
                      </button>
                    )}
                    <button className="btn sm" onClick={() => setPasting({ id: v.article_id, text: v.transcript_source === "manual" ? v.transcript ?? "" : "" })}>
                      Dán lời thoại
                    </button>
                    <button
                      className="btn sm green"
                      disabled={!!working || !v.transcript || !skill}
                      title={v.transcript ? undefined : "Cần có lời thoại trước"}
                      onClick={() => runSkill(v)}
                    >
                      ✨ {skill?.name ?? "Chạy AI"}
                    </button>
                    {v.drive_url ? (
                      <a className="btn sm" href={v.drive_url} target="_blank" rel="noopener noreferrer" title={v.drive_saved_at ? `Lưu lúc ${formatTime(v.drive_saved_at)}` : undefined}>
                        📁 Mở trên Drive
                      </a>
                    ) : (
                      v.transcript && (
                        <button className="btn sm" disabled={!!driveBusy} onClick={() => saveToDriveMany([v])}>
                          📁 Lưu lên Drive
                        </button>
                      )
                    )}
                    <button className="btn sm danger" disabled={!!working} onClick={() => remove(v)}>
                      Bỏ
                    </button>
                    {working && <span className="muted small">{working}</span>}
                  </div>
                  {isWebLLM && v.transcript && v.transcript.length > WEBLLM_CHARS && (
                    <div className="small muted">
                      Lưu ý: AI trong trình duyệt chỉ đọc được khoảng {WEBLLM_CHARS.toLocaleString("vi-VN")} ký tự đầu của lời thoại này (
                      {Math.round((WEBLLM_CHARS / v.transcript.length) * 100)}%). Video dài nên dùng Gemini, Claude… (thẻ Xử lý AI → API key).
                    </div>
                  )}
                </div>
              </div>

              {pasting?.id === v.article_id && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <textarea
                    className="textarea"
                    style={{ minHeight: 180 }}
                    placeholder="Dán lời thoại của video vào đây (VD: trên YouTube bấm “…” → “Hiện bản chép lời”, chọn hết và sao chép)."
                    value={pasting.text}
                    onChange={(e) => setPasting({ id: v.article_id, text: e.target.value })}
                  />
                  <div className="row" style={{ gap: 6 }}>
                    <button className="btn sm primary" onClick={savePasted}>
                      Lưu lời thoại
                    </button>
                    <button className="btn sm" onClick={() => setPasting(null)}>
                      Hủy
                    </button>
                    {v.transcript_source === "manual" && (
                      <button className="btn sm danger" onClick={() => setPasting({ id: v.article_id, text: "" })}>
                        Xóa trắng (lưu trống = bỏ lời thoại tự dán)
                      </button>
                    )}
                  </div>
                </div>
              )}

              {isOpen && v.transcript && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div className="transcript-box">{v.transcript}</div>
                  <div className="row" style={{ gap: 6 }}>
                    <button className="btn sm" onClick={() => navigator.clipboard?.writeText(v.transcript!)}>
                      ⧉ Sao chép lời thoại
                    </button>
                    <button className="btn sm" onClick={() => download(`${safeName(v.title)} - loi thoai.txt`, `${v.title}\n${v.url}\n\n${v.transcript}`)}>
                      Tải file .txt
                    </button>
                  </div>
                </div>
              )}

              {res.map((r, i) => (
                <details key={r.id} className="video-result" open={i === 0}>
                  <summary>
                    <span className={`tag ${r.status === "done" ? "green" : "err"}`}>{r.skill_name}</span>{" "}
                    <span className="muted small">
                      {formatTime(r.created_at)}
                      {r.model ? ` · ${r.model}` : ""}
                    </span>
                  </summary>
                  {r.status === "done" ? <div className="output">{r.output}</div> : <div className="err-text">{r.error}</div>}
                  {r.output && (
                    <div className="row" style={{ gap: 6, marginTop: 8 }}>
                      <button className="btn sm" onClick={() => navigator.clipboard?.writeText(`${v.title}\n${v.url}\n\n${r.output}`)}>
                        ⧉ Sao chép
                      </button>
                      <button className="btn sm" onClick={() => download(`${safeName(v.title)} - ${safeName(r.skill_name)}.txt`, `${v.title}\n${v.url}\n\n${r.output}`)}>
                        Tải file .txt
                      </button>
                    </div>
                  )}
                </details>
              ))}
            </article>
          );
        })}
      </section>
    </>
  );
}
