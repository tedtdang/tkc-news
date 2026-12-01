const pad = (n: number) => String(n).padStart(2, "0");

/** 14:05 30/11 (thêm năm nếu khác năm hiện tại). */
export function formatTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const base = `${pad(d.getHours())}:${pad(d.getMinutes())} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
  return d.getFullYear() === new Date().getFullYear() ? base : `${base}/${d.getFullYear()}`;
}

export function formatNumber(n: number): string {
  return n.toLocaleString("vi-VN");
}

export function methodLabel(m: string | null | undefined): string {
  switch (m) {
    case "rss":
      return "RSS";
    case "sitemap":
      return "Sitemap";
    case "html":
      return "Đọc trang";
    default:
      return "Chưa dò";
  }
}
