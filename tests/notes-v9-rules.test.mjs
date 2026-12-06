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

const wf = await import('../src/modules/maternity/maternity.workflow.ts');
const plain = await import('../src/lib/plain-errors.ts');
const { z } = await import('zod');

test('note 99: birth-weight bands and unlikely weights', () => {
  assert.deepEqual(wf.newbornAlerts({ birthWeightG: 555, apgar5: 9 }), ['Extremely low birth weight (< 1000 g)']);
  assert.deepEqual(wf.newbornAlerts({ birthWeightG: 1200, apgar5: 9 }), ['Very low birth weight (< 1500 g)']);
  assert.deepEqual(wf.newbornAlerts({ birthWeightG: 2400, apgar5: 6 }), ['Apgar at 5 minutes below 7', 'Low birth weight (< 2500 g)']);
  assert.match(wf.unlikelyBirthWeight(555, 40), /555 g at 40 weeks is very unlikely/);
  assert.equal(wf.unlikelyBirthWeight(555, 26), null);
  assert.match(wf.unlikelyBirthWeight(6500, 40), /outside 300 to 6000 g/);
  assert.equal(wf.unlikelyBirthWeight(3300, 40), null);
});

test('note 97: no technical messages on any form', () => {
  const s = z.object({ maternalCondition: z.string().trim().min(2), newborns: z.array(z.object({ birthWeightG: z.number().int(), apgar5: z.number().int().max(10) })) }).strict();
  const messages = s.safeParse({ maternalCondition: '', newborns: [{ birthWeightG: null, apgar5: 11 }], x: 1 }).error.issues.map((i) => i.message);
  assert.ok(messages.includes("The mother's condition needs at least 2 characters."), messages.join(' | '));
  assert.ok(messages.includes('Baby 1: Enter the weight in grams.'));
  for (const m of messages) assert.doesNotMatch(m, /Invalid input|Too small|Too big|expected (number|string)|received/);
  assert.equal(plain.fieldLabel(['newborns', 1, 'apgar1']), 'Baby 2: the Apgar score at 1 minute');
});
