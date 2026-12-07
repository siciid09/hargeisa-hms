// Day 3 walk (2026-12-07): a newborn's name was shown as "Baby of Amina Ali Amina Ali".
import test from 'node:test';
import assert from 'node:assert/strict';
import { patientFullName, patientFullNameSql } from '../src/lib/patient-name.ts';

test('a newborn shows "Baby of <mother>" once', () => {
  assert.equal(patientFullName({ first_name: 'Baby', middle_name: 'Amina', last_name: 'Ali', preferred_name: 'Baby of Amina Ali' }), 'Baby of Amina Ali');
  assert.equal(patientFullName({ first_name: 'Baby', middle_name: 'Amina', last_name: 'Ali', preferred_name: 'Baby 2 of Amina Ali' }), 'Baby 2 of Amina Ali');
});

test('a nickname stays in front of the family names', () => {
  assert.equal(patientFullName({ first_name: 'Hodan', middle_name: 'Ali', last_name: 'Hassan', preferred_name: 'Hoddi' }), 'Hoddi Ali Hassan');
  assert.equal(patientFullName({ first_name: 'Hodan', middle_name: 'Ali', last_name: 'Hassan' }), 'Hodan Ali Hassan');
  assert.equal(patientFullName({ first_name: 'Hodan', middle_name: null, last_name: null, preferred_name: '  ' }), 'Hodan');
  assert.equal(patientFullName({}, 'Patient'), 'Patient');
});

test('the SQL form uses the same rule', () => {
  const sql = patientFullNameSql('p');
  assert.match(sql, /position\(lower\(trim\(p\.middle_name\)\) in lower\(p\.preferred_name\)\) > 0 THEN trim\(p\.preferred_name\)/);
  assert.match(sql, /COALESCE\(p\.preferred_name, p\.first_name\)/);
});
