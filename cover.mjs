import { readFileSync } from 'node:fs';
import path from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';
import { parsePages } from './print-options.mjs';

export function coverRows(files) {
  if (files.some((f) => !Number.isSafeInteger(f.pages) || f.pages < 1)) throw new Error('Cover cannot list an empty PDF.');
  let next = 1;
  return files.map((f, i) => {
    const selection = parsePages(f.page_range, f.pages);
    if (!selection) throw new Error('Invalid page range.');
    const { range, count: pages } = selection;
    const real = pages * f.copies;
    const blank = f.duplex && pages % 2 ? f.copies : 0;
    const sheets = (f.duplex ? Math.ceil(pages / 2) : pages) * f.copies;
    const row = {
      // the space after each comma lets a long list wrap between numbers, not inside one
      cells: [String(i + 1), range ? [f.name, 'Chỉ in trang: ' + range.replaceAll(',', ', ')] : f.name, String(pages), String(f.copies),
        f.orient === 'landscape' ? 'Ngang' : 'Dọc', f.duplex ? '2 mặt' : '1 mặt',
        String(blank), String(real + blank), String(sheets), `${next}–${next + sheets - 1}`],
      real, blank, billable: real + blank, sheets,
    };
    next += sheets;
    return row;
  });
}

// Layout is measured at a fixed readable size; no text is omitted or shrunk to make it fit.
export function coverLayout(customer, files, font, face, now = new Date()) {
  const rows = coverRows(files);
  const width = 595.28, height = 841.89, left = 30, right = width - 30;
  const size = 9.5, leading = 12.5, padding = 4;
  const widths = [25, 185, 40, 36, 45, 39, 37, 44, 40, right - left - 491];
  const headers = [
    ['Số', 'TT'], ['Tên tệp'], ['Trang', 'PDF', '/ bản'], ['Số', 'bản'], ['Hướng'], ['In'],
    ['Mặt', 'trắng'], ['Mặt tính', 'tiền'], ['Tờ', 'giấy'], ['Thứ tự', 'tờ'],
  ];
  const texts = [], boxes = [];
  const normalize = (value) => {
    const text = String(value).normalize('NFC');
    if (/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(text)
      || [...text].some((c) => !face.hasGlyphForCodePoint(c.codePointAt(0)))) {
      throw new Error('Cover contains unsupported characters.');
    }
    return text;
  };
  const wrap = (value, maxWidth, fontSize = size) => {
    const text = normalize(value);
    const lines = [];
    let line = '';
    for (const { segment: c } of new Intl.Segmenter('vi', { granularity: 'grapheme' }).segment(text)) {
      if (font.widthOfTextAtSize(line + c, fontSize) > maxWidth) {
        if (!line) throw new Error('Cover does not fit on one page.');
        const space = line.lastIndexOf(' ');
        const split = space >= 0 ? space + 1 : line.length;
        lines.push(line.slice(0, split));
        line = line.slice(split);
        if (font.widthOfTextAtSize(line + c, fontSize) > maxWidth) {
          if (line) lines.push(line);
          line = '';
          if (font.widthOfTextAtSize(c, fontSize) > maxWidth) throw new Error('Cover does not fit on one page.');
        }
      }
      line += c;
    }
    lines.push(line);
    return lines;
  };
  let y = height - 38;
  const line = (text, fontSize = size, step = leading) => {
    for (const part of wrap(text, right - left, fontSize)) {
      texts.push({ text: part, x: left, y, size: fontSize });
      y -= step;
    }
  };
  // local time of the print server, taken when the job is submitted (not when paper comes out);
  // it shares the title line so it costs no table space
  const two = (n) => String(n).padStart(2, '0');
  const sent = `Ngày giờ gửi in: ${two(now.getDate())}/${two(now.getMonth() + 1)}/${now.getFullYear()} ${two(now.getHours())}:${two(now.getMinutes())}`;
  texts.push({ text: normalize(sent), x: right - font.widthOfTextAtSize(sent, size), y, size });
  line('DANH SÁCH ĐÓNG GÁY', 15, 21);
  line('Khách: ' + customer, 11, 16);
  line('Xếp theo thứ tự gửi in; mỗi tệp bắt đầu từ một tờ mới.');
  y -= 5;
  const tableRow = (cells, header = false) => {
    const wrapped = cells.map((cell, i) => (Array.isArray(cell) ? cell : [cell])
      .flatMap((part) => wrap(part, widths[i] - 2 * padding)));
    const rowHeight = Math.max(...wrapped.map((lines) => lines.length)) * leading + 2 * padding;
    let x = left;
    wrapped.forEach((lines, i) => {
      boxes.push({ x, y: y - rowHeight, width: widths[i], height: rowHeight, header });
      lines.forEach((text, n) => {
        const textWidth = font.widthOfTextAtSize(text, size);
        texts.push({ text, x: i === 1 ? x + padding : x + (widths[i] - textWidth) / 2,
          y: y - padding - size - n * leading, size });
      });
      x += widths[i];
    });
    y -= rowHeight;
  };
  tableRow(headers, true);
  for (const row of rows) tableRow(row.cells);
  y -= 16;
  const total = rows.reduce((a, r) => ({
    real: a.real + r.real, blank: a.blank + r.blank,
    billable: a.billable + r.billable, sheets: a.sheets + r.sheets,
  }), { real: 0, blank: 0, billable: 0, sheets: 0 });
  line(`Tổng: ${total.real} trang PDF + ${total.blank} mặt trắng = ${total.billable} mặt tính tiền; ${total.sheets} tờ giấy.`, 10, 15);
  line('Trang PDF/bản là số trang được in; các cột trắng, tính tiền và tờ giấy tính tất cả các bản.');
  line('Thứ tự tờ không tính tờ danh sách này. Kiểm tra chồng giấy trước khi đóng gáy.');
  if (y < 30) throw new Error('Cover does not fit on one page.');
  return { texts, boxes, rows, total, width, height };
}

export async function makeCover(customer, files, now) {
  const candidates = process.platform === 'win32'
    ? [path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'arial.ttf')]
    : process.platform === 'darwin'
      ? ['/System/Library/Fonts/Supplemental/Arial Unicode.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf']
      : ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'];
  let bytes;
  for (const candidate of candidates) {
    try { bytes = readFileSync(candidate); break; } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  if (!bytes) throw new Error('Cover font is unavailable.');
  const face = fontkit.create(bytes);
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(bytes, { subset: true });
  const layout = coverLayout(customer, files, font, face, now);
  const page = pdf.addPage([layout.width, layout.height]);
  for (const box of layout.boxes) {
    page.drawRectangle({ x: box.x, y: box.y, width: box.width, height: box.height,
      borderWidth: 0.5, borderColor: rgb(0.35, 0.35, 0.35),
      ...(box.header ? { color: rgb(0.92, 0.92, 0.92) } : {}) });
  }
  for (const text of layout.texts) page.drawText(text.text, { x: text.x, y: text.y, size: text.size, font });
  return pdf.save();
}
