import assert from 'node:assert/strict';
import test from 'node:test';
import { printOptions } from '../print-options.mjs';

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
