import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, symlinkSync, rmSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('Send to bundles are imported atomically, once, as a pending customer', { timeout: 30000 }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'print-queue-intake-'));
  for (const f of ['server.mjs', 'cover.mjs', 'print-options.mjs', 'index.html']) copyFileSync(path.join(root, f), path.join(dir, f));
  mkdirSync(path.join(dir, 'node_modules'));
  for (const pkg of ['pdf-lib', '@pdf-lib']) symlinkSync(path.join(root, 'node_modules', pkg), path.join(dir, 'node_modules', pkg), 'dir');
  const port = await new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
  const proc = spawn(process.execPath, ['server.mjs'], { cwd: dir, env: { ...process.env, PORT: String(port), REAL_PRINT: '0' }, stdio: 'ignore' });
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
  for (let i = 0; i < 100; i++) {
    try { state = await (await fetch(base + '/state')).json(); break; } catch { await delay(100); }
  }
  assert(state?.admin);
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const data = await pdf.save();
  const id = 'a'.repeat(32), bad = 'b'.repeat(32);
  const bundle = (id, names, contents) => {
    const folder = path.join(dir, '.sendto-intake', id);
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify({ files: names }));
    contents.forEach((value, i) => writeFileSync(path.join(folder, `${i}.pdf`), value));
  };
  bundle(id, ['Một.pdf', 'Hai.pdf'], [data, data]);
  bundle(bad, ['Hợp lệ.pdf', 'Hỏng.pdf'], [data, Buffer.from('not pdf')]);
  const getState = async () => (await fetch(base + '/state')).json();
  const remoteHost = (method, endpoint) => new Promise((resolve, reject) => {
    const req = request(base + endpoint, { method, headers: { host: 'shop.example', 'x-app': '1' } }, (res) => {
      let data = '';
      res.on('data', (part) => { data += part; });
      res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(data) }));
    });
    req.on('error', reject);
    req.end('{}');
  });
  const accept = async (bundleId) => {
    const response = await fetch(base + '/intake', { method: 'POST', headers: { 'x-app': '1' }, body: JSON.stringify({ id: bundleId }) });
    return { status: response.status, ...(await response.json()) };
  };
  assert.deepEqual((await getState()).batches, []);
  assert.equal((await fetch(base + '/intake', { method: 'POST', body: '{}' })).status, 403);
  assert.equal((await remoteHost('POST', '/intake')).status, 403);
  assert.match((await accept(bad)).error, /not a readable PDF/);
  assert(existsSync(path.join(dir, '.sendto-intake', bad, '0.pdf')));
  assert.deepEqual((await getState()).batches, []);
  // a retry can arrive while the first request is still importing
  const [accepted, retried] = await Promise.all([accept(id), accept(id)]);
  assert.equal(accepted.status, 200);
  assert.equal(retried.id, accepted.id);
  assert.equal((await accept(id)).id, accepted.id);
  state = await getState();
  assert.equal(state.batches.length, 1);
  assert.equal(state.batches[0].customer, '#1');
  assert.deepEqual(state.batches[0].files.map((f) => [f.name, f.status, f.orient, f.duplex, f.copies]),
    [['Một.pdf', 'new', 'portrait', 1, 1], ['Hai.pdf', 'new', 'portrait', 1, 1]]);
  assert(!existsSync(path.join(dir, '.sendto-intake', id)));
  assert.equal((await accept('../invalid')).status, 400);
});
