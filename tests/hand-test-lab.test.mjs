// Hand test 2026-11-30: entering all results of an order (note 23) and junk in the test list (note 25).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { stripTypeScriptTypes } from 'node:module';

const { catalogProblem } = await import('../src/lib/lab-catalog-rules.ts');

test('catalog rules stop random typing and allow real tests', () => {
  for (const [code, name] of [['64', 'wefsddc'], ['x', 'Glucose'], ['CBC!', 'Full blood count'], ['XGF', 'sdfvs'], ['AB', 'ab']]) assert.ok(catalogProblem(code, name), `${code} ${name}`);
  for (const [code, name] of [['CBC', 'Full blood count'], ['TEST-MX1', 'TEST- Lab price MX1GCW2A'], ['HBA1C', 'HbA1c'], ['TSH', 'TSH'], ['MRDT', 'Malaria rapid test (mRDT)'], ['ESR', 'ESR (Westergren)']]) assert.equal(catalogProblem(code, name), null, `${code} ${name}`);
  assert.equal(catalogProblem(undefined, undefined), null);
});

// The pure helpers, taken from the source file (the rest of it needs the database).
const source = readFileSync(new URL('../src/modules/laboratory-workflow/order-results.ts', import.meta.url), 'utf8');
const pick = (name) => source.slice(source.indexOf(`export function ${name}`)).match(/^export function[\s\S]*?\n}\n/)[0];
const { parseRange, valueOf, flagFor } = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(['parseRange', 'valueOf', 'flagFor'].map(pick).join('\n')))}`);

test('a typed result becomes a number or text, and is flagged against a clear range only', () => {
  assert.deepEqual(valueOf('13.5'), { number: 13.5, text: null });
  assert.deepEqual(valueOf('Positive'), { number: null, text: 'Positive' });
  assert.deepEqual(valueOf('<0.5'), { number: null, text: '<0.5' });
  assert.deepEqual(parseRange('12-16'), { low: 12, high: 16 });
  assert.deepEqual(parseRange('3.5 – 5.1'), { low: 3.5, high: 5.1 });
  for (const t of ['See laboratory reference range', 'M 13-17, F 12-15', '', null, '16-12']) assert.equal(parseRange(t), null);
  const range = { low: 12, high: 16 };
  assert.deepEqual([11.9, 12, 16, 16.1].map((n) => flagFor(n, range)), ['low', 'normal', 'normal', 'high']);
  assert.equal(flagFor(null, range), null);
  assert.equal(flagFor(5, null), null);
});
