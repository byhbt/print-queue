import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

class Element {
  constructor(tag = 'div') {
    this.tagName = tag;
    this.children = [];
    this.dataset = {};
    this.className = '';
    this.value = '';
    this.hidden = false;
    this.disabled = false;
    this._text = '';
    this.classList = { contains: (name) => this.className.split(' ').includes(name) };
  }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  get childElementCount() { return this.children.length; }
  append(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; this._text = ''; }
  setAttribute(name, value) { (this.attributes ??= {})[name] = value; }
  focus() { Element.focused = this; }
  scrollIntoView() {}
  click() { if (!this.disabled) this.onclick?.(); }
}

const allChildren = (node) => [node, ...node.children.flatMap(allChildren)];
const printer = (name, available, hidden = false) => ({ name, available, hidden, status: available ? 'Normal' : 'Offline', jobs: 0 });
const file = (id, status = 'new') => ({ id, name: id + '.pdf', pages: 2, copies: 1, duplex: 1, orient: 'portrait', status });
const batch = (id, ...files) => ({ id, customer: 'Synthetic ' + id, cover: null, files });

// runs the page script against a minimal DOM; `calls` collects the actions it would send,
// unless `fetch` is given, which keeps the real request queue
function load(sample, fetch) {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const elements = new Map();
  const document = {
    getElementById(id) { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); },
    createElement(tag) { return new Element(tag); },
    documentElement: {},
    addEventListener() {},
    activeElement: null,
  };
  const calls = [], confirmations = [];
  const ctx = createContext({
    document, localStorage: { getItem() { return null; }, setItem() {} },
    fetch: fetch ?? (() => new Promise(() => {})), setInterval() {}, setTimeout() {}, clearTimeout() {},
    confirm: (message) => { confirmations.push(message); return false; }, calls,
  });
  runInContext(script, ctx);
  ctx.sample = sample;
  const render = () => runInContext('state=sample; pressed=false; render()', ctx);
  runInContext("lang='en'", ctx);
  if (!fetch) runInContext('act=(data)=>calls.push(data)', ctx);
  const card = (id = 'batch') => document.getElementById('list').children.find((e) => e.dataset.id === id);
  const find = (id, key) => allChildren(card(id)).find((e) => e.dataset.focus === key + ':' + id);
  const caret = (id = 'batch') => find(id, 'caret');
  const cover = (id = 'batch') => find(id, 'cover');
  const print = (id = 'batch') => allChildren(card(id)).find((e) => /^🖨 PRINT/.test(e.textContent) && e.tagName === 'button');
  const options = (id = 'batch') => allChildren(card(id)).filter((e) => e.dataset.focus?.startsWith('pick:' + id + ':'));
  const pick = (name, id = 'batch') => {
    if (!options(id).length) caret(id).click();
    render();
    options(id).find((e) => e.dataset.focus.endsWith(':' + name)).click();
    render();
  };
  const button = (text, id = 'batch') => allChildren(card(id)).find((e) => e.tagName === 'button' && e.textContent === text);
  return { ctx, document, calls, confirmations, render, card, caret, cover, print, options, pick, button };
}

test('printer visibility, disconnects, and explicit fallback', () => {
  const ui = load({
    admin: true, real: false, defaultPrinter: 'A', printers: [printer('A', true), printer('B', false)],
    batches: [batch('batch', file('file'))],
  });
  const { ctx, document, calls, confirmations, render, print, caret, options, pick } = ui;
  const header = () => document.getElementById('printers');
  const warning = () => document.getElementById('printerWarning');
  const settings = () => document.getElementById('printerSettings');
  const card = () => ui.card().textContent;

  render();
  assert.match(header().textContent, /A/);
  assert.doesNotMatch(header().textContent, /B|Offline/);
  assert.equal(warning().hidden, true);
  assert.match(settings().textContent, /B · ⚠ Offline/);
  assert.equal(print().disabled, false);

  ctx.sample.printers[1].hidden = true;
  render();
  assert.match(settings().textContent, /B · ⚠ Offline · Hidden/);
  assert(settings().children[2].children.some((e) => e.textContent === 'Show again' && !e.disabled));

  ctx.sample.printers[0].available = false;
  ctx.sample.printers[0].status = 'Offline';
  render();
  assert.match(warning().textContent, /default printer “A” is unavailable/);
  assert.equal(warning().hidden, false);
  assert.equal(print().disabled, true);
  print().click();
  assert.equal(calls.length, 0);

  ctx.sample.printers[1] = printer('B', true);
  render();
  assert.match(warning().textContent, /default printer “A” is unavailable/);
  assert.equal(print().disabled, true);
  pick('B');
  assert.equal(print().disabled, false);
  assert.match(card(), /NOT the default printer: B/);
  print().click();
  assert.equal(confirmations.length, 1);
  assert.equal(calls.length, 0);
  ctx.confirm = (message) => { confirmations.push(message); return true; };
  print().click();
  assert.equal(confirmations.length, 2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].printer, 'B');
  assert.equal(calls[0].action, 'printAll');

  ctx.sample.printers[1] = printer('B', false);
  ctx.sample.printers[0] = printer('A', true);
  render();
  assert.match(card(), /selected printer “B” is unavailable/);
  assert.equal(print().disabled, true); // no silent return to the default
  print().click();
  assert.equal(calls.length, 1);
  pick('A');
  assert.doesNotMatch(card(), /unavailable|NOT the default/);
  assert.equal(print().disabled, false);

  ctx.sample.printers[0].hidden = true;
  render();
  assert.match(warning().textContent, /default printer “A” is unavailable or hidden/);
  assert.match(settings().textContent, /A · Ready · Hidden/);
  assert.equal(print().disabled, true);
  assert.equal(caret().disabled, true);
  runInContext("lang='vi'; render()", ctx);
  assert.match(warning().textContent, /Máy mặc định “A” đang không dùng được hoặc đã ẩn/);
  assert.match(settings().textContent, /B · ⚠ Mất kết nối/);

  ctx.sample.printers = [printer('A', true), printer('B', true, true)];
  ctx.sample.defaultPrinter = null;
  runInContext("lang='en'", ctx);
  render();
  assert.match(warning().textContent, /No default printer is set/);
  assert.equal(print().disabled, true);
  caret().click();
  render();
  assert.equal(options().length, 1); // hidden printers are not offered
  pick('A');
  print().click();
  assert.equal(calls.at(-1).printer, 'A');
});

test('a printer picked for one batch covers its files only and leaves the default alone', () => {
  const ui = load({
    admin: true, real: false, defaultPrinter: 'A', printers: [printer('A', true), printer('B', true)],
    batches: [batch('batch', file('one'), file('two')), batch('next', file('three'))],
  });
  const { ctx, calls, render, caret, print, options, pick, button } = ui;
  ctx.confirm = () => true;
  render();
  assert.equal(caret().attributes['aria-expanded'], 'false');
  caret().click();
  render();
  assert.equal(caret().attributes['aria-expanded'], 'true');
  assert.deepEqual(options().map((e) => [e.textContent, e.attributes['aria-pressed']]), [['✓ ★ A', 'true'], ['B', 'false']]);
  pick('B');
  assert.equal(options().length, 0);
  assert.equal(calls.length, 0); // choosing neither prints nor changes the saved default

  print().click();
  button('🖨 Just this').click();
  print('next').click();
  assert.deepEqual(calls.map((c) => [c.action, c.id, c.printer]),
    [['printAll', 'batch', 'B'], ['print', 'one', 'B'], ['printAll', 'next', 'A']]);

  // only sent files left: the printer list must stay reachable for reprints
  ctx.sample.batches[0] = batch('batch', file('one', 'sent'), file('two', 'waiting'));
  render();
  assert.match(caret().textContent, /B ▾/);
  pick('A');
  button('🖨 Print again').click();
  assert.equal(calls.at(-1).printer, 'A');
});

const tick = (box, on) => { box.checked = on; box.onchange(); };

test('sheet prices drive the bilingual estimate without affecting the guide', () => {
  const ui = load({
    admin: true, real: false, defaultPrinter: 'A', printers: [printer('A', true)],
    batches: [batch('batch', { ...file('one'), pages: 11, copies: 2 }, { ...file('two'), pages: 3, copies: 2, duplex: 0 })],
  });
  ui.render();
  assert.match(ui.card().textContent, /18 sheets · 5,400 VND/);
  assert.match(ui.document.getElementById('priceLabel').textContent, /Price per sheet/);
  tick(ui.cover(), true);
  ui.print().click();
  assert.equal(ui.calls.at(-1).cover, true);
  assert(!('price' in ui.calls.at(-1)));
  ui.document.getElementById('price').value = '250';
  runInContext("lang='vi'", ui.ctx);
  ui.render();
  assert.match(ui.card().textContent, /18 tờ giấy · 4\.500 đ/);
  runInContext("lang='en'", ui.ctx);
  ui.render();
  ui.print().click();
  assert(!('price' in ui.calls.at(-1)));
  const before = ui.calls.length;
  ui.document.getElementById('price').value = '';
  ui.render();
  assert.match(ui.card().textContent, /Price per sheet must be a whole number/);
  ui.print().click();
  assert.equal(ui.calls.length, before + 1);
});

test('all pages is the default, and ticking "only some pages" shows the box and blocks until filled', () => {
  const sample = {
    admin: true, real: false, defaultPrinter: 'A', printers: [printer('A', true)],
    batches: [batch('batch', { ...file('one'), pages: 11 }, { ...file('two'), pages: 8, page_range: '2-3' })],
  };
  const { ctx, calls, render, card, print } = load(sample);
  const find = (key) => allChildren(card()).find((e) => e.dataset.focus === key);
  const poll = () => { ctx.sample = structuredClone(ctx.sample); render(); };

  render();
  assert.equal(find('pages:one').checked, false);
  assert.equal(find('range:one'), undefined);
  assert.equal(find('pages:two').checked, true); // a saved selection is never hidden
  assert.equal(find('range:two').value, '2-3');

  tick(find('pages:one'), true);
  poll();
  assert.equal(find('range:one').value, '');
  assert.match(card().textContent, /Enter the pages to print \(1 to 11\)/);
  assert.equal(print().disabled, true);
  print().click();
  assert.equal(calls.length, 0);
  find('range:one').value = '12';
  find('range:one').onchange();
  poll();
  assert.equal(find('range:one').value, '12');
  assert.match(card().textContent, /Invalid pages/);

  tick(find('pages:one'), false);
  assert.equal(find('range:one'), undefined);
  assert.equal(print().disabled, false);
  assert.equal(calls.length, 0); // nothing was ever saved for this file

  tick(find('pages:two'), false);
  assert.equal(calls.at(-1).range, '');
  assert.equal(find('range:two'), undefined);
  print().click();
  assert.deepEqual({ ...calls.at(-1).ranges }, { one: '', two: '' });
});

test('page range drives the estimate, and an invalid one blocks printing', () => {
  const ui = load({
    admin: true, real: false, defaultPrinter: 'A', printers: [printer('A', true)],
    batches: [batch('batch', { ...file('one'), pages: 11, copies: 2 }, file('two'))],
  });
  const { calls, render, card, print } = ui;
  const find = (key) => allChildren(card()).find((e) => e.dataset.focus === key);
  const box = () => find('range:one');
  const type = (value) => { const input = box(); input.value = value; input.onchange(); };
  const row = (text) => allChildren(card()).find((e) => e.tagName === 'button' && e.textContent === text);

  render();
  assert.match(card().textContent, /26 pages/);
  tick(find('pages:one'), true);
  type(' 1, 3 - 4 ');
  assert.equal(calls.at(-1).range, '1,3-4');
  assert.match(card().textContent, /pages 1,3-4 chosen \(original PDF: 11 pages\): \(3 PDF pages \+ 1 blank page\) × 2 copies = 8 pages/);
  assert.match(card().textContent, /10 pages · 5 sheets · 1,500 VND/);

  type('3,1');
  const sent = calls.length;
  assert.equal(box().value, '3,1');
  assert.match(card().textContent, /Invalid pages, cannot print yet/);
  assert.equal(print().disabled, true);
  assert.equal(row('🖨 Just this').disabled, true);
  print().click();
  assert.equal(calls.length, sent);

  type(''); // emptying the box is not a request for all pages
  assert.equal(calls.length, sent);
  assert.equal(print().disabled, true);
  print().click();
  assert.equal(calls.length, sent);
});

// types into a page box the way a browser does: redraws wait, and `change` comes only on leaving it
function correcting(fetch) {
  const sample = {
    admin: true, real: false, defaultPrinter: 'A', printers: [printer('A', true)],
    batches: [batch('batch', { ...file('one'), pages: 11 }, file('two'))],
  };
  const ui = load(sample, fetch && ((url, options) => fetch(url, options, sample)));
  ui.render();
  const elements = () => allChildren(ui.card());
  const input = () => elements().find((e) => e.dataset.focus === 'range:one');
  const single = () => elements().find((e) => e.tagName === 'button' && e.textContent === '🖨 Just this');
  const type = (value) => { const box = input(); box.value = value; box.oninput(); };
  tick(elements().find((e) => e.dataset.focus === 'pages:one'), true);
  input().value = '12';
  input().onchange(); // an invalid entry, already shown as such
  runInContext('pressed=true', ui.ctx);
  return { ...ui, input, single, type };
}

test('correcting a page range needs a single print click, and invalid text stays blocked', () => {
  const ui = correcting();
  const all = ui.print(), one = ui.single();
  const blocked = () => [all.disabled, one.disabled];
  assert.deepEqual(blocked(), [true, true]);

  ui.type('2-');
  assert.deepEqual(blocked(), [true, true]);
  ui.type('2-3');
  assert.deepEqual(blocked(), [false, false]);
  ui.type('99'); // changed back before leaving the box
  assert.deepEqual(blocked(), [true, true]);
  all.click();
  assert.equal(ui.calls.length, 0);

  ui.type('2-3');
  ui.input().onchange(); // clicking PRINT leaves the box first
  all.click();
  assert.deepEqual(ui.calls.map((c) => c.action), ['set', 'printAll']);
  assert.equal(ui.calls[1].ranges.one, '2-3');
});

for (const fails of [false, true]) {
  test(fails ? 'nothing is queued when saving the corrected range fails' : 'printing is queued only after the corrected range is saved', async () => {
    const sent = [];
    let finishSave;
    const ui = correcting(async (url, options, sample) => {
      if (url === '/state') return { text: async () => JSON.stringify(sample) };
      const data = JSON.parse(options.body);
      sent.push(data.action);
      if (data.action === 'set') await new Promise((done) => (finishSave = done));
      const ok = !(fails && data.action === 'set');
      return { ok, json: async () => (ok ? {} : { error: 'Synthetic save failure' }) };
    });
    ui.type('2-3');
    ui.input().onchange();
    ui.print().click();
    await new Promise(setImmediate);
    assert.deepEqual(sent, ['set']);
    finishSave();
    await runInContext('chain', ui.ctx);
    assert.deepEqual(sent, fails ? ['set'] : ['set', 'printAll']);
    if (!fails) return;
    assert.match(ui.document.getElementById('errors').textContent, /Synthetic save failure/);

    // the server still has no selection: the typed pages stay, and must not fall back to all
    runInContext('pressed=false; render()', ui.ctx);
    assert.equal(ui.input().value, '2-3');
    assert.match(ui.card().textContent, /pages were not saved/);
    assert.equal(ui.print().disabled, true);
    ui.type('2-'); // edited, then typed back: the browser sends no `change`
    ui.type('2-3');
    assert.equal(ui.print().disabled, true);
    ui.button('Save again').click();
    await new Promise(setImmediate);
    assert.deepEqual(sent, ['set', 'set']);
  });
}

test('stapling list is ticked for several new files and keeps the operator choice', () => {
  const ui = load({
    admin: true, real: false, defaultPrinter: 'A', printers: [printer('A', true)],
    batches: [batch('batch', file('one')), batch('next', file('three'), file('four'))],
  });
  const { ctx, calls, render, cover, print } = ui;
  const files = (...list) => { ctx.sample.batches[0].files = list; render(); };
  const toggle = (value, id) => { const box = cover(id); box.checked = value; box.onchange(); };

  render();
  assert.equal(cover().checked, false);
  assert.equal(cover('next').checked, true);
  files(file('one'), file('two'));
  assert.equal(cover().checked, true);
  files(file('one', 'sent'), file('two'));
  assert.equal(cover().checked, false);
  // the server refuses a list while files are still printing, so it must not tick itself
  files(file('one', 'sending'), file('two'), file('five'));
  assert.equal(cover().checked, false);

  files(file('one'), file('two'));
  toggle(false);
  toggle(false, 'next');
  files(file('one'), file('two'), file('five'));
  assert.equal(cover().checked, false);
  assert.equal(cover('next').checked, false);
  print().click();
  assert.equal(calls.at(-1).cover, false);

  toggle(true);
  files(file('one'));
  assert.equal(cover().checked, true);
  print().click();
  assert.equal(calls.at(-1).cover, true);
  render();
  assert.equal(cover().checked, true);
});
