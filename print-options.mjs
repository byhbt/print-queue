// '' means every page. SumatraPDF clamps pages past the end and prints ranges exactly as written,
// so only in-bounds, increasing, non-overlapping ranges are accepted. Returns null otherwise.
export function parsePages(text, pages) {
  const input = String(text ?? '').trim().replace(/\s*([,-])\s*/g, '$1');
  if (!input) return { range: '', count: pages };
  const parts = [];
  let last = 0, count = 0;
  for (const part of input.split(',')) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    const from = Number(m?.[1]), to = Number(m?.[2] ?? m?.[1]);
    if (!m || from <= last || to < from || to > pages) return null;
    parts.push(m[2] ? from + '-' + to : String(from));
    count += to - from + 1;
    last = to;
  }
  return { range: parts.join(','), count };
}

export function printOptions(f, printer, sumatraPdfPath) {
  const orientation = f.orient === 'landscape' ? 'landscape' : 'portrait';
  const selection = parsePages(f.page_range, f.pages);
  if (!selection) throw new Error('Invalid page range.');
  return {
    printer,
    ...(selection.range && { pages: selection.range }),
    side: !f.duplex ? 'simplex' : orientation === 'landscape' ? 'duplexshort' : 'duplexlong',
    orientation,
    scale: 'fit',
    copies: f.copies,
    sumatraPdfPath,
  };
}
