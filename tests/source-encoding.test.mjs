// Owner feedback 2026-11-18: the nursing patient record showed "Â·" instead of "·" because the
// source file had been saved double-encoded. Guard: no source file may contain UTF-8 text that
// was decoded as Windows-1252 (Â·, â€¦, Ã©, ...) or start with a byte-order mark.
//
// Run:
//   node --test tests/source-encoding.test.mjs
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

async function files(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await files(p));
    else if (/\.(tsx?|mjs|cjs|css|json|md)$/.test(e.name)) out.push(p);
  }
  return out;
}

const MOJIBAKE = /[\u00C2\u00C3][\u0080-\u00BF]|\u00E2\u20AC[\u0080-\u00BF\u0152-\u2122]/;

test('no double-encoded characters or byte-order marks in source files', async () => {
  const offenders = [];
  for (const file of [...await files('src'), ...await files('database/migrations')]) {
    const text = await readFile(file, 'utf8');
    if (text.charCodeAt(0) === 0xfeff) offenders.push(`${file}: byte-order mark`);
    const m = text.match(MOJIBAKE);
    if (m) offenders.push(`${file}: "${m[0]}" at ${text.slice(0, m.index).split('\n').length}`);
  }
  assert.deepEqual(offenders, []);
});
