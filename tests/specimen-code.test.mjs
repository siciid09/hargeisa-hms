// Specimen tube codes and Code 39 barcodes (backlog 2026-11-21 item 2). No database.
// Run: node --experimental-strip-types --test tests/specimen-code.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { SPECIMEN_CODE_PATTERN, allocateSpecimenCode, generateSpecimenCode, isSpecimenCode, normalizeSpecimenCode } from '../src/lib/specimen-code.ts';
import { code39Bars } from '../src/lib/code39.ts';
import { SPECIMEN_TYPES, knownSpecimenType } from '../src/lib/specimen-types.ts';

test('codes are three safe letters then three safe digits, never O/0/I/1/L', () => {
  for (let i = 0; i < 2000; i += 1) {
    const code = generateSpecimenCode();
    assert.match(code, SPECIMEN_CODE_PATTERN);
    assert.doesNotMatch(code, /[OIL01]/);
  }
  assert.equal(generateSpecimenCode(() => 0), 'AAA222');
});

test('typed or scanned codes are normalised before matching', () => {
  assert.equal(normalizeSpecimenCode(' kmu-755 '), 'KMU755');
  assert.equal(isSpecimenCode('kmu 755'), true);
  assert.equal(isSpecimenCode('KMO755'), false);
  assert.equal(isSpecimenCode('KMU105'), false);
});

test('allocation locks, skips codes already in use and gives up after repeated collisions', async () => {
  const sql = [];
  let calls = 0;
  const taken = new Set(['AAA222']);
  const client = { query: async (text, values) => { sql.push(text); if (/FROM hms\.specimens/.test(text)) return { rows: taken.has(values[0]) ? [{ one: 1 }] : [] }; return { rows: [] }; } };
  const sequence = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1];
  const code = await allocateSpecimenCode(client, () => sequence[calls++ % sequence.length]);
  assert.equal(code, 'BBB333');
  assert.match(sql[0], /pg_advisory_xact_lock/);
  const always = { query: async (text) => ({ rows: /FROM hms\.specimens/.test(text) ? [{ one: 1 }] : [] }) };
  await assert.rejects(allocateSpecimenCode(always), /unique specimen code/);
});

test('Code 39 wraps the value in start/stop characters and refuses unsupported characters', () => {
  const { bars, width } = code39Bars('KMU755');
  // 8 characters (with * start/stop) x 5 bars each.
  assert.equal(bars.length, 40);
  // Each character is 15 modules wide (3 wide elements x 3 + 6 narrow) plus 7 gaps.
  assert.equal(width, 8 * 15 + 7);
  assert.throws(() => code39Bars('KMU#55'), /cannot encode/);
});

test('specimen type list covers the common samples and matches stored values ignoring case', () => {
  for (const type of ['Blood', 'Urine', 'Stool', 'Swab', 'CSF']) assert.ok(SPECIMEN_TYPES.includes(type));
  assert.equal(knownSpecimenType('blood'), 'Blood');
  assert.equal(knownSpecimenType('Bone marrow'), null);
});
