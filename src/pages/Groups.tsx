import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  createGroup,
  deleteGroup,
  listGroupItems,
  listGroups,
  providerName,
  removeFromGroup,
  renameGroup,
  resultsByArticle,
  updateGroupNote,
  type AiResult,
  type GroupItem,
  type NewsGroup,
} from "../lib/api";
import { formatNumber, formatTime } from "../lib/format";
import { IconExternal } from "../components/Icons";

export default function Groups({ groupId }: { groupId: string | null }) {
  const [groups, setGroups] = useState<NewsGroup[]>([]);
  const [newName, setNewName] = useState("");
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    try {
      setGroups(await listGroups());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);

  // Chưa chọn nhóm nào: mở nhóm mới cập nhật gần nhất.
  const selected = groups.find((g) => g.id === groupId) ?? (groupId ? null : groups[0] ?? null);

  async function create(e: FormEvent) {
    e.preventDefault();
    try {
      const g = await createGroup(newName);
      setNewName("");
      await reload();
      window.location.hash = `#/groups/${g.id}`;
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const shown = groups.filter((g) => !q || g.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <main className="page">
      <div>
        <h1>Nhóm tin</h1>
        <div className="muted" style={{ marginTop: 6 }}>
          Gom các tin cùng một chuyện dưới một tên nhóm do bạn đặt. Thêm tin vào nhóm ở trang Tin tức hoặc Xử lý AI (chọn tin → “Thêm vào nhóm”).
        </div>
      </div>
      {error && (
        <div className="notice err" role="alert">
          <span style={{ flex: 1 }}>{error}</span>
          <button className="btn sm" onClick={() => setError(null)}>
            Đóng
          </button>
        </div>
      )}

      <div className="groups-layout">
        <aside className="panel groups-side">
          <form className="row" onSubmit={create} style={{ gap: 6 }}>
            <input
              className="input"
              placeholder="Tên nhóm mới"
              aria-label="Tên nhóm mới"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              maxLength={120}
              required
              style={{ flex: "1 1 120px", minWidth: 0 }}
            />
            <button className="btn primary" disabled={!newName.trim()}>
              + Tạo
            </button>
          </form>
          {groups.length > 8 && (
            <label className="search" style={{ flex: "0 0 auto" }}>
              <span className="sr-only">Tìm nhóm</span>
              <input placeholder="Tìm nhóm…" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
          )}
          <nav className="group-list" aria-label="Danh sách nhóm">
            {loaded && groups.length === 0 && <div className="muted small">Chưa có nhóm nào. Gõ tên ở trên để tạo nhóm đầu tiên.</div>}
            {shown.map((g) => (
              <a key={g.id} href={`#/groups/${g.id}`} aria-current={g.id === selected?.id ? "page" : undefined}>
                <span className="gname">{g.name}</span>
                <span className="small muted">
                  {formatNumber(Number(g.item_count))} tin · {formatTime(g.last_activity)}
                </span>
              </a>
            ))}
          </nav>
        </aside>

        <section style={{ flex: "999 1 560px", minWidth: 0, display: "flex", flexDirection: "column", gap: 14 }}>
          {selected ? (
            <GroupDetail key={selected.id} group={selected} reloadGroups={reload} onError={setError} />
          ) : (
            <div className="empty">
              <b>{groups.length ? "Chọn một nhóm ở bên trái" : "Chưa có nhóm nào"}</b>
              {groups.length ? "để xem các tin trong nhóm." : "Tạo nhóm, rồi vào Tin tức chọn tin và bấm “Thêm vào nhóm”."}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function GroupDetail({
  group,
  reloadGroups,
  onError,
}: {
  group: NewsGroup;
  reloadGroups: () => Promise<void>;
  onError: (m: string) => void;
}) {
  const [items, setItems] = useState<GroupItem[]>([]);
  const [results, setResults] = useState<Map<number, AiResult[]>>(new Map());
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState(group.name);
  const [note, setNote] = useState(group.note ?? "");
  const [noteSaved, setNoteSaved] = useState(true);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const list = await listGroupItems(group.id);
      setItems(list);
      setResults(await resultsByArticle(list.map((i) => i.article_id)));
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [group.id, onError]);
  useEffect(() => {
    reload();
  }, [reload]);

  async function saveName(e: FormEvent) {
    e.preventDefault();
    try {
      await renameGroup(group.id, name);
      setEditingName(false);
      await reloadGroups();
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function saveNote() {
    try {
      await updateGroupNote(group.id, note);
      setNoteSaved(true);
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function remove(ids: number[]) {
    try {
      await removeFromGroup(group.id, ids);
      setPicked(new Set());
      await reload();
      await reloadGroups();
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function destroy() {
    if (!confirm(`Xóa nhóm “${group.name}”? Các tin vẫn còn ở trang Tin tức, chỉ bỏ nhóm.`)) return;
    try {
      await deleteGroup(group.id);
      window.location.hash = "#/groups";
      await reloadGroups();
    } catch (err) {
      onError((err as Error).message);
    }
  }

  const allPicked = items.length > 0 && picked.size === items.length;

  return (
    <>
      <div className="panel" style={{ display: "flex", flexDirection: "column", gap: 12, borderColor: "var(--blue-line)" }}>
        {editingName ? (
          <form className="row" onSubmit={saveName}>
            <input className="input" aria-label="Tên nhóm" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required style={{ flex: "1 1 260px", fontSize: 18, fontWeight: 700 }} autoFocus />
            <button className="btn primary">Lưu</button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setName(group.name);
                setEditingName(false);
              }}
            >
              Hủy
            </button>
          </form>
        ) : (
          <div className="row between">
            <h2 style={{ fontSize: 22, fontWeight: 800 }}>{group.name}</h2>
            <div className="row">
              <span className="muted small">{formatNumber(items.length)} tin</span>
              <button className="btn sm" onClick={() => setEditingName(true)}>
                Đổi tên
              </button>
              <button className="btn sm danger" onClick={destroy}>
                Xóa nhóm
              </button>
            </div>
          </div>
        )}
        <label className="field">
          Ghi chú của nhóm (tùy chọn)
          <textarea
            className="textarea"
            style={{ minHeight: 70 }}
            maxLength={2000}
            placeholder="Ví dụ: theo dõi diễn biến vụ việc này mỗi sáng…"
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setNoteSaved(false);
            }}
            onBlur={() => !noteSaved && saveNote()}
          />
        </label>
        {!noteSaved && <div className="small muted">Ghi chú sẽ được lưu khi bạn bấm ra ngoài ô.</div>}
      </div>

      {items.length > 0 && (
        <div className="row">
          <label className="check">
            <input type="checkbox" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(items.map((i) => i.article_id)))} />
            Chọn tất cả
          </label>
          <span className="muted">· đã chọn {picked.size}</span>
          <div className="spacer" />
          <button className="btn sm danger" disabled={!picked.size} onClick={() => remove([...picked])}>
            Bỏ {picked.size || ""} tin khỏi nhóm
          </button>
        </div>
      )}

      {!loading && items.length === 0 && (
        <div className="empty">
          <b>Nhóm chưa có tin nào</b>
          Vào <a href="#/">Tin tức</a>, tick chọn các tin cùng chuyện, rồi gõ tên “{group.name}” vào ô “Thêm vào nhóm”.
        </div>
      )}

      <div className="list" aria-busy={loading}>
        {items.map((it) => {
          const rs = results.get(it.article_id) ?? [];
          return (
            <article key={it.article_id} className="list-row">
              <input
                type="checkbox"
                checked={picked.has(it.article_id)}
                aria-label={`Chọn: ${it.title}`}
                onChange={() =>
                  setPicked((p) => {
                    const n = new Set(p);
                    if (n.has(it.article_id)) n.delete(it.article_id);
                    else n.add(it.article_id);
                    return n;
                  })
                }
              />
              <div className="list-main">
                <div className="row small" style={{ gap: 8 }}>
                  <span style={{ color: "var(--link)", fontWeight: 600 }}>{it.source_name}</span>
                  <span className="muted">{formatTime(it.published_at ?? it.added_at)}</span>
                </div>
                <a className="list-title" href={it.url} target="_blank" rel="noopener noreferrer">
                  {it.title}
                </a>
                {rs.map((r) => (
                  <details key={r.id} className="ai-out">
                    <summary>
                      <span className="tag green">{r.skill_name}</span>{" "}
                      <span className="small muted">
                        {providerName(r.provider)} · {formatTime(r.created_at)}
                      </span>
                    </summary>
                    <div className="output">{r.output}</div>
                  </details>
                ))}
              </div>
              <div className="result-actions">
                <a className="btn icon" href={it.url} target="_blank" rel="noopener noreferrer" aria-label="Mở bài gốc" title="Mở bài gốc">
                  <IconExternal />
                </a>
                <button className="btn icon danger" aria-label="Bỏ khỏi nhóm" title="Bỏ khỏi nhóm" onClick={() => remove([it.article_id])}>
                  ✕
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}
