import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, copyFileSync, symlinkSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { DatabaseSync } from 'node:sqlite';
import { coverRows, coverLayout, makeCover } from '../cover.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('Vietnamese table accounts for each file and copy', async () => {
  const files = [
    { name: 'Tài liệu.pdf', pages: 11, copies: 2, duplex: 1, orient: 'landscape' },
    { name: 'Chẵn.pdf', pages: 4, copies: 3, duplex: 1, orient: 'portrait' },
    { name: 'Một mặt.pdf', pages: 3, copies: 2, duplex: 0, orient: 'portrait' },
  ];
  const rows = coverRows(files);
  assert.deepEqual(rows.map((r) => [r.real, r.blank, r.billable, r.sheets]), [
    [22, 2, 24, 12], [12, 0, 12, 6], [6, 0, 6, 6],
  ]);
  assert.deepEqual(rows[0].cells, ['1', 'Tài liệu.pdf', '11', '2', '6', '12', '2', 'Ngang', '2 mặt']);
  assert.deepEqual(rows[1].cells.slice(2), ['4', '3', '2', '6', '0', 'Dọc', '2 mặt']);
  assert.deepEqual(rows[2].cells.slice(2), ['3', '2', '3', '6', '0', 'Dọc', '1 mặt']);
  const cover = await PDFDocument.load(await makeCover('Nguyễn Văn A', files));
  assert.equal(cover.getPageCount(), 1);
});

test('the stapling list counts and names only the selected pages', () => {
  const f = { name: 'Chọn.pdf', pages: 11, copies: 2, duplex: 1, orient: 'portrait' };
  const [odd, even, one] = coverRows([
    { ...f, page_range: '1,3-4' }, { ...f, page_range: '2-3' }, { ...f, page_range: '1,3-4', duplex: 0 },
  ]);
  assert.deepEqual([odd.real, odd.blank, odd.billable, odd.sheets, odd.cells[2], odd.cells[4], odd.cells[5]], [6, 2, 8, 4, '3', '2', '4']);
  assert.deepEqual([even.real, even.blank, even.billable, even.sheets, even.cells[4], even.cells[5]], [4, 0, 4, 2, '1', '2']);
  assert.deepEqual([one.real, one.blank, one.sheets, one.cells[4]], [6, 0, 6, '3']);
  assert.deepEqual(odd.cells[1], ['Chọn.pdf', 'Chỉ in trang: 1, 3-4']);
  assert.throws(() => coverRows([{ ...f, page_range: '12' }]), /Invalid page range/);
});

test('the guide shows the local print submission time below the customer', async () => {
  const font = { widthOfTextAtSize: (text, size) => [...text].length * size * 0.5 };
  const face = { hasGlyphForCodePoint: () => true };
  const files = [{ name: 'Tài liệu.pdf', pages: 2, copies: 1, duplex: 1, orient: 'portrait' }];
  const sent = new Date(2026, 0, 5, 9, 7);
  const { texts, width } = coverLayout('Nguyễn Văn A', files, font, face, sent);
  const stamp = texts.find((t) => t.text === 'Ngày giờ gửi in: 05/01/2026 09:07');
  const customer = texts.find((t) => t.text === 'Khách: Nguyễn Văn A');
  assert(stamp.y < customer.y);
  assert.equal(stamp.x, customer.x);
  assert(!texts.some((t) => /DANH SÁCH ĐÓNG GÁY|Xếp theo thứ tự gửi in/.test(t.text)));
  assert(stamp.x + font.widthOfTextAtSize(stamp.text, stamp.size) <= width - 30);
  assert.equal((await PDFDocument.load(await makeCover('Nguyễn Văn A', files, sent))).getPageCount(), 1);
});

test('table wraps full names without overlap and rejects overflow', async () => {
  const font = { widthOfTextAtSize: (text, size) => [...text].length * size * 0.5 };
  const face = { hasGlyphForCodePoint: () => true };
  const name = 'Tài liệu tiếng Việt ' + 'rất dài '.repeat(15) + 'cuối.pdf';
  const files = [{ name, pages: 11, copies: 1, duplex: 1, orient: 'landscape' }];
  const layout = coverLayout('Nguyễn Văn A', files, font, face);
  assert.deepEqual(layout.boxes.filter((b) => b.header).length, 9);
  const header = layout.texts.filter((t) => t.y < layout.boxes[0].y + layout.boxes[0].height && t.y > layout.boxes[0].y).map((t) => t.text);
  assert.deepEqual(header, ['Số', 'TT', 'Tên tệp', 'Trang', 'PDF', '/ bản', 'Số', 'bản', 'Tờ giấy', '/ bản', 'Tờ', 'giấy', 'Mặt', 'trắng', 'Hướng', 'In']);
  const cell = layout.boxes[10];
  const nameLines = layout.texts.filter((t) => t.x === cell.x + 4 && t.y > cell.y && t.y < cell.y + cell.height);
  assert(nameLines.length > 1);
  assert.equal(nameLines.map((t) => t.text).join(''), name);
  assert(nameLines.every((t) => t.y >= cell.y + 4 && t.x + font.widthOfTextAtSize(t.text, t.size) <= cell.x + cell.width - 4));
  assert(nameLines.every((t, i) => i === 0 || nameLines[i - 1].y - t.y >= 12.5));
  assert.equal((await PDFDocument.load(await makeCover('Nguyễn Văn A', files))).getPageCount(), 1);
  await assert.rejects(makeCover('A', Array.from({ length: 60 }, () => files[0])), /does not fit/);
  assert.equal((await PDFDocument.load(await makeCover('A', [{ ...files[0], copies: 999 }]))).getPageCount(), 1);
  await assert.rejects(makeCover('A', [{ ...files[0], name: 'dài'.repeat(2000) }]), /does not fit/);
  await assert.rejects(makeCover('A', [{ ...files[0], name: 'bad\nname.pdf' }]), /unsupported characters/);
  await assert.rejects(makeCover('A', [{ ...files[0], pages: 0 }]), /empty PDF/);
});

test('guide shows physical sheets per copy and totals document sheets inside the table', () => {
  const font = { widthOfTextAtSize: (text, size) => [...text].length * size * 0.5 };
  const face = { hasGlyphForCodePoint: () => true };
  const file = { name: 'Mẫu.pdf', pages: 11, copies: 2, duplex: 1, orient: 'portrait' };
  const layout = (files) => coverLayout('Khách mẫu', files, font, face);
  const checkTotal = (guide, expected) => {
    const cells = guide.boxes.slice(-9);
    const inside = (t, cell) => t.x >= cell.x && t.x < cell.x + cell.width && t.y > cell.y && t.y < cell.y + cell.height;
    assert(guide.texts.some((t) => t.text === 'Tổng tờ tài liệu' && inside(t, cells[1])));
    assert(guide.texts.some((t) => t.text === '(không tính tờ này)' && inside(t, cells[1])));
    assert(guide.texts.some((t) => t.text === String(expected) && inside(t, cells[5])));
    assert(!guide.texts.some((t) => t.y < cells[0].y));
    assert(!guide.texts.some((t) => /^(Tổng:|Tiền in:)/.test(t.text)));
  };
  const odd = layout([file]);
  assert.equal(odd.rows[0].cells[4], '6');
  assert.equal(odd.rows[0].cells[5], '12');
  assert(!odd.texts.some((t) => /Bản [12]:/.test(t.text)));
  checkTotal(odd, 12);
  const mixed = layout([file, { ...file, page_range: '2-3', copies: 3 }, { ...file, duplex: 0, page_range: '1,3-4', copies: 2 }]);
  assert.equal(mixed.total.sheets, 21);
  checkTotal(mixed, 21);
});

test('server creates the full schema in a clean runtime directory', { timeout: 30000 }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'print-queue-schema-'));
  for (const f of ['server.mjs', 'cover.mjs', 'print-options.mjs', 'index.html']) copyFileSync(path.join(root, f), path.join(dir, f));
  mkdirSync(path.join(dir, 'node_modules'));
  for (const pkg of ['pdf-lib', '@pdf-lib']) symlinkSync(path.join(root, 'node_modules', pkg), path.join(dir, 'node_modules', pkg), 'dir');
  const port = await new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
  const proc = spawn(process.execPath, ['server.mjs'], {
    cwd: dir,
    env: { ...process.env, PORT: String(port), REAL_PRINT: '0' },
    stdio: 'ignore',
  });
  t.after(async () => {
    if (proc.exitCode === null) {
      const exited = new Promise((resolve) => proc.once('exit', resolve));
      proc.kill('SIGTERM');
      await exited;
    }
    rmSync(dir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  let state;
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    try {
      const response = await fetch(base + '/state');
      if (response.ok) {
        state = await response.json();
        break;
      }
    } catch {}
    await delay(100);
  }
  assert.deepEqual(state?.batches, []);
  assert(existsSync(path.join(dir, 'uploads')));

  const db = new DatabaseSync(path.join(dir, 'queue.db'));
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all().map((row) => row.name);
  assert.deepEqual(tables, ['batches', 'covers', 'files', 'intake_received', 'settings']);
  const columns = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
  assert.deepEqual(columns('batches'), ['id', 'customer', 'pos']);
  assert.deepEqual(columns('covers'), ['batch', 'printer', 'id', 'status']);
  assert.deepEqual(columns('files'), [
    'id', 'batch', 'name', 'pages', 'orient', 'duplex', 'status', 'printer', 'error', 'copies', 'sent_at', 'page_range',
  ]);
  assert.deepEqual(columns('settings'), ['key', 'value']);
  db.close();
});

test('covered batches dispatch first, isolate printers, stop, retry and restart', { timeout: 60000 }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'print-queue-cover-'));
  for (const f of ['server.mjs', 'cover.mjs', 'print-options.mjs', 'index.html']) copyFileSync(path.join(root, f), path.join(dir, f));
  const legacy = new DatabaseSync(path.join(dir, 'queue.db'));
  legacy.exec(`CREATE TABLE batches(id TEXT PRIMARY KEY, customer TEXT, pos REAL);
    CREATE TABLE files(id TEXT PRIMARY KEY, batch TEXT, name TEXT, pages INT,
      orient TEXT DEFAULT 'portrait', duplex INT DEFAULT 0, status TEXT DEFAULT 'new', printer TEXT, error TEXT);
    INSERT INTO batches VALUES('legacy-batch','Synthetic legacy',0);
    INSERT INTO files(id,batch,name,pages,orient,duplex) VALUES('legacy-file','legacy-batch','old.pdf',1,'landscape',0);`);
  legacy.close();
  // Exercise two printers and shorten only the simulated printer polling cooldown.
  let server = readFileSync(path.join(dir, 'server.mjs'), 'utf8');
  const printStart = server.indexOf('let printFile;');
  const printEnd = server.indexOf('const sending = new Set();', printStart);
  assert(printStart !== -1 && printEnd !== -1);
  server = server.slice(0, printStart) + `let printFile;
let sumatraPdfPath;
if (process.env.REAL_PRINT === '1') {
  const lib = await import('pdf-to-printer');
  printFile = (lib.default ?? lib).print;
}
` + server.slice(printEnd);
  server = server
    .replace("{ name: 'Demo printer B', status: 'Offline' }", "{ name: 'Demo printer B', status: 'Normal' }")
    .replace('Date.now() - 3000', 'Date.now() - 100')
    .replace(' + 2000) continue;', ' + 50) continue;');
  writeFileSync(path.join(dir, 'server.mjs'), server);
  mkdirSync(path.join(dir, 'node_modules', 'pdf-to-printer'), { recursive: true });
  for (const pkg of ['pdf-lib', '@pdf-lib']) symlinkSync(path.join(root, 'node_modules', pkg), path.join(dir, 'node_modules', pkg), 'dir');
  writeFileSync(path.join(dir, 'node_modules/pdf-to-printer/package.json'), '{"type":"module","exports":"./index.mjs"}');
  writeFileSync(path.join(dir, 'node_modules/pdf-to-printer/index.mjs'), `
import { appendFileSync, existsSync, unlinkSync, readFileSync } from 'node:fs';
import path from 'node:path';
export async function print(file, options) {
  const id = path.basename(file);
  appendFileSync(process.env.TEST_LOG, JSON.stringify({ id, ...options }) + '\\n');
  if (id.startsWith('cover-')) {
    await new Promise((resolve) => setTimeout(resolve, 600));
  }
  if (existsSync(process.env.TEST_FAIL) && readFileSync(process.env.TEST_FAIL, 'utf8') === (id.startsWith('cover-') ? 'cover' : 'document')) {
    unlinkSync(process.env.TEST_FAIL);
    throw new Error('mock failure');
  }
}
`);
  const port = await new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
  const log = path.join(dir, 'calls.jsonl'), fail = path.join(dir, 'fail');
  let proc;
  const start = (real = true) => {
    proc = spawn(process.execPath, ['server.mjs'], { cwd: dir, env: { ...process.env, PORT: String(port), REAL_PRINT: real ? '1' : '0', TEST_LOG: log, TEST_FAIL: fail }, stdio: 'ignore' });
  };
  const stop = async () => {
    if (proc && proc.exitCode === null) {
      const exited = new Promise((resolve) => proc.once('exit', resolve));
      proc.kill('SIGTERM');
      await exited;
    }
  };
  t.after(async () => { await stop(); rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${port}`;
  const state = async () => (await fetch(base + '/state')).json();
  const wait = async (fn, timeout = 12000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try { const result = await fn(); if (result) return result; } catch {}
      await delay(100);
    }
    throw new Error('Timed out waiting for synthetic queue');
  };
  const post = async (url, data = '') => {
    const res = await fetch(base + url, { method: 'POST', headers: { 'x-app': '1' }, body: data });
    const json = await res.json();
    return { status: res.status, ...json };
  };
  const action = (data) => post('/action', JSON.stringify(data));
  const batch = async (name) => (await post('/batch?customer=' + encodeURIComponent(name))).id;
  const upload = async (id, name, pages) => {
    const pdf = await PDFDocument.create();
    for (let i = 0; i < pages; i++) pdf.addPage();
    return (await post('/upload?batch=' + id + '&name=' + encodeURIComponent(name), await pdf.save())).id;
  };
  const calls = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : [];
  const getBatch = async (id) => (await state()).batches.find((b) => b.id === id);
  start();
  await wait(state);
  const migrated = new DatabaseSync(path.join(dir, 'queue.db'));
  const migratedColumns = migrated.prepare('PRAGMA table_info(files)').all().map((row) => row.name);
  assert(migratedColumns.includes('copies'));
  assert(migratedColumns.includes('sent_at'));
  assert.deepEqual(
    migrated.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('settings','covers') ORDER BY name")
      .all().map((row) => row.name),
    ['covers', 'settings'],
  );
  migrated.close();
  const old = (await getBatch('legacy-batch')).files[0];
  assert.equal(old.orient, 'landscape');
  assert.equal(old.duplex, 0);
  const tooLarge = await batch('Synthetic overflow');
  await upload(tooLarge, 'd'.repeat(3000) + '.pdf', 1);
  const beforeOverflow = calls().length;
  const rejected = await action({ action: 'printAll', id: tooLarge, printer: 'Demo printer A', cover: true });
  assert.equal(rejected.status, 400);
  assert.match(rejected.error, /does not fit on one page/);
  assert.equal((await getBatch(tooLarge)).files[0].status, 'new');
  assert.equal(calls().length, beforeOverflow);
  await action({ action: 'hidePrinter', printer: 'Demo printer A', hidden: true });
  assert.equal((await action({ action: 'printAll', id: 'legacy-batch', printer: 'Demo printer A' })).status, 400);
  assert.equal((await getBatch('legacy-batch')).files[0].status, 'new');
  await action({ action: 'hidePrinter', printer: 'Demo printer A', hidden: false });
  const a = await batch('Nguyễn Test'), b = await batch('Synthetic B'), c = await batch('Synthetic C');
  const f1 = await upload(a, 'Một.pdf', 3), f2 = await upload(a, 'Two.pdf', 4);
  const other = await upload(b, 'Other.pdf', 1);
  const later = await upload(c, 'Later.pdf', 1);
  const fresh = (await getBatch(a)).files.find((f) => f.id === f2);
  assert.equal(fresh.orient, 'portrait');
  assert.equal(fresh.duplex, 1);
  await action({ action: 'set', id: f2, copies: 1, duplex: 0, orient: 'portrait' });
  assert.equal((await getBatch(a)).files.find((f) => f.id === f2).duplex, 0);
  await action({ action: 'set', id: f1, copies: 2, duplex: 1, orient: 'landscape' });
  assert.equal((await action({ action: 'printAll', id: a, printer: 'Demo printer A', cover: true })).status, 200);
  assert.equal((await action({ action: 'printAll', id: a, printer: 'Demo printer A', cover: true })).status, 400);
  assert.equal((await action({ action: 'removeFile', id: f1 })).status, 400);
  await action({ action: 'printAll', id: b, printer: 'Demo printer B' });
  await wait(async () => (await getBatch(a)).cover === 'sending');
  await action({ action: 'urgent', id: c });
  await action({ action: 'printAll', id: c, printer: 'Demo printer A' });
  await wait(async () => (await getBatch(a)).files.every((f) => f.status === 'sent') && (await getBatch(b)).files[0].status === 'sent' && (await getBatch(c)).files[0].status === 'sent');
  const first = calls();
  const aCalls = first.filter((c) => c.printer === 'Demo printer A');
  assert.deepEqual(aCalls.map((c) => c.id.startsWith('cover-') ? 'cover' : c.id), ['cover', f1 + '.pdf', f2 + '.pdf', later + '.pdf']);
  assert.equal(aCalls[0].side, 'simplex');
  assert.equal(aCalls[0].copies, 1);
  assert.equal(aCalls[1].side, 'duplexshort');
  assert.equal(aCalls[1].copies, 2);
  assert.equal(aCalls[1].orientation, 'landscape');
  assert.equal(aCalls[1].scale, 'fit');
  assert.equal(aCalls[2].side, 'simplex');
  assert.equal(aCalls[3].side, 'duplexlong');
  assert(first.some((c) => c.id === other + '.pdf'));
  assert(!readFileSync(log, 'utf8').includes('Nguyễn'));

  await action({ action: 'again', id: a });
  writeFileSync(fail, 'cover');
  const before = calls().length;
  await action({ action: 'printAll', id: a, printer: 'Demo printer A', cover: true });
  await wait(async () => (await getBatch(a)).files.some((f) => f.error));
  assert.equal(calls().length, before + 1);
  assert((await getBatch(a)).files.every((f) => f.status === 'new'));
  await action({ action: 'printAll', id: a, printer: 'Demo printer A', cover: true });
  await wait(async () => (await getBatch(a)).files.every((f) => f.status === 'sent'));

  await action({ action: 'again', id: a });
  writeFileSync(fail, 'document');
  const beforeDocumentFailure = calls().length;
  await action({ action: 'printAll', id: a, printer: 'Demo printer A', cover: true });
  await wait(async () => (await getBatch(a)).files.some((f) => f.error));
  assert.equal(calls().length, beforeDocumentFailure + 2);
  assert((await getBatch(a)).files.every((f) => f.status === 'new'));
  await action({ action: 'printAll', id: a, printer: 'Demo printer A', cover: true });
  await wait(async () => (await getBatch(a)).files.every((f) => f.status === 'sent'));

  await action({ action: 'again', id: a });
  const beforeStop = calls().length;
  await action({ action: 'printAll', id: a, printer: 'Demo printer A', cover: true });
  await wait(async () => (await getBatch(a)).cover === 'sending');
  await action({ action: 'stop', id: a });
  await wait(async () => !(await getBatch(a)).cover);
  assert((await getBatch(a)).files.every((f) => f.status === 'new'));
  assert((await getBatch(a)).files.some((f) => f.error));
  assert.equal(calls().length, beforeStop + 1);

  await action({ action: 'again', id: a });
  // page ranges: validated, saved, printed, frozen once queued, and kept across a restart
  const ranged = await batch('Synthetic ranges');
  const r = await upload(ranged, 'range.pdf', 11);
  const rangedFile = async () => (await getBatch(ranged)).files[0];
  const set = (range, extra) => action({ action: 'set', id: r, copies: 2, duplex: 1, orient: 'portrait', range, ...extra });
  assert.equal((await rangedFile()).page_range, null);
  assert.equal((await set('2-3')).status, 200);
  for (const bad of ['12', '3-2', '3,1', '2,2', 'x']) {
    const res = await set(bad, { copies: 9 });
    assert.equal(res.status, 400);
    assert.match(res.error, /Invalid page range/);
  }
  assert.equal((await rangedFile()).page_range, '2-3');
  assert.equal((await rangedFile()).copies, 2);
  await set(undefined); // a request without a range keeps it
  assert.equal((await rangedFile()).page_range, '2-3');
  const beforeStale = calls().length;
  const stale = await action({ action: 'printAll', id: ranged, printer: 'Demo printer A', ranges: { [r]: '1' } });
  assert.match(stale.error, /Page selection changed/);
  assert.equal((await rangedFile()).status, 'new');
  const tamper = (value) => { const db = new DatabaseSync(path.join(dir, 'queue.db')); db.prepare('UPDATE files SET page_range=? WHERE id=?').run(value, r); db.close(); };
  tamper('99');
  for (const data of [{ action: 'print', id: r }, { action: 'printAll', id: ranged }, { action: 'printAll', id: ranged, cover: true }]) {
    assert.match((await action({ ...data, printer: 'Demo printer A' })).error, /Invalid page range/);
  }
  assert.equal((await rangedFile()).status, 'new');
  assert.equal(calls().length, beforeStale);
  tamper('2-3');
  assert.equal((await action({ action: 'printAll', id: ranged, printer: 'Demo printer A', cover: true, ranges: { [r]: '2-3' } })).status, 200);
  await set('1');
  await action({ action: 'set', id: r, copies: 1, duplex: 0, orient: 'portrait', range: '' });
  await wait(async () => (await rangedFile()).status === 'sent');
  const sent = calls().slice(beforeStale);
  assert(!('pages' in sent[0]));
  assert.deepEqual([sent[1].pages, sent[1].copies, sent[1].side], ['2-3', 2, 'duplexlong']);
  await set('1'); // already sent: nothing changes
  assert.equal((await rangedFile()).page_range, '2-3');

  await action({ action: 'printAll', id: a, printer: 'Demo printer A', cover: true });
  await stop();
  start();
  await wait(state);
  const restarted = await getBatch(a);
  assert.equal(restarted.cover, null);
  assert(restarted.files.every((f) => f.status === 'new'));
  assert(restarted.files.some((f) => f.error));
  assert.equal(restarted.files.find((f) => f.id === f2).duplex, 0);
  assert.equal((await getBatch('legacy-batch')).files[0].duplex, 0);
  assert.equal((await getBatch('legacy-batch')).files[0].page_range, null);
  assert.equal((await getBatch(ranged)).files[0].page_range, '2-3');
  await stop();
  start(false);
  await wait(state);
  const d = await batch('Synthetic simulation');
  await upload(d, 'test.pdf', 2);
  const beforeSimulation = calls().length;
  assert.equal((await action({ action: 'printAll', id: d, printer: 'Demo printer A', cover: true })).status, 200);
  await wait(async () => (await getBatch(d)).files[0].status === 'sent');
  assert.equal(calls().length, beforeSimulation);
});
