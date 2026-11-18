// Owner feedback 2026-11-18: the discharge form showed field names run together
// ("DispositionConditionAtDischargeFinalDiagnosis..."): ~30 screens had their own label helper
// that only replaced underscores, so camelCase keys were never split. All now use humanizeLabel.
//
// Run:
//   node --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/labels.test.mjs
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

const { humanizeLabel } = await import('../src/lib/labels.ts');

async function files(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await files(p)); else if (p.endsWith('.tsx')) out.push(p);
  }
  return out;
}

test('humanizeLabel splits camelCase, snake_case and keeps clinical abbreviations', () => {
  assert.equal(humanizeLabel('finalDiagnosisSummary'), 'Final Diagnosis Summary');
  assert.equal(humanizeLabel('conditionAtDischarge'), 'Condition At Discharge');
  assert.equal(humanizeLabel('in_progress'), 'In Progress');
  assert.equal(humanizeLabel('icuStayId'), 'ICU Stay ID');
  assert.equal(humanizeLabel('medical_record_number'), 'Medical Record Number');
  assert.equal(humanizeLabel('patient-transfer'), 'Patient Transfer');
  assert.equal(humanizeLabel(null), '—');
  assert.equal(humanizeLabel('', 'Not recorded'), 'Not recorded');
});

test('no screen keeps its own underscore-only label helper or prints raw keys as labels', async () => {
  const offenders = [];
  for (const file of await files('src/components')) {
    const text = await readFile(file, 'utf8');
    if (/\.replaceAll\('_', ?' '\)\.replace\(\/\\b\\w\/g/.test(text)) offenders.push(`${file}: local underscore-only label helper`);
    if (/<(dt|th)[^>]*>\{(key|k|c|col|column|field)\}<\/(dt|th)>/.test(text)) offenders.push(`${file}: raw key rendered as a label`);
    if (/label=\{(key|k|field)\}/.test(text)) offenders.push(`${file}: label={key}`);
  }
  assert.deepEqual(offenders, []);
});

test('discharge form: dropdowns for disposition and condition, labelled summaries', async () => {
  const ui = await readFile('src/components/modules/admission-detail.tsx', 'utf8');
  assert.match(ui, /<Field label="Disposition"><select required/);
  assert.match(ui, /<Field label="Condition at discharge"><select/);
  assert.match(ui, /label=\{DISCHARGE_TEXT_LABELS\[key\]\}><textarea rows=\{3\}/);
  assert.doesNotMatch(ui, /placeholder="Enter recorded disposition"/);
});
