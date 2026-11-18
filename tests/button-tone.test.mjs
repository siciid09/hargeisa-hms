// C10: one button style coloured by purpose (save/confirm green, view/open blue, warning amber,
// delete/cancel red, secondary grey).
//
// Run:
//   node --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/button-tone.test.mjs
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

const b = await import('../src/lib/button-tone.ts');

test('labels map to the owner\'s colours', () => {
  const cases = {
    confirm: ['Save changes', 'Create admission', 'Record allergy', 'Register patient', 'Confirm appointment', '+ Add item', 'Report an incident', 'Save vital signs'],
    view: ['View profile', 'Open record', 'Details', 'Edit'],
    warn: ['Reschedule', 'Mark no-show', 'Hold'],
    danger: ['Delete draft', 'Cancel', 'Reject', 'Discontinue order', 'Withdraw'],
    secondary: ['Close', 'Back', 'Refresh', 'Try again', 'Previous', 'Next'],
  };
  for (const [tone, labels] of Object.entries(cases)) for (const label of labels) assert.equal(b.buttonTone(label), tone, label);
  assert.equal(b.buttonTone('Medication orders'), null, 'tabs and other non-actions are left alone');
  assert.equal(b.buttonToneClass('Save'), 'btn-tone btn-confirm');
});

test('local Button components: label first, explicit tone as fallback', () => {
  assert.equal(b.toneClassFor(['', 'Delete'], 'primary'), 'btn-tone btn-danger');
  assert.equal(b.toneClassFor('Something', 'quiet'), 'btn-tone btn-secondary');
  assert.equal(b.toneClassFor('Something', 'danger'), 'btn-tone btn-danger');
  assert.equal(b.toneClassFor('Something'), 'btn-tone btn-confirm');
});

test('styles exist for every tone and action buttons across modules use them', async () => {
  const css = await readFile('src/app/globals.css', 'utf8');
  for (const tone of ['confirm', 'view', 'warn', 'danger', 'secondary']) assert.match(css, new RegExp(`button\\.btn-${tone}`));
  let tagged = 0;
  const walk = async (dir) => { for (const e of await readdir(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) await walk(p); else if (p.endsWith('.tsx')) tagged += ((await readFile(p, 'utf8')).match(/btn-tone/g) || []).length; } };
  await walk('src/components/modules');
  assert.ok(tagged > 400, `expected most action buttons to be toned, found ${tagged}`);
});
