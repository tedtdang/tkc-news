import { useCallback, useEffect, useMemo, useState } from "react";
import { libraryTags, listLibrary, listSkills, setResultTags, type AiResult, type Skill } from "../lib/api";
import { formatTime } from "../lib/format";
import { saveToDrive } from "../lib/gdrive";
import ExtLink from "../components/ExtLink";

const LESSONS_SKILL = "Bài học cuộc sống";
const NO_TAG = "Chưa gắn nhãn";

/** Gợi ý nhãn từ dòng "Chủ đề chung: …" mà kỹ năng Bài học cuộc sống viết ở cuối. */
export function suggestTag(output: string | null): string | null {
  const m = output?.match(/Chủ đề chung\s*[:：]\s*\**\s*([^\n.;]+)/i);
  if (!m) return null;
  const t = m[1].replace(/[*_#"“”]/g, "").trim();
  return t ? (t.length > 40 ? t.slice(0, 40).trim() + "…" : t) : null;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

/** Gom kết quả theo nhãn (một bài có nhiều nhãn thì nằm ở nhãn đầu tiên). */
function groupByTag(items: AiResult[]): [string, AiResult[]][] {
  const m = new Map<string, AiResult[]>();
  for (const r of items) {
    const k = r.tags[0] ?? NO_TAG;
    m.set(k, [...(m.get(k) ?? []), r]);
  }
  return [...m.entries()].sort((a, b) => (a[0] === NO_TAG ? 1 : b[0] === NO_TAG ? -1 : a[0].localeCompare(b[0], "vi")));
}

export function buildMarkdown(title: string, items: AiResult[]) {
  const out = [`# ${title}`, ""];
  for (const [tag, list] of groupByTag(items)) {
    out.push(`## ${tag}`, "");
    for (const r of list) out.push(`### ${r.title}`, r.url, "", (r.output ?? "").trim(), "");
  }
  return out.join("\n");
}

function buildHtml(title: string, items: AiResult[]) {
  const body = groupByTag(items)
    .map(
      ([tag, list]) =>
        `<h2>${escapeHtml(tag)}</h2>` +
        list
          .map(
            (r) =>
              `<h3>${escapeHtml(r.title)}</h3><p><a href="${escapeHtml(r.url)}">${escapeHtml(r.url)}</a></p>` +
              (r.output ?? "")
                .trim()
                .split(/\n{2,}/)
                .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
                .join(""),
          )
          .join(""),
    )
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body><h1>${escapeHtml(title)}</h1>${body}</body></html>`;
}

function download(name: string, text: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿", text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export default function Library() {
  const [skills, setSkills] = useState<Skill[]>([]);
  const [skillName, setSkillName] = useState(LESSONS_SKILL);
  const [tag, setTag] = useState("");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<AiResult[]>([]);
  const [tags, setTags] = useState<{ tag: string; n: number }[]>([]);
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  const [title, setTitle] = useState("Bài học cuộc sống");
  const [driveBusy, setDriveBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string; link?: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, t] = await Promise.all([listLibrary({ skillName, tag, query, limit: 300 }), libraryTags()]);
      setItems(list);
      setTags(t);
    } catch (e) {
      setNotice({ kind: "err", text: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, [skillName, tag, query]);

  useEffect(() => {
    const t = setTimeout(load, 300);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    listSkills().then(setSkills).catch(() => {});
  }, []);

  const pickedList = useMemo(() => items.filter((r) => picked.has(r.id)), [items, picked]);

  async function saveTags(r: AiResult, list: string[]) {
    try {
      const clean = await setResultTags(r.id, list);
      setItems((all) => all.map((x) => (x.id === r.id ? { ...x, tags: clean } : x)));
      setEditing(null);
      setTags(await libraryTags());
    } catch (e) {
      setNotice({ kind: "err", text: (e as Error).message });
    }
  }

  const exportList = pickedList.length ? pickedList : items;
  const fileTitle = title.trim() || "Thư viện bài học";

  async function toDrive() {
    setDriveBusy(true);
    setNotice(null);
    try {
      const link = await saveToDrive({ folder: "Thư viện bài học", name: fileTitle, content: buildHtml(fileTitle, exportList), as: "doc" });
      setNotice({ kind: "ok", text: `Đã lưu ${exportList.length} bài thành Google Docs (thư mục TKC News / Thư viện bài học).`, link });
    } catch (e) {
      setNotice({ kind: "err", text: (e as Error).message });
    } finally {
      setDriveBusy(false);
    }
  }

  return (
    <>
      <section className="panel" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <p className="muted small" style={{ margin: 0 }}>
          Mọi kết quả AI đã chạy được lưu lâu dài ở đây, kể cả khi video gốc bị YouTube xóa. Gắn nhãn chủ đề để gom thành bản thảo sách.
        </p>
        <div className="row" style={{ gap: 8, alignItems: "flex-end" }}>
          <label className="field" style={{ flex: "2 1 220px" }}>
            Tìm
            <input className="input" placeholder="Tìm trong tiêu đề hoặc nội dung…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <label className="field" style={{ flex: "1 1 180px" }}>
            Kỹ năng
            <select className="select" value={skillName} onChange={(e) => setSkillName(e.target.value)}>
              <option value="">Mọi kỹ năng</option>
              {[...new Set([LESSONS_SKILL, ...skills.map((s) => s.name)])].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
        {tags.length > 0 && (
          <div className="row" style={{ gap: 6 }}>
            <span className="small muted">Nhãn:</span>
            <button className={`btn sm${tag === "" ? " primary" : ""}`} onClick={() => setTag("")}>
              Tất cả
            </button>
            {tags.map((t) => (
              <button key={t.tag} className={`btn sm${tag === t.tag ? " primary" : ""}`} onClick={() => setTag(tag === t.tag ? "" : t.tag)}>
                {t.tag} ({t.n})
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="panel row yt-pickbar" style={{ padding: 12, gap: 8 }}>
        <label className="check small">
          <input
            type="checkbox"
            checked={items.length > 0 && picked.size === items.length}
            onChange={(e) => setPicked(e.target.checked ? new Set(items.map((r) => r.id)) : new Set())}
          />
          Chọn tất cả ({items.length})
        </label>
        <label className="row small" style={{ gap: 6 }}>
          Tên bản thảo
          <input className="input" style={{ minHeight: 34, width: 200 }} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <span className="small muted">{pickedList.length ? `Xuất ${pickedList.length} bài đã chọn` : `Xuất cả ${items.length} bài đang hiện`}, gom theo nhãn:</span>
        <button className="btn sm" disabled={!exportList.length} onClick={() => download(`${fileTitle}.md`, buildMarkdown(fileTitle, exportList), "text/markdown;charset=utf-8")}>
          Tải .md
        </button>
        <button className="btn sm" disabled={!exportList.length} onClick={() => download(`${fileTitle}.doc`, buildHtml(fileTitle, exportList), "application/msword")}>
          Tải .doc (Word)
        </button>
        <button className="btn sm green" disabled={!exportList.length || driveBusy} onClick={toDrive}>
          {driveBusy ? "Đang lưu…" : "Lưu lên Google Drive"}
        </button>
      </section>

      {notice && (
        <div className={`notice ${notice.kind}`} role="status">
          <span style={{ flex: 1 }}>{notice.text}</span>
          {notice.link && (
            <a className="btn sm" href={notice.link} target="_blank" rel="noopener noreferrer">
              Mở file
            </a>
          )}
          <button className="btn sm" onClick={() => setNotice(null)}>
            Đóng
          </button>
        </div>
      )}

      {!loading && items.length === 0 && (
        <div className="empty">
          <b>Chưa có bài nào</b>
          Chạy kỹ năng “{LESSONS_SKILL}” ở mục Lời thoại, kết quả sẽ hiện ở đây.
        </div>
      )}

      <section className="list" aria-label="Thư viện bài học">
        {items.map((r) => {
          const sug = suggestTag(r.output);
          return (
            <article key={r.id} className="video-item panel">
              <div className="video-top">
                <input
                  type="checkbox"
                  aria-label={`Chọn ${r.title}`}
                  checked={picked.has(r.id)}
                  onChange={() =>
                    setPicked((p) => {
                      const n = new Set(p);
                      if (n.has(r.id)) n.delete(r.id);
                      else n.add(r.id);
                      return n;
                    })
                  }
                  style={{ width: 20, height: 20, flex: "none", marginTop: 4 }}
                />
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                  <ExtLink className="list-title" href={r.url}>
                    {r.title}
                  </ExtLink>
                  <div className="row small" style={{ gap: 6 }}>
                    <span className="tag green">{r.skill_name}</span>
                    <span className="muted">{formatTime(r.created_at)}</span>
                    {r.tags.map((t) => (
                      <span key={t} className="tag">
                        {t}
                      </span>
                    ))}
                    {editing?.id !== r.id && (
                      <button className="btn sm" onClick={() => setEditing({ id: r.id, text: r.tags.join(", ") })}>
                        🏷 Sửa nhãn
                      </button>
                    )}
                    {!r.tags.length && sug && editing?.id !== r.id && (
                      <button className="btn sm" title="Lấy từ dòng “Chủ đề chung” của bài" onClick={() => saveTags(r, [sug])}>
                        + Gắn nhãn “{sug}”
                      </button>
                    )}
                  </div>
                  {editing?.id === r.id && (
                    <div className="row" style={{ gap: 6 }}>
                      <input
                        className="input"
                        style={{ flex: 1, minWidth: 200, minHeight: 34 }}
                        list="lib-tags"
                        placeholder="Các nhãn, cách nhau bằng dấu phẩy"
                        value={editing.text}
                        autoFocus
                        onChange={(e) => setEditing({ id: r.id, text: e.target.value })}
                        onKeyDown={(e) => e.key === "Enter" && saveTags(r, editing.text.split(","))}
                      />
                      <button className="btn sm primary" onClick={() => saveTags(r, editing.text.split(","))}>
                        Lưu nhãn
                      </button>
                      <button className="btn sm" onClick={() => setEditing(null)}>
                        Hủy
                      </button>
                    </div>
                  )}
                </div>
              </div>
              <details className="video-result">
                <summary className="small">Xem nội dung ({(r.output ?? "").length.toLocaleString("vi-VN")} ký tự)</summary>
                <div className="output">{r.output}</div>
                <div className="row" style={{ gap: 6, marginTop: 8 }}>
                  <button className="btn sm" onClick={() => navigator.clipboard?.writeText(`${r.title}\n${r.url}\n\n${r.output}`)}>
                    ⧉ Sao chép
                  </button>
                </div>
              </details>
            </article>
          );
        })}
      </section>
      <datalist id="lib-tags">
        {tags.map((t) => (
          <option key={t.tag} value={t.tag} />
        ))}
      </datalist>
    </>
  );
}
