import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";

export interface SelectOption {
  value: string;
  label: string;
}

/**
 * Ô chọn có danh sách thả xuống. Khi mở, mục đang chọn nằm trên cùng khung nhìn
 * để thấy ngay các mục phía dưới. Có ô tìm nhanh và dùng được bằng bàn phím.
 */
export default function SourceSelect({
  value,
  options,
  onChange,
  label,
  allLabel = "Mọi nguồn",
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  label: string;
  allLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();

  const all: SelectOption[] = [{ value: "", label: allLabel }, ...options];
  const shown = q ? all.filter((o) => o.label.toLowerCase().includes(q.toLowerCase())) : all;
  const current = all.find((o) => o.value === value) ?? all[0];

  // Mở ra: đánh dấu mục đang chọn và cuộn để nó nằm trên cùng khung nhìn.
  useLayoutEffect(() => {
    if (!open) return;
    const idx = Math.max(0, shown.findIndex((o) => o.value === value));
    setActive(idx);
    const list = listRef.current;
    const el = list?.children[idx] as HTMLElement | undefined;
    if (list && el) list.scrollTop = el.offsetTop; // danh sách là khung định vị (position: relative)
    searchRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Bấm ra ngoài thì đóng.
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);

  // Giữ mục đang trỏ tới luôn hiện trong khung khi dùng phím mũi tên.
  function moveActive(next: number) {
    setActive(next);
    requestAnimationFrame(() => (listRef.current?.children[next] as HTMLElement | undefined)?.scrollIntoView({ block: "nearest" }));
  }

  function close(focusButton = true) {
    setOpen(false);
    setQ("");
    if (focusButton) buttonRef.current?.focus();
  }

  function pick(v: string) {
    onChange(v);
    close();
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveActive(Math.min(shown.length - 1, active + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveActive(Math.max(0, active - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (shown[active]) pick(shown[active].value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Tab") {
      close(false);
    }
  }

  return (
    <div className="ssel" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="select ssel-btn"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className="ssel-label">{current.label}</span>
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="ssel-pop">
          <input
            ref={searchRef}
            className="input ssel-search"
            placeholder="Tìm nguồn…"
            aria-label="Tìm nguồn"
            aria-controls={listId}
            aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKey}
          />
          <ul ref={listRef} id={listId} role="listbox" aria-label={label} className="ssel-list">
            {shown.map((o, i) => (
              <li
                key={o.value || "__all"}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={o.value === value}
                className={`ssel-opt${i === active ? " active" : ""}${o.value === value ? " selected" : ""}`}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(o.value)}
              >
                {o.label}
                {o.value === value && <span aria-hidden="true"> ✓</span>}
              </li>
            ))}
            {shown.length === 0 && <li className="ssel-empty">Không có nguồn nào khớp.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
