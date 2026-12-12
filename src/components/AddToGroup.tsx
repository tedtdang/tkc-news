import { useEffect, useId, useState, type FormEvent } from "react";
import { addToGroupByName, listGroups, type GroupableNews, type NewsGroup } from "../lib/api";

/** Ô "Thêm vào nhóm": gõ tên nhóm mới hoặc chọn nhóm có sẵn. */
export default function AddToGroup({
  items,
  onDone,
  removeFromFeed = false,
}: {
  items: GroupableNews[];
  /** Xóa tin gốc khỏi Tin tức sau khi đã vào nhóm. */
  removeFromFeed?: boolean;
  onDone: (r: { ok: boolean; text: string }) => void;
}) {
  const [groups, setGroups] = useState<NewsGroup[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const listId = useId();

  useEffect(() => {
    listGroups().then(setGroups).catch(() => {});
  }, []);

  const exists = groups.some((g) => g.name.trim().toLowerCase() === name.trim().toLowerCase());

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!items.length) return;
    setBusy(true);
    try {
      const r = await addToGroupByName(name, items, { removeFromFeed });
      const skipped = items.length - r.added;
      onDone({
        ok: true,
        text:
          `Đã thêm ${r.added} tin vào nhóm “${r.group}”` +
          (skipped ? ` (${skipped} tin đã có sẵn trong nhóm).` : ".") +
          (r.removed ? ` Đã xóa ${r.removed} tin gốc khỏi Tin tức (bản trong nhóm vẫn giữ).` : ""),
      });
      setName("");
      listGroups().then(setGroups).catch(() => {});
    } catch (err) {
      onDone({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="row" onSubmit={submit} style={{ gap: 6 }}>
      <input
        className="input"
        list={listId}
        aria-label="Tên nhóm"
        placeholder="Tên nhóm (mới hoặc có sẵn)"
        value={name}
        onChange={(e) => setName(e.target.value)}
        style={{ width: 230, minHeight: 40 }}
        maxLength={120}
        required
      />
      <datalist id={listId}>
        {groups.map((g) => (
          <option key={g.id} value={g.name} />
        ))}
      </datalist>
      <button className="btn sm primary" disabled={busy || !name.trim() || !items.length} style={{ minHeight: 40 }}>
        {busy ? "Đang thêm…" : name.trim() && !exists ? "Tạo nhóm và thêm" : "Thêm vào nhóm"}
      </button>
    </form>
  );
}
