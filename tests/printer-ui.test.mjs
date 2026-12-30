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

// runs the page script against a minimal DOM; `calls` collects the actions it would send
function load(sample) {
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
    fetch: () => new Promise(() => {}), setInterval() {}, setTimeout() {}, clearTimeout() {},
    confirm: (message) => { confirmations.push(message); return false; }, calls,
  });
  runInContext(script, ctx);
  ctx.sample = sample;
  const render = () => runInContext('state=sample; pressed=false; render()', ctx);
  runInContext("lang='en'; act=(data)=>calls.push(data)", ctx);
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
