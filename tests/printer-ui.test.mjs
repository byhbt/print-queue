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
  setAttribute() {}
  scrollIntoView() {}
  click() { if (!this.disabled) this.onclick?.(); }
}

test('printer visibility, disconnects, and explicit fallback', () => {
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
  const printer = (name, available, hidden = false) => ({ name, available, hidden, status: available ? 'Normal' : 'Offline', jobs: 0 });
  ctx.sample = {
    admin: true, real: false, defaultPrinter: 'A', printers: [printer('A', true), printer('B', false)],
    batches: [{ id: 'batch', customer: 'Synthetic', cover: null, files: [
      { id: 'file', name: 'sample.pdf', pages: 2, copies: 1, duplex: 1, orient: 'portrait', status: 'new' },
    ] }],
  };
  const render = () => runInContext('state=sample; pressed=false; render()', ctx);
  const header = () => document.getElementById('printers');
  const warning = () => document.getElementById('printerWarning');
  const settings = () => document.getElementById('printerSettings');
  const allChildren = (node) => [node, ...node.children.flatMap(allChildren)];
  const print = () => allChildren(document.getElementById('list')).find((e) => e.className.split(' ').includes('print'));
  runInContext("lang='en'; act=(data)=>calls.push(data)", ctx);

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
  header().children.find((e) => e.textContent.startsWith('B ·')).click();
  assert.equal(print().disabled, false);
  assert.match(warning().textContent, /NOT the default printer: B/);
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
  render();
  assert.match(warning().textContent, /selected printer “B” is unavailable/);
  assert.equal(print().disabled, true);
  ctx.sample.printers[0] = printer('A', true);
  render();
  assert.equal(print().disabled, true);
  header().children.find((e) => e.textContent.includes('A ·')).click();
  assert.equal(warning().hidden, true);
  assert.equal(print().disabled, false);

  ctx.sample.printers[0].hidden = true;
  render();
  assert.match(warning().textContent, /default printer “A” is unavailable or hidden/);
  assert.match(settings().textContent, /A · Ready · Hidden/);
  assert.equal(print().disabled, true);
  runInContext("picked=undefined; lang='vi'; render()", ctx);
  assert.match(warning().textContent, /Máy mặc định “A” đang không dùng được hoặc đã ẩn/);
  assert.match(settings().textContent, /B · ⚠ Mất kết nối/);
});
