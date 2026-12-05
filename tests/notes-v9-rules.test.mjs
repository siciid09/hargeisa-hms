// Hand test notes v9 (77, 78, 91): labour before 20 weeks refused; bag label barcode.
import test from 'node:test';
import assert from 'node:assert/strict';

const code = await import('../src/lib/code128.ts');

test('Code 128 barcode: start B, checksum, stop; quiet zones', () => {
  const widths = code.code128Widths('BU-2026-00012');
  assert.deepEqual(widths.slice(0, 6), [2, 1, 1, 2, 1, 4]); // start code B
  assert.deepEqual(widths.slice(-7), [2, 3, 3, 1, 1, 1, 2]); // stop pattern
  assert.equal(widths.reduce((a, b) => a + b, 0), 11 * ('BU-2026-00012'.length + 3) + 2);
  assert.match(code.code128Svg('BU-2026-00012'), /^<svg[^>]+aria-label="Barcode BU-2026-00012"/);
  assert.throws(() => code.code128Widths('BÜ'), /cannot print/);
});
