// Department type list and code suggestion (backlog 2026-11-21 item 7). No database.
// Run: node --experimental-strip-types --test tests/department-types.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { DEPARTMENT_TYPES, knownDepartmentType, suggestDepartmentCode } from '../src/lib/department-types.ts';

test('the list covers the departments the owner asked for, with unique codes', () => {
  const names = DEPARTMENT_TYPES.map((t) => t.name.toLowerCase());
  for (const wanted of ['emergency', 'outpatient', 'internal medicine', 'surgery', 'paediatrics', 'maternity', 'gynaecology', 'icu', 'nicu', 'theatre',
    'laboratory', 'radiology', 'pharmacy', 'blood bank', 'physiotherapy', 'dental', 'eye', 'ent', 'dermatology', 'psychiatry', 'cardiology',
    'orthopaedics', 'dialysis', 'oncology', 'nursing', 'administration', 'finance', 'human resources', 'stores', 'maintenance', 'kitchen',
    'laundry', 'housekeeping', 'security', 'transport']) {
    assert.ok(names.some((name) => name.includes(wanted)), wanted);
  }
  const codes = DEPARTMENT_TYPES.map((t) => t.code);
  assert.equal(new Set(codes).size, codes.length);
});

test('codes come from the type, avoid codes already used in the facility, and fall back to initials', () => {
  assert.equal(suggestDepartmentCode('Paediatrics', '', []), 'PAED');
  assert.equal(suggestDepartmentCode('Paediatrics', 'Paediatrics Ward B', ['PAED', 'paed-2']), 'PAED-3');
  assert.equal(suggestDepartmentCode('Wound care', 'Wound Care Clinic', []), 'WCC');
  assert.equal(suggestDepartmentCode('', 'Mortuary', []), 'MORTU');
  assert.equal(suggestDepartmentCode('', '', []), '');
});

test('stored types match the list ignoring case and the bracketed part', () => {
  assert.equal(knownDepartmentType('emergency'), 'Emergency');
  assert.equal(knownDepartmentType('ICU'), null); // only the full name or the name before brackets
  assert.equal(knownDepartmentType('intensive care'), 'Intensive Care (ICU)');
  assert.equal(knownDepartmentType('clinical'), null);
});
