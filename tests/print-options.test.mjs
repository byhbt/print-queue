import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parsePages, printOptions } from '../print-options.mjs';

test('page ranges accept blank and increasing lists, and reject anything ambiguous', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const inPage = new Function(html.match(/function parsePages[\s\S]*?\n}\n/)[0] + 'return parsePages;')();
  const cases = [
    ['', { range: '', count: 5 }], ['  ', { range: '', count: 5 }], [null, { range: '', count: 5 }],
    ['2-3', { range: '2-3', count: 2 }], [' 1 , 3 - 05 ', { range: '1,3-5', count: 4 }], ['5', { range: '5', count: 1 }],
    ['0', null], ['6', null], ['2-6', null], ['3-2', null], ['3,1', null], ['2,2', null], ['1-3,3', null],
    ['1,', null], ['1 2', null], ['-2', null], ['2-', null], ['1-2-3', null], ['all', null], ['1.5', null], ['1;2', null],
  ];
  // the page keeps its own copy of the rules, so both are checked
  for (const parse of [parsePages, inPage]) {
    for (const [text, expected] of cases) assert.deepEqual({ ...parse(text, 5) ?? { none: true } }, expected ?? { none: true }, String(text));
  }
});

test('a page range reaches the print engine without changing other options', () => {
  const f = { pages: 5, orient: 'portrait', duplex: 1, copies: 2 };
  const all = printOptions(f, 'P', 'S');
  assert(!('pages' in all));
  assert.deepEqual(printOptions({ ...f, page_range: '2-3' }, 'P', 'S'), { ...all, pages: '2-3' });
  assert.throws(() => printOptions({ ...f, page_range: '6' }, 'P', 'S'), /Invalid page range/);
});

test('landscape files set per-job orientation, fit, copies, and short-edge duplex', () => {
  assert.deepEqual(
    printOptions(
      { orient: 'landscape', duplex: 1, copies: 3 },
      'Shop printer',
      'C:\\print-runtime\\SumatraPDF.exe',
    ),
    {
      printer: 'Shop printer',
      side: 'duplexshort',
      orientation: 'landscape',
      scale: 'fit',
      copies: 3,
      sumatraPdfPath: 'C:\\print-runtime\\SumatraPDF.exe',
    },
  );
});

test('portrait files retain long-edge duplex and copy count', () => {
  assert.deepEqual(
    printOptions({ orient: 'portrait', duplex: 1, copies: 2 }, 'Shop printer', 'sumatra.exe'),
    {
      printer: 'Shop printer',
      side: 'duplexlong',
      orientation: 'portrait',
      scale: 'fit',
      copies: 2,
      sumatraPdfPath: 'sumatra.exe',
    },
  );
});

test('simplex is preserved regardless of orientation', () => {
  assert.equal(printOptions({ orient: 'landscape', duplex: 0, copies: 1 }, 'P', 'S').side, 'simplex');
});
