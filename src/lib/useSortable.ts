import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

/**
 * Kéo thả để đổi thứ tự, chạy được cả bằng chuột lẫn ngón tay (cảm ứng).
 * Kéo từ "tay nắm" (handleProps) của một dòng; mỗi dòng gắn rowProps để biết vị trí thả.
 * Danh sách xếp lại ngay khi kéo; thả tay thì gọi onCommit với thứ tự mới.
 */
export function useSortable<T>(list: T[], idOf: (t: T) => string | number, onCommit: (next: T[]) => void) {
  const [preview, setPreview] = useState<T[] | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const drag = useRef<{ id: string; start: T[]; cur: T[] } | null>(null);

  const key = (t: T) => String(idOf(t));
  const view = preview ?? list;

  function finish(commit: boolean) {
    const d = drag.current;
    drag.current = null;
    setDragId(null);
    setPreview(null);
    if (commit && d && d.cur.map(key).join("|") !== d.start.map(key).join("|")) onCommit(d.cur);
  }

  const handleProps = (item: T) => ({
    "data-sort-handle": "",
    draggable: false,
    style: { touchAction: "none" as const, cursor: "grab" },
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { id: key(item), start: list, cur: list };
      setDragId(key(item));
      setPreview(list);
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d) return;
      // Tự cuộn trang khi kéo gần mép trên/dưới.
      if (e.clientY < 70) window.scrollBy(0, -14);
      else if (e.clientY > window.innerHeight - 70) window.scrollBy(0, 14);
      const over = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-sort-id]");
      const target = over?.getAttribute("data-sort-id");
      if (!target || target === d.id) return;
      const from = d.cur.findIndex((t) => key(t) === d.id);
      const to = d.cur.findIndex((t) => key(t) === target);
      if (from < 0 || to < 0) return;
      const next = [...d.cur];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      d.cur = next;
      setPreview(next);
    },
    onPointerUp: () => finish(true),
    onPointerCancel: () => finish(false),
    onLostPointerCapture: () => drag.current && finish(true),
  });

  const rowProps = (item: T) => ({ "data-sort-id": key(item) });

  return { view, dragId, handleProps, rowProps };
}
