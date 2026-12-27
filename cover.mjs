import { readFileSync } from 'node:fs';
import path from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument } from 'pdf-lib';

export function coverLines(customer, files) {
  if (files.some((f) => !Number.isSafeInteger(f.pages) || f.pages < 1)) throw new Error('Cover cannot list an empty PDF.');
  const lines = [
    'DANH SÁCH ĐÓNG GÁY / STAPLING LIST',
    'Khách / Customer: ' + customer,
    'Theo thứ tự gửi in / In print order:',
  ];
  let sheet = 1;
  files.forEach((f, i) => {
    const perCopy = f.duplex ? Math.ceil(f.pages / 2) : f.pages;
    const sheets = perCopy * f.copies;
    lines.push(`${i + 1}. ${f.name}`,
      `   ${f.pages} pages x ${f.copies} copies; ${f.duplex ? '2-sided' : '1-sided'}; ${perCopy} sheets/copy; ${sheets} sheets total`,
      `   Sheets ${sheet}-${sheet + sheets - 1}${f.duplex && f.pages % 2 ? '; 1 blank back per copy' : ''}`);
    sheet += sheets;
  });
  lines.push('Số tờ trên không tính tờ danh sách / Sheet numbers exclude this list.');
  return lines;
}

export async function makeCover(customer, files) {
  const lines = coverLines(customer, files);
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
  const page = pdf.addPage([595.28, 841.89]);
  const size = 11, leading = 15, left = 36, width = page.getWidth() - 72;
  let y = page.getHeight() - 40;
  const line = (text) => {
    if (/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(text)
      || [...text].some((c) => !face.hasGlyphForCodePoint(c.codePointAt(0)))) {
      throw new Error('Cover contains unsupported characters.');
    }
    let part = '';
    for (const c of text) {
      if (font.widthOfTextAtSize(part + c, size) > width) {
        if (!part) throw new Error('Cover contains unsupported characters.');
        if (y < 40) throw new Error('Cover does not fit on one page.');
        page.drawText(part, { x: left, y, size, font });
        y -= leading;
        part = '';
      }
      part += c;
    }
    if (y < 40) throw new Error('Cover does not fit on one page.');
    page.drawText(part, { x: left, y, size, font });
    y -= leading;
  };
  lines.forEach(line);
  return pdf.save();
}
