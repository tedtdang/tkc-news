// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { detectMode, linesFromHtml, linesFromText, splitItems } from "../src/lib/pasteParse";

describe("dán tin: nhận biết tiêu đề theo kiểu chữ", () => {
  it("in đậm (Google Docs dùng font-weight trong style)", () => {
    const html = `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-x">
      <p><span style="font-weight:700">Giá xăng giảm từ chiều nay</span></p>
      <p><span style="font-weight:400">Mỗi lít xăng RON95 giảm 500 đồng.</span></p>
      <p><span style="font-weight:400">Giá mới áp dụng từ 15h.</span></p>
      <p><span style="font-weight:700">Hà Nội ô nhiễm không khí</span></p>
      <p><span style="font-weight:400">Chỉ số AQI vượt 200 tại nhiều quận. Xem https://aqi.example.vn/hn</span></p></b>`;
    const { items, mode } = splitItems(linesFromHtml(html), "auto");
    expect(mode).toBe("bold");
    expect(items).toEqual([
      { title: "Giá xăng giảm từ chiều nay", body: "Mỗi lít xăng RON95 giảm 500 đồng.\nGiá mới áp dụng từ 15h.", url: "" },
      { title: "Hà Nội ô nhiễm không khí", body: "Chỉ số AQI vượt 200 tại nhiều quận. Xem https://aqi.example.vn/hn", url: "https://aqi.example.vn/hn" },
    ]);
  });

  it("gạch chân và dòng chữ to (Word)", () => {
    const u = `<p><u>Tin thứ nhất về kinh tế</u></p><p>Nội dung tin một, có <b>vài chữ đậm</b> ở giữa câu.</p><p><u>Tin thứ hai về giáo dục</u></p><p>Nội dung tin hai.</p>`;
    expect(splitItems(linesFromHtml(u), "auto").items.map((i) => i.title)).toEqual(["Tin thứ nhất về kinh tế", "Tin thứ hai về giáo dục"]);
    const big = `<p style="font-size:18pt">Bão số 15 vào Biển Đông</p><p style="font-size:11pt">Bão mạnh cấp 12.</p><p style="font-size:11pt">Dự báo đổ bộ ngày 5/12.</p><p style="font-size:18pt">Giá vàng lập đỉnh</p><p style="font-size:11pt">Vàng SJC 90 triệu đồng.</p>`;
    const r = splitItems(linesFromHtml(big), "auto");
    expect(r.mode).toBe("size");
    expect(r.items.map((i) => i.title)).toEqual(["Bão số 15 vào Biển Đông", "Giá vàng lập đỉnh"]);
  });

  it("thẻ tiêu đề và link trong tiêu đề", () => {
    const html = `<h2><a href="https://bao.vn/a">Quốc hội thông qua luật mới</a></h2><p>Luật có hiệu lực từ 2027.</p><h2>Tin thứ hai</h2><p>Nội dung.</p>`;
    const { items } = splitItems(linesFromHtml(html), "auto");
    expect(items[0]).toEqual({ title: "Quốc hội thông qua luật mới", body: "Luật có hiệu lực từ 2027.", url: "https://bao.vn/a" });
  });

  it("chữ thường: ký hiệu đầu dòng (kiểu bài Facebook/Zalo)", () => {
    const text = `🔴 TIN NÓNG: Cháy lớn ở quận 7
Lửa bùng lên lúc 9h sáng, chưa có thương vong.

📌 Giá điện tăng 5% từ tháng sau
EVN vừa công bố biểu giá mới.
Áp dụng cho hộ gia đình.`;
    const lines = linesFromText(text);
    expect(detectMode(lines)).toBe("marker");
    expect(splitItems(lines, "auto").items).toEqual([
      { title: "TIN NÓNG: Cháy lớn ở quận 7", body: "Lửa bùng lên lúc 9h sáng, chưa có thương vong.", url: "" },
      { title: "Giá điện tăng 5% từ tháng sau", body: "EVN vừa công bố biểu giá mới.\nÁp dụng cho hộ gia đình.", url: "" },
    ]);
  });

  it("chữ thường: VIẾT HOA, rồi tách theo đoạn khi không có dấu hiệu nào", () => {
    const caps = "THỦ TƯỚNG THĂM NHẬT BẢN\nChuyến thăm kéo dài 3 ngày.\nKÝ KẾT 10 THỎA THUẬN HỢP TÁC\nCác thỏa thuận về năng lượng.";
    expect(splitItems(linesFromText(caps), "auto").items.map((i) => i.title)).toEqual(["THỦ TƯỚNG THĂM NHẬT BẢN", "KÝ KẾT 10 THỎA THUẬN HỢP TÁC"]);
    const paras = "Tin một tiêu đề\nNội dung tin một.\n\nTin hai tiêu đề\nNội dung tin hai.";
    const r = splitItems(linesFromText(paras), "auto");
    expect(r.mode).toBe("blank");
    expect(r.items.map((i) => i.title)).toEqual(["Tin một tiêu đề", "Tin hai tiêu đề"]);
  });

  it("chọn tay cách nhận biết, và 'không tách'", () => {
    const lines = linesFromText("Dòng một\nDòng hai\nDòng ba");
    expect(splitItems(lines, "none").items).toEqual([{ title: "Dòng một", body: "Dòng hai\nDòng ba", url: "" }]);
  });
});

describe("dán tin: dòng trống trong HTML", () => {
  it("đoạn rỗng và hai lần xuống dòng là dòng trống; khoảng trắng giữa thẻ thì không", () => {
    const html = `<div>Tin A tiêu đề<br>Nội dung A<br><br>Tin B tiêu đề<br>Nội dung B</div>
      <p></p>
      <p>Tin C tiêu đề</p>
      <p>Nội dung C</p>`;
    const lines = linesFromHtml(html);
    expect(lines.map((l) => l.blankBefore)).toEqual([false, false, true, false, true, false]);
    expect(splitItems(lines, "blank").items.map((i) => i.title)).toEqual(["Tin A tiêu đề", "Tin B tiêu đề", "Tin C tiêu đề"]);
  });
});
