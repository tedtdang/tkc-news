// Chia nội dung dài (lời thoại video dài, tin dán dài) thành nhiều phần để AI đọc hết,
// rồi gộp kết quả các phần lại thành một.

/** Lời thoại dài nhất máy chủ chịu xử lý (≈ 7–8 giờ nói). */
export const MAX_TOTAL_CHARS = 480_000;
/** Mỗi phần gửi cho hãng AI qua API. */
export const API_PART_CHARS = 55_000;

/** Chia văn bản thành các phần không quá `max` ký tự, ưu tiên cắt ở chỗ xuống dòng hoặc hết câu. */
export function splitText(text: string, max: number): string[] {
  const t = text.trim();
  if (t.length <= max) return [t];
  const n = Math.ceil(t.length / max);
  const target = Math.ceil(t.length / n); // các phần dài gần bằng nhau
  const parts: string[] = [];
  let rest = t;
  while (rest.length > max) {
    const window = rest.slice(0, Math.min(max, target + Math.floor(target * 0.15)));
    const min = Math.floor(target * 0.6);
    let cut = -1;
    for (const re of [/\n\s*\n/g, /\n/g, /[.!?。…]["”')\]]?\s/g, /\s/g]) {
      let m: RegExpExecArray | null;
      let best = -1;
      re.lastIndex = 0;
      while ((m = re.exec(window))) if (m.index + m[0].length >= min) best = m.index + m[0].length;
      if (best > 0) {
        cut = best;
        break;
      }
    }
    if (cut <= 0) cut = window.length;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trimStart();
  }
  if (rest.trim()) parts.push(rest.trim());
  return parts;
}

export function partHeader(i: number, n: number): string {
  return `(Nội dung dài nên được chia làm ${n} phần. Đây là phần ${i + 1}/${n}. Chỉ làm theo hướng dẫn với phần này; các phần sẽ được gộp lại sau.)\n\n`;
}

export function mergeInstructions(instructions: string, n: number): string {
  return `${instructions.trim()}\n\n(Lưu ý: phần nội dung bên dưới là ${n} kết quả đã làm riêng cho ${n} phần liên tiếp của CÙNG MỘT nội dung. Hãy gộp lại thành MỘT kết quả hoàn chỉnh, đúng theo hướng dẫn ở trên: bỏ các ý trùng lặp, giữ những chi tiết, câu chuyện và câu nói hay nhất, đánh số lại cho liền mạch. Không nhắc đến việc nội dung đã bị chia phần.)`;
}

export function mergeText(outputs: string[]): string {
  return outputs.map((o, i) => `=== Kết quả phần ${i + 1} ===\n${o.trim()}`).join("\n\n");
}
