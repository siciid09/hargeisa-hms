// Medical Gas input rules (backlog 2026-11-21 item 10). No database.
// Run: node --experimental-strip-types --test tests/medical-gas-validation.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkChecklist, checkCode, checkDescription, checkName, checkObservedValues, looksLikeName, outOfRange } from '../src/modules/medical-gas/medical-gas-validation.ts';

test('junk names are refused; real names and short abbreviations pass', () => {
  for (const junk of ['', 'ab', 'aaaa', '1111', '12', 'sgfsdfgh', '---', 'x1']) assert.equal(looksLikeName(junk), false, junk);
  for (const ok of ['Oxygen pipeline', 'AGSS', 'MGPS main', 'VIE plant room', 'Zone 3 valve', 'Ward 3']) assert.equal(looksLikeName(ok), true, ok);
  assert.throws(() => checkName('sgfs sdfghjk', 'System name'), /real name/);
  assert.equal(checkName('  Oxygen   plant room ', 'System name'), 'Oxygen plant room');
});

test('codes are short, simple and stored in capitals', () => {
  assert.equal(checkCode('o2-main', 'Service code'), 'O2-MAIN');
  for (const bad of ['', 'x', 'O2 MAIN', 'Ø2', '-O2', 'a'.repeat(41)]) assert.throws(() => checkCode(bad, 'Service code'), /letters or digits/, bad);
  assert.throws(() => checkDescription('bad', 'What you saw'), /5 to/);
});

test('checklists need named checks; number checks need a unit and sensible limits', () => {
  assert.throws(() => checkChecklist({}), /at least one check/);
  assert.throws(() => checkChecklist({ checks: [{ label: 'Pressure', kind: 'number' }] }), /unit/);
  assert.throws(() => checkChecklist({ checks: [{ label: 'Pressure', kind: 'number', unit: 'kPa', min: 500, max: 300 }] }), /lowest limit is above/);
  assert.throws(() => checkChecklist({ checks: [{ label: 'zzzzz', kind: 'yes_no' }] }), /real name/);
  const list = checkChecklist({ checks: [{ label: 'Pipeline pressure', kind: 'number', unit: 'kPa', min: '380', max: 420 }, { label: 'Alarm panel lit', kind: 'yes_no', required: false }, { label: 'Pipeline pressure', kind: 'text' }] });
  assert.deepEqual(list.checks.map((c) => c.key), ['pipeline_pressure', 'alarm_panel_lit', 'pipeline_pressure_3']);
  assert.equal(list.checks[0].min, 380);
});

test('readings must match the checklist; required checks are needed to finalize; limits are only flagged', () => {
  const list = checkChecklist({ checks: [{ label: 'Pipeline pressure', kind: 'number', unit: 'kPa', min: 380, max: 420 }, { label: 'Alarm panel lit', kind: 'yes_no' }] });
  assert.deepEqual(checkObservedValues({ pipeline_pressure: '400' }, list), { pipeline_pressure: 400 });
  assert.throws(() => checkObservedValues({ pipeline_pressure: 'high' }, list), /enter a number in kPa/);
  assert.throws(() => checkObservedValues({ alarm_panel_lit: 'maybe' }, list), /yes or no/);
  assert.throws(() => checkObservedValues({ colour: 'blue' }, list), /not on this checklist/);
  assert.throws(() => checkObservedValues({ pipeline_pressure: 400 }, list, { final: true }), /Alarm panel lit/);
  assert.deepEqual(outOfRange({ pipeline_pressure: 350, alarm_panel_lit: true }, list), ['Pipeline pressure: 350 kPa']);
  // Without a checklist: short labelled readings only.
  assert.deepEqual(checkObservedValues({ 'Flow rate': 12 }, null), { 'Flow rate': 12 });
  assert.throws(() => checkObservedValues({ zz: 1 }, null), /not a reading name/);
  assert.throws(() => checkObservedValues([1, 2], null), /list of readings/);
});

// Note 146: junk checklist code and version are refused.
test('checklist code and version must mean something', async () => {
  const { checkChecklistCode, checkProcedureVersion } = await import('../src/modules/medical-gas/medical-gas-validation.ts');
  assert.throws(() => checkChecklistCode('SGSD'), /means something/);
  assert.equal(checkChecklistCode('O2-WEEKLY'), 'O2-WEEKLY');
  assert.equal(checkChecklistCode('MRI'), 'MRI');
  assert.throws(() => checkProcedureVersion('sdgd'), /number or words/);
  assert.equal(checkProcedureVersion('2026 v1'), '2026 v1');
  assert.equal(checkProcedureVersion('First edition'), 'First edition');
});
