// Tách nội dung dán từ ngoài vào thành từng mẩu tin.
// Nhận biết dòng tiêu đề nhờ kiểu chữ khác phần nội dung: thẻ tiêu đề, chữ to, in đậm,
// gạch chân, VIẾT HOA, hoặc ký hiệu đầu dòng (🔴 📌 ▶ • 1. …).

export type HeadMode = "auto" | "heading" | "size" | "bold" | "underline" | "caps" | "marker" | "blank" | "none";

export const HEAD_MODES: { id: HeadMode; label: string }[] = [
  { id: "auto", label: "Tự động" },
  { id: "bold", label: "Dòng in đậm" },
  { id: "underline", label: "Dòng gạch chân" },
  { id: "size", label: "Dòng chữ to hơn" },
  { id: "heading", label: "Tiêu đề (Heading)" },
  { id: "caps", label: "Dòng VIẾT HOA" },
  { id: "marker", label: "Dòng có ký hiệu đầu (🔴 📌 ▶ • 1.)" },
  { id: "blank", label: "Dòng đầu mỗi đoạn (sau dòng trống)" },
  { id: "none", label: "Không tách – cả đoạn là một tin" },
];

export interface Line {
  text: string;
  bold: boolean;
  underline: boolean;
  heading: boolean;
  size: number; // cỡ chữ ước tính (px); 0 = không rõ
  blankBefore: boolean;
  links: string[];
}

export interface PastedItem {
  title: string;
  body: string;
  url: string;
}

const MARKER = /^\s*(?:[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{25A0}-\u{25FF}]️?|[•●■◆▶►▸➤✔✅❗‼*\-–—+]|\(?\d{1,2}[.)]|[IVX]{1,4}\.)\s+/u;
const URL_RE = /https?:\/\/[^\s<>"')]+/g;

function isCaps(t: string): boolean {
  const letters = t.replace(/[^\p{L}]/gu, "");
  if (letters.length < 8) return false;
  return letters === letters.toUpperCase() && letters !== letters.toLowerCase();
}

function looksLikeTitle(t: string): boolean {
  return t.length >= 4 && t.length <= 220;
}

// ------------------------------------------------------------------ đọc HTML
const BLOCK = new Set(["P", "DIV", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "TR", "SECTION", "ARTICLE", "HEADER", "FOOTER", "PRE", "DT", "DD", "TD", "UL", "OL", "TABLE", "TBODY", "THEAD"]);

function parseSize(v: string, base = 16): number {
  const m = v.match(/^([\d.]+)(px|pt|em|rem|%)?$/);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  switch (m[2]) {
    case "pt": return n * 1.333;
    case "em": case "rem": return n * base;
    case "%": return (n / 100) * base;
    default: return n;
  }
}

interface Run {
  text: string;
  bold: boolean;
  underline: boolean;
  heading: boolean;
  size: number;
  href: string | null;
}

/** Đọc kiểu chữ của một đoạn chữ dựa vào các thẻ bao quanh nó. */
function styleOf(node: Node, root: Element): Omit<Run, "text"> {
  // Thẻ gần chữ nhất quyết định (Google Docs bọc cả đoạn trong <b style="font-weight:normal">).
  let bold: boolean | null = null, underline: boolean | null = null;
  let heading = false, size = 0, href: string | null = null;
  for (let el = node.parentElement; el && el !== root; el = el.parentElement) {
    const tag = el.tagName;
    const st = (el.getAttribute("style") ?? "").toLowerCase();
    const fw = st.match(/font-weight\s*:\s*(\w+)/)?.[1];
    if (bold === null) {
      if (fw) bold = fw === "bold" || fw === "bolder" || Number(fw) >= 600;
      else if (/^(B|STRONG|H[1-6])$/.test(tag)) bold = true;
    }
    const td = st.match(/text-decoration(?:-line)?\s*:\s*([^;]+)/)?.[1];
    if (underline === null) {
      if (td) underline = td.includes("underline");
      else if (tag === "U" || tag === "INS") underline = true;
    }
    if (/^H[1-6]$/.test(tag)) {
      heading = true;
      if (!size) size = [0, 32, 24, 19, 16, 13, 11][Number(tag[1])];
    }
    if (tag === "A" && !href) href = el.getAttribute("href");
    const fs = st.match(/font-size\s*:\s*([\d.]+(?:px|pt|em|rem|%)?)/)?.[1];
    if (fs && !size) size = parseSize(fs);
  }
  return { bold: !!bold, underline: !!underline, heading, size, href };
}

/** Chuyển HTML dán vào thành danh sách dòng kèm kiểu chữ. */
export function linesFromHtml(html: string): Line[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const root = doc.body;
  root.querySelectorAll("script,style,meta,link,title,noscript").forEach((n) => n.remove());

  const lines: Line[] = [];
  let runs: Run[] = [];
  let pendingBlank = false;
  let lastBr = false;

  // Kết thúc một dòng. Trả về true nếu dòng có chữ.
  const flush = (): boolean => {
    const text = runs.map((r) => r.text).join("").replace(/\s+/g, " ").trim();
    if (!text) {
      runs = [];
      return false;
    }
    const counted = runs.filter((r) => r.text.trim());
    const total = counted.reduce((n, r) => n + r.text.replace(/\s/g, "").length, 0) || 1;
    const share = (f: (r: Run) => boolean) => counted.filter(f).reduce((n, r) => n + r.text.replace(/\s/g, "").length, 0) / total;
    const sizes = counted.map((r) => r.size).filter((s) => s > 0);
    const links = [...new Set([
      ...counted.map((r) => r.href).filter((h): h is string => !!h && /^https?:/i.test(h)),
      ...(text.match(URL_RE) ?? []),
    ])];
    lines.push({
      text,
      bold: share((r) => r.bold) >= 0.85,
      underline: share((r) => r.underline) >= 0.85,
      heading: share((r) => r.heading) >= 0.85,
      size: sizes.length ? Math.max(...sizes) : 0,
      blankBefore: pendingBlank,
      links,
    });
    pendingBlank = false;
    runs = [];
    return true;
  };

  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      const t = node.textContent ?? "";
      if (t.trim()) lastBr = false;
      if (t) runs.push({ text: t, ...styleOf(node, root) });
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (el.tagName === "BR") {
      const had = flush();
      if (!had && lastBr && lines.length) pendingBlank = true; // hai lần xuống dòng liền nhau
      lastBr = true;
      return;
    }
    const isBlock = BLOCK.has(el.tagName);
    if (isBlock) flush();
    const before = lines.length;
    el.childNodes.forEach(walk);
    if (isBlock) {
      flush();
      // Đoạn rỗng (<p></p>, <p><br></p>) = dòng trống.
      if (lines.length === before && !(el.textContent ?? "").trim() && before > 0) pendingBlank = true;
    }
  };
  root.childNodes.forEach(walk);
  flush();
  return lines;
}

/** Chữ thường (không có kiểu chữ): mỗi dòng một Line, ghi nhận dòng trống. */
export function linesFromText(text: string): Line[] {
  const out: Line[] = [];
  let blank = false;
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const t = raw.replace(/\s+/g, " ").trim();
    if (!t) {
      if (out.length) blank = true;
      continue;
    }
    out.push({ text: t, bold: false, underline: false, heading: false, size: 0, blankBefore: blank, links: t.match(URL_RE) ?? [] });
    blank = false;
  }
  return out;
}

// ------------------------------------------------------------------ nhận biết tiêu đề
function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
}

export function headTest(mode: Exclude<HeadMode, "auto">, lines: Line[]): (l: Line, i: number) => boolean {
  const base = median(lines.map((l) => l.size).filter((s) => s > 0));
  switch (mode) {
    case "heading": return (l) => l.heading;
    case "size": return (l) => base > 0 && l.size >= base * 1.15 && looksLikeTitle(l.text);
    case "bold": return (l) => l.bold && looksLikeTitle(l.text);
    case "underline": return (l) => l.underline && looksLikeTitle(l.text);
    case "caps": return (l) => isCaps(l.text) && looksLikeTitle(l.text);
    case "marker": return (l) => MARKER.test(l.text) && looksLikeTitle(l.text);
    case "blank": return (l, i) => (i === 0 || l.blankBefore) && looksLikeTitle(l.text) && !!lines[i + 1] && !lines[i + 1].blankBefore;
    case "none": return () => false;
  }
}

/** Chọn cách nhận biết hợp lý nhất: có ít nhất một tiêu đề, và tiêu đề không chiếm quá nửa số dòng. */
export function detectMode(lines: Line[]): Exclude<HeadMode, "auto"> {
  if (lines.length < 2) return "none";
  const order: Exclude<HeadMode, "auto" | "none">[] = ["heading", "size", "bold", "underline", "caps", "marker", "blank"];
  for (const m of order) {
    const test = headTest(m, lines);
    const heads = lines.map((l, i) => test(l, i));
    const n = heads.filter(Boolean).length;
    if (!n || n > Math.max(1, lines.length * 0.5)) continue;
    // Phần lớn tiêu đề phải có nội dung đi kèm ngay sau.
    const withBody = heads.filter((h, i) => h && lines[i + 1] && !heads[i + 1]).length;
    if (withBody / n >= 0.6) return m;
  }
  return lines.length > 1 && lines.some((l) => l.blankBefore) ? "blank" : "none";
}

function cleanTitle(t: string): string {
  let s = t;
  for (let i = 0; i < 3 && MARKER.test(s); i++) s = s.replace(MARKER, "");
  return s.replace(/^[\s:|–—-]+|[\s:|–—-]+$/g, "").trim();
}

/** Tách các dòng thành từng mẩu tin theo cách nhận biết tiêu đề đã chọn. */
export function splitItems(lines: Line[], mode: HeadMode): { items: PastedItem[]; mode: Exclude<HeadMode, "auto"> } {
  const used = mode === "auto" ? detectMode(lines) : mode;
  const test = headTest(used, lines);
  const items: { title: string[]; body: string[]; links: string[] }[] = [];
  let lastWasHead = false;
  lines.forEach((l, i) => {
    const head = used !== "none" && test(l, i);
    if (head && lastWasHead && items.length && !items[items.length - 1].body.length) {
      items[items.length - 1].title.push(l.text); // tiêu đề nhiều dòng liền nhau
    } else if (head || !items.length) {
      items.push({ title: head ? [l.text] : [], body: head ? [] : [l.text], links: [...l.links] });
    } else {
      const it = items[items.length - 1];
      if (l.blankBefore && it.body.length) it.body.push("");
      it.body.push(l.text);
      it.links.push(...l.links);
    }
    lastWasHead = head;
  });

  return {
    mode: used,
    items: items
      .map((it) => {
        let title = cleanTitle(it.title.join(" "));
        let body = it.body.join("\n").replace(/\n{3,}/g, "\n\n").trim();
        if (!title) {
          // Không có tiêu đề: lấy câu đầu (hoặc 120 ký tự đầu) của nội dung.
          const first = body.split("\n")[0];
          title = cleanTitle(first.length <= 160 ? first : first.slice(0, 120).replace(/\s+\S*$/, "") + "…");
          if (first.length <= 160) body = body.split("\n").slice(1).join("\n").trim();
        }
        return { title, body, url: it.links[0] ?? "" };
      })
      .filter((it) => it.title || it.body),
  };
}
