// Run: node server.mjs   (PC 1: http://localhost:3000)
import { createServer } from 'node:http';
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, lstatSync, openSync, closeSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DatabaseSync } from 'node:sqlite';
import { PDFDocument } from 'pdf-lib';
import { makeCover } from './cover.mjs';
import { parsePages, printOptions } from './print-options.mjs';
const root = path.dirname(fileURLToPath(import.meta.url));
const files = path.join(root, 'uploads');
const intake = path.join(root, '.sendto-intake');
mkdirSync(files, { recursive: true });
const db = new DatabaseSync(path.join(root, 'queue.db'));
db.exec(`CREATE TABLE IF NOT EXISTS batches(id TEXT PRIMARY KEY, customer TEXT, pos REAL);
CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, batch TEXT, name TEXT, pages INT,
  orient TEXT DEFAULT 'portrait', duplex INT DEFAULT 1, status TEXT DEFAULT 'new', printer TEXT, error TEXT);
UPDATE files SET status='new' WHERE status IN ('waiting','sending');`); // nothing prints by surprise after a restart
const run = (sql, ...a) => db.prepare(sql).run(...a);
const all = (sql, ...a) => db.prepare(sql).all(...a);
// queue.db files from older versions lack these columns; old sent files keep an empty sent_at (time unknown)
const columns = all('PRAGMA table_info(files)').map((c) => c.name);
if (!columns.includes('copies')) db.exec('ALTER TABLE files ADD COLUMN copies INT DEFAULT 1');
if (!columns.includes('sent_at')) db.exec('ALTER TABLE files ADD COLUMN sent_at INT');
if (!columns.includes('page_range')) db.exec('ALTER TABLE files ADD COLUMN page_range TEXT');
db.exec('CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT)');
db.exec('CREATE TABLE IF NOT EXISTS intake_received(id TEXT PRIMARY KEY, batch TEXT NOT NULL)');
const getSetting = (key) => all('SELECT value FROM settings WHERE key=?', key)[0]?.value;
const setSetting = (key, value) => run('INSERT OR REPLACE INTO settings VALUES(?,?)', key, value);
const hiddenPrinters = () => JSON.parse(getSetting('hiddenPrinters') ?? '[]');
const pdfPath = (id) => path.join(files, id + '.pdf');
db.exec('CREATE TABLE IF NOT EXISTS covers(batch TEXT PRIMARY KEY, printer TEXT, id TEXT, status TEXT)');
for (const c of all('SELECT * FROM covers')) {
  run("UPDATE files SET error='Cover stopped. Discard the cover and print again.' WHERE id=(SELECT id FROM files WHERE batch=? AND status='new' ORDER BY rowid LIMIT 1)", c.batch);
}
for (const name of readdirSync(files)) if (/^cover-[0-9a-f-]+\.pdf$/.test(name)) rmSync(path.join(files, name), { force: true });
db.exec('DELETE FROM covers');
const preparing = new Set();
const coverFor = (batch) => all('SELECT * FROM covers WHERE batch=?', batch)[0];
function clearCover(batch) {
  const c = coverFor(batch);
  if (!c) return;
  rmSync(pdfPath(c.id), { force: true });
  run('DELETE FROM covers WHERE batch=?', batch);
}
function releaseCover(batch) {
  if (!all("SELECT 1 FROM files WHERE batch=? AND status IN ('waiting','sending')", batch).length) clearCover(batch);
}
function failCovers(printer) {
  for (const c of all('SELECT * FROM covers WHERE printer=?', printer)) {
    run("UPDATE files SET error='Cover or batch print failed. Discard the cover and print again.' WHERE id=(SELECT id FROM files WHERE batch=? AND status='new' ORDER BY rowid LIMIT 1)", c.batch);
    clearCover(c.batch);
  }
}

// REAL_PRINT=1 sends jobs to the printer (Windows, needs pdf-to-printer)
let printFile;
let sumatraPdfPath;
if (process.env.REAL_PRINT === '1') {
  const osArch = process.env.PROCESSOR_ARCHITEW6432 || process.env.PROCESSOR_ARCHITECTURE;
  const arch = osArch === 'ARM64' ? 'arm64' : osArch === 'AMD64' ? 'x64' : process.arch;
  const runtime = {
    x64: {
      name: 'SumatraPDF-prerel-64.exe',
      sha256: 'dcd3b67bd678a1c8ac4fea75c90ed00da958a205713ca8be98b9b08e9dceb3e5',
    },
    arm64: {
      name: 'SumatraPDF-prerel-arm64.exe',
      sha256: '38ae60f9db92931a37ed0e02fd8a3fe09050c0a5f3dbedbfc4f832dce068cadf',
    },
  }[arch];
  if (process.platform !== 'win32' || !runtime) {
    throw new Error('Real printing requires 64-bit Windows (x64 or ARM64).');
  }
  sumatraPdfPath = process.env.SUMATRA_PDF_PATH || path.join(root, '.print-runtime', runtime.name);
  if (!existsSync(sumatraPdfPath)) {
    throw new Error('Verified SumatraPDF is missing. Start real printing with start-real.bat.');
  }
  const hash = createHash('sha256').update(readFileSync(sumatraPdfPath)).digest('hex');
  if (hash !== runtime.sha256) {
    throw new Error('Verified SumatraPDF checksum does not match. Start real printing with start-real.bat.');
  }
  const lib = await import('pdf-to-printer');
  printFile = (lib.default ?? lib).print;
}
const sending = new Set();
const lastSent = {};
const VIRTUAL = /onenote|adobe pdf|print to pdf|xps|fax/i;

// Real printers on Windows, two demo printers elsewhere
let printers = process.platform === 'win32' ? [] : [
  { name: 'Demo printer A', status: 'Normal' },
  { name: 'Demo printer B', status: 'Offline' },
];
const PS = `[Console]::OutputEncoding=[Text.Encoding]::UTF8;
Get-Printer | ForEach-Object { [pscustomobject]@{ name=$_.Name; status="$($_.PrinterStatus)"; jobs=@(Get-PrintJob -PrinterName $_.Name -ErrorAction SilentlyContinue).Count } } | ConvertTo-Json`;
let polledAt = 0; // when the latest printer reading started
function refreshPrinters() {
  const started = Date.now();
  execFile('powershell.exe', ['-NoProfile', '-Command', PS], { timeout: 15000 }, (err, out) => {
    try {
      if (err) throw err;
      printers = [JSON.parse(out || '[]')].flat();
      polledAt = started;
    } catch (e) {
      console.error('Cannot read printers:', e.message);
      printers = [];
    }
    setTimeout(refreshPrinters, 5000);
  });
}
if (process.platform === 'win32') refreshPrinters();

const BAD = /offline|error|paperjam|paperout|paperproblem|notavailable|dooropen|notoner|userintervention|paused|outputbinfull/i;
const printerList = () => {
  const hidden = hiddenPrinters();
  return printers.filter((p) => !VIRTUAL.test(p.name))
    .map((p) => ({ name: p.name, status: p.status, available: !BAD.test(p.status), hidden: hidden.includes(p.name), jobs: p.jobs ?? 0 }));
};
const usable = (name) => printerList().some((p) => p.name === name && p.available && !p.hidden);

async function send1(f, printer) {
  sending.add(printer);
  run("UPDATE files SET status='sending', error=NULL WHERE id=?", f.id);
  // open to left: flip on the long edge for portrait, the short edge for landscape
  try {
    await printFile?.(pdfPath(f.id), printOptions(f, printer, sumatraPdfPath));
    run("UPDATE files SET status='sent', sent_at=? WHERE id=?", Date.now(), f.id);
  } catch (err) {
    console.error('Print failed.');
    run("UPDATE files SET status='new' WHERE status='waiting' AND printer=?", printer);
    run("UPDATE files SET status='new', error=? WHERE id=?", 'Print failed: ' + err.message, f.id);
    failCovers(printer);
  }
  releaseCover(f.batch);
  sending.delete(printer);
  lastSent[printer] = Date.now();
}

async function sendCover(c) {
  sending.add(c.printer);
  run("UPDATE covers SET status='sending' WHERE batch=?", c.batch);
  try {
    await printFile?.(pdfPath(c.id), { printer: c.printer, side: 'simplex', orientation: 'portrait', copies: 1 });
    run("UPDATE covers SET status='sent' WHERE batch=?", c.batch);
    releaseCover(c.batch);
  } catch {
    console.error('Cover print failed.');
    run("UPDATE files SET status='new' WHERE status='waiting' AND printer=?", c.printer);
    failCovers(c.printer);
  }
  sending.delete(c.printer);
  lastSent[c.printer] = Date.now();
}

// send one waiting file to each printer whose Windows queue is empty
setInterval(() => {
  for (const p of printerList()) {
    if (!p.available || p.hidden || p.jobs > 0 || sending.has(p.name)) continue;
    const seen = process.platform === 'win32' ? polledAt : Date.now() - 3000;
    if (seen < (lastSent[p.name] ?? 0) + 2000) continue;
    const [reserved] = all("SELECT * FROM covers WHERE printer=? AND status='sent'", p.name);
    const [f] = reserved
      ? all("SELECT * FROM files WHERE batch=? AND status='waiting' AND printer=? ORDER BY rowid LIMIT 1", reserved.batch, p.name)
      : all("SELECT f.* FROM files f JOIN batches b ON b.id=f.batch WHERE f.status='waiting' AND f.printer=? ORDER BY b.pos, f.rowid LIMIT 1", p.name);
    if (f) {
      const cover = coverFor(f.batch);
      if (cover?.status === 'waiting') sendCover(cover);
      else if (!cover || cover.status === 'sent') send1(f, p.name);
    } else if (reserved) releaseCover(reserved.batch);
  }
}, 1000);

function removeFile(id) {
  rmSync(pdfPath(id), { force: true });
  run('DELETE FROM files WHERE id=?', id);
}

// unnamed customers get a number ('#3'), which the page shows in the chosen language
const nextNumber = () => '#' + (1 + (all("SELECT MAX(CAST(substr(customer,2) AS INT)) AS n FROM batches WHERE customer GLOB '#[0-9]*'")[0].n ?? 0));
const intakeId = (id) => /^[0-9a-f]{32}$/.test(id);
function intakeFiles(id) {
  if (!intakeId(id)) throw new Error('Invalid intake bundle.');
  const dir = path.join(intake, id);
  if (!lstatSync(dir).isDirectory()) throw new Error('Invalid intake bundle.');
  const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8').replace(/^\uFEFF/, ''));
  if (!Array.isArray(manifest.files) || !manifest.files.length || manifest.files.length > 500) throw new Error('Invalid intake bundle.');
  return manifest.files.map((name, i) => {
    if (typeof name !== 'string' || !name || name.length > 255 || /[\\/\u0000-\u001f]/.test(name) || !/\.pdf$/i.test(name)) throw new Error('Invalid intake bundle.');
    const file = path.join(dir, `${i}.pdf`);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 100 * 1024 * 1024) throw new Error('Invalid intake bundle.');
    return { name, file };
  });
}
const importing = new Map();
// the helper retries with the same bundle id, which must never create a second customer
function importIntake(id) {
  if (!intakeId(id)) throw new Error('Invalid intake bundle.');
  const [received] = all('SELECT batch FROM intake_received WHERE id=?', id);
  if (received) return { id: received.batch };
  if (!importing.has(id)) importing.set(id, addBundle(id).finally(() => importing.delete(id)));
  return importing.get(id);
}
async function addBundle(id) {
  const selected = intakeFiles(id);
  const batch = randomUUID(), saved = [];
  const rows = [];
  try {
    for (const f of selected) {
      const data = readFileSync(f.file);
      let pages;
      try { pages = (await PDFDocument.load(data, { ignoreEncryption: true })).getPageCount(); }
      catch { throw new Error(f.name + ' is not a readable PDF.'); }
      const id = randomUUID();
      const fd = openSync(pdfPath(id), 'wx');
      saved.push(id);
      try { writeFileSync(fd, data); } finally { closeSync(fd); }
      rows.push({ id, name: f.name, pages });
    }
    db.exec('BEGIN');
    try {
      run('INSERT INTO batches VALUES(?,?,?)', batch, nextNumber(), Date.now());
      for (const f of rows) run("INSERT INTO files(id,batch,name,pages,orient,duplex) VALUES(?,?,?,?,'portrait',1)", f.id, batch, f.name, f.pages);
      run('INSERT INTO intake_received VALUES(?,?)', id, batch);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  } catch (e) {
    for (const f of saved) rmSync(pdfPath(f), { force: true });
    throw e;
  }
  try { rmSync(path.join(intake, id), { recursive: true }); }
  catch (e) { console.error('Cannot remove imported Send to copy:', e.message); }
  return { id: batch };
}

// `seen` holds the ranges the page showed, so a selection that failed to save never prints
function checkPages(rows, seen) {
  for (const f of rows) {
    if (!parsePages(f.page_range, f.pages)) throw new Error('Invalid page range.');
    if (seen && (seen[f.id] ?? '') !== (f.page_range ?? '')) throw new Error('Page selection changed.');
  }
}

async function act({ action, id, printer, orient, duplex, copies, range, ranges, hidden, cover }) {
  if (['print', 'printAll', 'defaultPrinter'].includes(action) && !usable(printer)) {
    throw new Error('That printer is not available.');
  }
  const edge = (fn) => all(`SELECT ${fn}(pos) AS v FROM batches`)[0].v;
  const file = ['print', 'set', 'removeFile'].includes(action) ? all('SELECT batch FROM files WHERE id=?', id)[0] : null;
  const batch = file?.batch ?? (['printAll', 'stop', 'again', 'removeBatch'].includes(action) ? id : null);
  if (batch && (preparing.has(batch) || coverFor(batch)) && action !== 'stop') throw new Error('Batch cover is already in progress.');
  if (action === 'stop' && preparing.has(batch)) throw new Error('Batch cover is already in progress.');
  if (action === 'print') checkPages(all("SELECT * FROM files WHERE id=? AND status IN ('new','sent')", id), ranges);
  if (action === 'printAll') checkPages(all("SELECT * FROM files WHERE batch=? AND status='new'", id), ranges);
  if (action === 'print') run("UPDATE files SET status='waiting', printer=?, error=NULL WHERE id=? AND status IN ('new','sent')", printer, id);
  else if (action === 'printAll') {
    if (cover) {
      if (all("SELECT 1 FROM files WHERE batch=? AND status IN ('waiting','sending')", id).length) throw new Error('Stop or finish the batch before adding a cover.');
      const [b] = all('SELECT * FROM batches WHERE id=?', id);
      const selected = all("SELECT * FROM files WHERE batch=? AND status='new' ORDER BY rowid", id);
      if (!b || !selected.length) throw new Error('No new files to print.');
      preparing.add(id);
      let coverId, transaction = false;
      try {
        const data = await makeCover(b.customer, selected);
        coverId = 'cover-' + randomUUID();
        writeFileSync(pdfPath(coverId), data);
        db.exec('BEGIN');
        transaction = true;
        run('INSERT INTO covers VALUES(?,?,?,?)', id, printer, coverId, 'waiting');
        run("UPDATE files SET status='waiting', printer=?, error=NULL WHERE batch=? AND status='new'", printer, id);
        db.exec('COMMIT');
        transaction = false;
      } catch (e) {
        if (transaction) db.exec('ROLLBACK');
        if (coverId) rmSync(pdfPath(coverId), { force: true });
        throw e;
      } finally { preparing.delete(id); }
    } else run("UPDATE files SET status='waiting', printer=?, error=NULL WHERE batch=? AND status='new'", printer, id);
  }
  else if (action === 'stop') {
    run("UPDATE files SET status='new' WHERE batch=? AND status='waiting'", id);
    if (coverFor(id)) run("UPDATE files SET error='Cover stopped. Discard the cover and print again.' WHERE id=(SELECT id FROM files WHERE batch=? AND status='new' ORDER BY rowid LIMIT 1)", id);
    if (coverFor(id)?.status !== 'sending') releaseCover(id);
  }
  else if (action === 'again') run("UPDATE files SET status='new' WHERE batch=? AND status='sent'", id);
  else if (action === 'set') {
    const [f] = all("SELECT * FROM files WHERE id=? AND status='new'", id);
    if (!f) return;
    // a request without `range` keeps the saved selection
    const selection = parsePages(range ?? f.page_range, f.pages);
    if (!selection) throw new Error('Invalid page range.');
    run('UPDATE files SET orient=?, duplex=?, copies=?, page_range=? WHERE id=?', orient === 'landscape' ? 'landscape' : 'portrait', duplex ? 1 : 0, Math.min(Math.max(Math.trunc(copies) || 1, 1), 999), selection.range || null, id);
  }
  else if (action === 'urgent') run('UPDATE batches SET pos=? WHERE id=?', edge('min') - 1, id);
  else if (action === 'later') run('UPDATE batches SET pos=? WHERE id=?', edge('max') + 1, id);
  else if (action === 'defaultPrinter') setSetting('defaultPrinter', printer);
  else if (action === 'hidePrinter') {
    const others = hiddenPrinters().filter((n) => n !== printer);
    setSetting('hiddenPrinters', JSON.stringify(hidden ? [...others, String(printer)] : others));
  }
  else if (action === 'removeFile') removeFile(id);
  else if (action === 'removeBatch') {
    for (const f of all('SELECT id FROM files WHERE batch=?', id)) removeFile(f.id);
    run('DELETE FROM batches WHERE id=?', id);
  }
}

async function body(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    if ((size += c.length) > limit) throw new Error('File is too large (max 100 MB).');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

createServer(async (req, res) => {
  const send = (code, data, type = 'application/json') =>
    res.writeHead(code, { 'content-type': type }).end(type === 'application/json' ? JSON.stringify(data) : data);
  try {
    const url = new URL(req.url, 'http://x');
    // only the browser on PC 1, opened as localhost, may manage printing
    const admin = /^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress)
      && /^(localhost|127\.0\.0\.1)(:|$)/.test(req.headers.host ?? '');
    if (req.method === 'GET') {
      if (url.pathname === '/') return send(200, readFileSync(path.join(root, 'index.html')), 'text/html; charset=utf-8');
      if (url.pathname === '/state') {
        const rows = all('SELECT * FROM files ORDER BY rowid');
        const batches = all('SELECT * FROM batches ORDER BY pos').map((b) => ({ ...b, cover: coverFor(b.id)?.status ?? null, files: rows.filter((f) => f.batch === b.id) }));
        return send(200, { admin, real: Boolean(printFile), batches, printers: printerList(), defaultPrinter: getSetting('defaultPrinter') ?? null });
      }
      const [f] = all('SELECT id FROM files WHERE id=?', url.pathname.slice(6));
      if (admin && f) return send(200, readFileSync(pdfPath(f.id)), 'application/pdf');
      return send(404, { error: 'Not found' });
    }
    if (!req.headers['x-app']) return send(403, { error: 'Forbidden' });
    if (url.pathname === '/intake' && admin) {
      return send(200, await importIntake(JSON.parse(await body(req, 10000)).id));
    }
    if (url.pathname === '/batch') {
      const id = randomUUID();
      const customer = (url.searchParams.get('customer') ?? '').trim().slice(0, 80) || nextNumber();
      run('INSERT INTO batches VALUES(?,?,?)', id, customer, Date.now());
      return send(200, { id });
    }
    if (url.pathname === '/upload') {
      const name = url.searchParams.get('name') ?? '';
      const batch = url.searchParams.get('batch');
      if (!all('SELECT 1 FROM batches WHERE id=?', batch).length) throw new Error('Batch not found.');
      if (preparing.has(batch) || coverFor(batch)) throw new Error('Batch cover is already in progress.');
      const data = await body(req, 100 * 1024 * 1024);
      let pages;
      try { pages = (await PDFDocument.load(data, { ignoreEncryption: true })).getPageCount(); }
      catch { throw new Error(name + ' is not a readable PDF.'); }
      if (preparing.has(batch) || coverFor(batch)) throw new Error('Batch cover is already in progress.');
      const id = randomUUID();
      writeFileSync(pdfPath(id), data);
      run("INSERT INTO files(id,batch,name,pages,orient,duplex) VALUES(?,?,?,?,'portrait',1)", id, batch, name, pages);
      return send(200, { id });
    }
    if (url.pathname === '/action' && admin) {
      await act(JSON.parse(await body(req, 10000)));
      return send(200, {});
    }
    send(403, { error: 'Only PC 1 can do this.' });
  } catch (err) {
    send(400, { error: err.message });
  }
}).listen(Number(process.env.PORT || 3000), '0.0.0.0', () => {
  console.log(printFile ? 'REAL printing is ON' : 'Print is SIMULATED');
  console.log('PC 1: http://localhost:3000');
  for (const n of Object.values(networkInterfaces()).flat()) {
    if (n.family === 'IPv4' && !n.internal) console.log(`PC 2: http://${n.address}:3000`);
  }
});
