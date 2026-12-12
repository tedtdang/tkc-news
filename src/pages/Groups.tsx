import { useCallback, useEffect, useId, useState, type DragEvent, type FormEvent } from "react";

const DRAG_TYPE = "application/x-tkc-group-items";
import {
  createGroup,
  getAiSettings,
  listSkills,
  deleteGroup,
  listGroupItems,
  listGroups,
  moveToGroupByName,
  editGroupItem,
  reorderGroupItems,
  reorderGroups,
  providerName,
  removeFromGroup,
  renameGroup,
  resultsByArticle,
  updateGroupNote,
  type AiResult,
  type AiSettings,
  type Skill,
  type GroupItem,
  type NewsGroup,
} from "../lib/api";
import { formatNumber, formatTime } from "../lib/format";
import { useSortable } from "../lib/useSortable";
import { IconExternal } from "../components/Icons";
import ExtLink from "../components/ExtLink";
import { localNotReady, notifyResultsChanged, runAny } from "./Ai";

export default function Groups({ groupId }: { groupId: string | null }) {
  const [groups, setGroups] = useState<NewsGroup[]>([]);
  const [newName, setNewName] = useState("");
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [dragGroup, setDragGroup] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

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

  const sortGroups = useSortable(groups, (g) => g.id, (next) => applyGroupOrder(next));
  const shown = (q ? groups : sortGroups.view).filter((g) => !q || g.name.toLowerCase().includes(q.toLowerCase()));

  async function applyGroupOrder(next: NewsGroup[]) {
    const prev = groups;
    setGroups(next);
    try {
      await reorderGroups(next.map((g) => g.id));
    } catch (e) {
      setGroups(prev);
      setError((e as Error).message);
    }
  }

  function moveGroup(index: number, delta: number) {
    const to = index + delta;
    if (to < 0 || to >= groups.length) return;
    const next = [...groups];
    const [g] = next.splice(index, 1);
    next.splice(to, 0, g);
    applyGroupOrder(next);
  }

  // Thả lên một nhóm: hoặc là đổi thứ tự nhóm, hoặc là chuyển tin (kéo từ danh sách tin) sang nhóm đó.
  async function dropOnGroup(e: DragEvent, target: NewsGroup) {
    e.preventDefault();
    setDropTarget(null);
    const payload = e.dataTransfer.getData(DRAG_TYPE);
    if (payload) {
      const { from, ids } = JSON.parse(payload) as { from: string; ids: number[] };
      if (from === target.id) return;
      try {
        const r = await moveToGroupByName(from, target.name, ids);
        setInfo(`Đã chuyển ${ids.length} tin sang nhóm “${r.group}”.`);
        await reload();
        window.dispatchEvent(new Event("tkc:group-items-changed"));
      } catch (err) {
        setError((err as Error).message);
      }
      return;
    }
    if (!dragGroup || dragGroup === target.id) return;
    const from = groups.findIndex((g) => g.id === dragGroup);
    const to = groups.findIndex((g) => g.id === target.id);
    const next = [...groups];
    const [g] = next.splice(from, 1);
    next.splice(to, 0, g);
    setDragGroup(null);
    applyGroupOrder(next);
  }

  return (
    <main className="page">
      <div>
        <h1>Nhóm tin</h1>
        <div className="muted" style={{ marginTop: 6 }}>
          Gom các tin cùng một chuyện dưới một tên nhóm do bạn đặt. Thêm tin vào nhóm ở trang Tin tức hoặc Xử lý AI (chọn tin → “Thêm vào nhóm”).
        </div>
      </div>
      {info && (
        <div className="notice ok" role="status">
          <span style={{ flex: 1 }}>{info}</span>
          <button className="btn sm" onClick={() => setInfo(null)}>
            Đóng
          </button>
        </div>
      )}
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
            {shown.map((g) => {
              const i = groups.findIndex((x) => x.id === g.id);
              const canReorder = !q;
              return (
                <div
                  key={g.id}
                  {...sortGroups.rowProps(g)}
                  className={`group-row${dragGroup === g.id || sortGroups.dragId === g.id ? " dragging" : ""}${dropTarget === g.id ? " drop" : ""}`}
                  draggable={canReorder}
                  onDragStart={(e) => {
                    setDragGroup(g.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", g.name);
                  }}
                  onDragEnd={() => setDragGroup(null)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDropTarget(g.id);
                  }}
                  onDragLeave={() => setDropTarget((t) => (t === g.id ? null : t))}
                  onDrop={(e) => dropOnGroup(e, g)}
                >
                  {canReorder && (
                    <span className="grip-handle" aria-hidden="true" title="Kéo để đổi thứ tự" {...sortGroups.handleProps(g)}>
                      ⋮⋮
                    </span>
                  )}
                  <a href={`#/groups/${g.id}`} aria-current={g.id === selected?.id ? "page" : undefined}>
                    <span className="gname">{g.name}</span>
                    <span className="small muted">
                      {formatNumber(Number(g.item_count))} tin · {formatTime(g.last_activity)}
                    </span>
                  </a>
                  {canReorder && (
                    <span className="order-btns">
                      <button className="mini" aria-label={`Đưa nhóm “${g.name}” lên trên`} title="Lên trên" disabled={i === 0} onClick={() => moveGroup(i, -1)}>
                        ↑
                      </button>
                      <button className="mini" aria-label={`Đưa nhóm “${g.name}” xuống dưới`} title="Xuống dưới" disabled={i === groups.length - 1} onClick={() => moveGroup(i, 1)}>
                        ↓
                      </button>
                    </span>
                  )}
                </div>
              );
            })}
            {groups.length > 1 && <div className="small muted" style={{ marginTop: 6 }}>Kéo tay nắm ⋮⋮ (dùng được cả ngón tay) hoặc bấm ↑ ↓ để đổi thứ tự nhóm. Trên máy tính, kéo một tin thả vào tên nhóm để chuyển tin sang nhóm đó.</div>}
          </nav>
        </aside>

        <section style={{ flex: "999 1 560px", minWidth: 0, display: "flex", flexDirection: "column", gap: 14 }}>
          {selected ? (
            <GroupDetail key={selected.id} group={selected} groups={groups} reloadGroups={reload} onError={setError} onInfo={setInfo} />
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
  groups,
  reloadGroups,
  onError,
  onInfo,
}: {
  group: NewsGroup;
  groups: NewsGroup[];
  reloadGroups: () => Promise<void>;
  onError: (m: string) => void;
  onInfo: (m: string) => void;
}) {
  const [dragItem, setDragItem] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ articleId: number; title: string; content: string } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [items, setItems] = useState<GroupItem[]>([]);
  const sortItems = useSortable(items, (i) => i.article_id, (next) => applyItemOrder(next));
  const [moveName, setMoveName] = useState("");
  const listId = useId();
  const [results, setResults] = useState<Map<number, AiResult[]>>(new Map());
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState(group.name);
  const [note, setNote] = useState(group.note ?? "");
  const [noteSaved, setNoteSaved] = useState(true);
  const [loading, setLoading] = useState(true);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [skillId, setSkillId] = useState("");
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [running, setRunning] = useState<string | null>(null);

  useEffect(() => {
    getAiSettings().then(setSettings).catch(() => {});
    listSkills()
      .then((s) => {
        setSkills(s);
        setSkillId((cur) => cur || s[0]?.id || "");
      })
      .catch(() => {});
  }, []);

  /** Chạy kỹ năng AI cho các tin đã chọn trong nhóm (VD để làm lại kết quả đã lỡ xóa). */
  async function runPicked() {
    const skill = skills.find((x) => x.id === skillId);
    if (!skill) return;
    const notReady = await localNotReady(settings);
    if (notReady) return onError(notReady);
    const list = items.filter((i) => picked.has(i.article_id));
    let ok = 0;
    const errs: string[] = [];
    for (let i = 0; i < list.length; i++) {
      setRunning(`Đang chạy “${skill.name}” ${i + 1}/${list.length}…`);
      try {
        const r = await runAny(settings, skill.id, { article_id: list[i].article_id });
        if (r.error) errs.push(`${list[i].title}: ${r.error}`);
        else ok++;
      } catch (e) {
        errs.push(`${list[i].title}: ${(e as Error).message}`);
      }
    }
    setRunning(null);
    notifyResultsChanged();
    await reload();
    if (errs.length) onError(`Xong ${ok}/${list.length} tin. Lỗi: ${errs.join("; ")}`);
    else onInfo(`Đã chạy “${skill.name}” cho ${ok} tin. Kết quả hiện ngay dưới từng tin.`);
  }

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
  useEffect(() => {
    // Tin được kéo sang nhóm khác ở cột bên trái.
    const h = () => {
      setPicked(new Set());
      reload();
    };
    window.addEventListener("tkc:group-items-changed", h);
    return () => window.removeEventListener("tkc:group-items-changed", h);
  }, [reload]);

  async function applyItemOrder(next: GroupItem[]) {
    const prev = items;
    setItems(next);
    try {
      await reorderGroupItems(group.id, next.map((i) => i.article_id));
    } catch (e) {
      setItems(prev);
      onError((e as Error).message);
    }
  }

  /** Đưa tin lên đầu hoặc xuống cuối nhóm. */
  function moveItemTo(index: number, where: "top" | "bottom") {
    const next = [...items];
    const [it] = next.splice(index, 1);
    if (where === "top") next.unshift(it);
    else next.push(it);
    applyItemOrder(next);
  }

  function dropOnItem(targetId: number) {
    if (dragItem === null || dragItem === targetId) return;
    const from = items.findIndex((i) => i.article_id === dragItem);
    const to = items.findIndex((i) => i.article_id === targetId);
    const next = [...items];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it);
    setDragItem(null);
    applyItemOrder(next);
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setSavingEdit(true);
    try {
      await editGroupItem(group.id, editing.articleId, { title: editing.title, content: editing.content });
      setItems((xs) =>
        xs.map((x) =>
          x.article_id === editing.articleId
            ? { ...x, title: editing.title.trim() || "(không tiêu đề)", content: editing.content.trim() || null, edited_at: new Date().toISOString() }
            : x,
        ),
      );
      setEditing(null);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setSavingEdit(false);
    }
  }

  async function moveSelected(e: FormEvent) {
    e.preventDefault();
    const ids = items.filter((i) => picked.has(i.article_id)).map((i) => i.article_id);
    if (!ids.length) return;
    try {
      const r = await moveToGroupByName(group.id, moveName, ids);
      onInfo(`Đã chuyển ${ids.length} tin sang nhóm “${r.group}”.`);
      setMoveName("");
      setPicked(new Set());
      await reload();
      await reloadGroups();
    } catch (err) {
      onError((err as Error).message);
    }
  }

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
          {picked.size > 0 && (
            <form className="row" onSubmit={moveSelected} style={{ gap: 6 }}>
              <input
                className="input"
                list={listId}
                aria-label="Chuyển sang nhóm"
                placeholder="Chuyển sang nhóm…"
                value={moveName}
                onChange={(e) => setMoveName(e.target.value)}
                style={{ width: 220, minHeight: 36 }}
                maxLength={120}
                required
              />
              <datalist id={listId}>
                {groups.filter((g) => g.id !== group.id).map((g) => (
                  <option key={g.id} value={g.name} />
                ))}
              </datalist>
              <button className="btn sm primary" disabled={!moveName.trim()}>
                Chuyển {picked.size} tin
              </button>
            </form>
          )}
          <button className="btn sm danger" disabled={!picked.size} onClick={() => remove([...picked])}>
            Bỏ {picked.size || ""} tin khỏi nhóm
          </button>
        </div>
      )}
      {items.length > 0 && skills.length > 0 && (
        <div className="row" style={{ gap: 6 }}>
          <span className="small muted">Chạy AI cho tin đã chọn:</span>
          <select className="select" style={{ minHeight: 36 }} aria-label="Kỹ năng AI" value={skillId} onChange={(e) => setSkillId(e.target.value)}>
            {skills.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
          </select>
          <button className="btn sm green" disabled={!picked.size || !!running} onClick={runPicked}>
            ✨ Chạy cho {picked.size} tin
          </button>
          <button
            className="btn sm"
            disabled={!!running}
            onClick={() => setPicked(new Set(items.filter((i) => !(results.get(i.article_id) ?? []).length && !i.content).map((i) => i.article_id)))}
          >
            Chọn tin chưa có chữ AI ({items.filter((i) => !(results.get(i.article_id) ?? []).length && !i.content).length})
          </button>
          {running && <span className="small muted">{running}</span>}
        </div>
      )}
      {items.length > 1 && (
        <div className="small muted">Kéo tay nắm ⋮⋮ để đổi thứ tự tin, hoặc bấm “Lên đầu” / “Xuống cuối”. Trên máy tính, kéo tin thả vào tên nhóm khác ở cột trái để chuyển nhóm.</div>
      )}

      {!loading && items.length === 0 && (
        <div className="empty">
          <b>Nhóm chưa có tin nào</b>
          Vào <a href="#/">Tin tức</a>, tick chọn các tin cùng chuyện, rồi gõ tên “{group.name}” vào ô “Thêm vào nhóm”.
        </div>
      )}

      <div className="list" aria-busy={loading}>
        {sortItems.view.map((it, idx) => {
          const rs = results.get(it.article_id) ?? [];
          return (
            <article
              key={it.article_id}
              {...sortItems.rowProps(it)}
              className={`list-row${dragItem === it.article_id || sortItems.dragId === String(it.article_id) ? " dragging" : ""}`}
              draggable={editing?.articleId !== it.article_id}
              onDragStart={(e) => {
                setDragItem(it.article_id);
                const ids = picked.has(it.article_id) ? [...picked] : [it.article_id];
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ from: group.id, ids }));
                e.dataTransfer.setData("text/plain", it.title);
              }}
              onDragEnd={() => setDragItem(null)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                dropOnItem(it.article_id);
              }}
            >
              <span className="grip-handle" aria-hidden="true" title="Kéo để đổi thứ tự" {...sortItems.handleProps(it)}>
                ⋮⋮
              </span>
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
                {editing?.articleId === it.article_id ? (
                  <form className="edit-item" onSubmit={saveEdit}>
                    <label className="field">
                      Tiêu đề
                      <input
                        className="input"
                        value={editing.title}
                        maxLength={300}
                        autoFocus
                        onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      Nội dung
                      <textarea
                        className="textarea"
                        value={editing.content}
                        rows={Math.min(16, Math.max(5, editing.content.split("\n").length + 1))}
                        placeholder="Viết hoặc chỉnh nội dung tin…"
                        onChange={(e) => setEditing({ ...editing, content: e.target.value })}
                      />
                    </label>
                    <div className="row">
                      <button className="btn sm primary" disabled={savingEdit}>
                        {savingEdit ? "Đang lưu…" : "Lưu"}
                      </button>
                      <button type="button" className="btn sm" onClick={() => setEditing(null)}>
                        Hủy
                      </button>
                      <span className="small muted">Chỉ sửa tin trong nhóm này; bài gốc và kết quả AI không đổi.</span>
                    </div>
                  </form>
                ) : (
                  <>
                    <ExtLink className="list-title" href={it.url}>
                      {it.title}
                    </ExtLink>
                    {it.content && (
                      <div className="edited-content">
                        <div className="output">{it.content}</div>
                        <div className="small muted">{it.edited_at ? `Đã sửa ${formatTime(it.edited_at)}` : "Chữ AI được giữ lại từ kết quả đã xóa"}</div>
                      </div>
                    )}
                  </>
                )}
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
                <button
                  className="btn sm"
                  title="Sửa tiêu đề và nội dung"
                  aria-label={`Sửa tin “${it.title}”`}
                  disabled={editing?.articleId === it.article_id}
                  onClick={() => setEditing({ articleId: it.article_id, title: it.title, content: it.content ?? rs[0]?.output ?? "" })}
                >
                  ✎ Sửa
                </button>
                <button className="btn sm" title="Đưa tin lên đầu nhóm" aria-label={`Đưa tin “${it.title}” lên đầu nhóm`} disabled={idx === 0} onClick={() => moveItemTo(idx, "top")}>
                  ⤒ Lên đầu
                </button>
                <button className="btn sm" title="Đưa tin xuống cuối nhóm" aria-label={`Đưa tin “${it.title}” xuống cuối nhóm`} disabled={idx === items.length - 1} onClick={() => moveItemTo(idx, "bottom")}>
                  ⤓ Xuống cuối
                </button>
                <ExtLink hideIfManual className="btn icon" href={it.url} aria-label="Mở bài gốc" title="Mở bài gốc">
                  <IconExternal />
                </ExtLink>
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
