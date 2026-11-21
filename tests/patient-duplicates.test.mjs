// Duplicate patient warning rules (backlog 2026-11-21 item 3). No database.
// Run: node --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/patient-duplicates.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const { nameSimilarity, normalizeName, scoreDuplicate } = await import('../src/modules/patients/patient-duplicates.ts');

const existing = (over = {}) => ({ id: 'p1', mrn: 'MRN-000001', firstName: 'Mohamed', fatherName: 'Ahmed', grandfatherName: 'Hassan', dateOfBirth: '1990-05-01', phones: ['+252 63 412 3456'], status: 'active', ...over });

test('names are normalised for common spelling differences', () => {
  assert.equal(normalizeName('Mohammed'), normalizeName('Mohamed'));
  assert.equal(normalizeName('Cabdi'), normalizeName('Abdi'));
  assert.equal(normalizeName(" Faa'iso "), 'faiso');
  assert.ok(nameSimilarity('Mohamed', 'Mohamad') >= 0.88);
  assert.ok(nameSimilarity('Mohamed', 'Ahmed') < 0.88);
  assert.equal(nameSimilarity('', 'Ahmed'), 0);
});

test('same phone number is always shown', () => {
  const match = scoreDuplicate({ firstName: 'Hodan', phone: '634123456' }, existing());
  assert.deepEqual(match.reasons, ['Same phone number']);
});

test('similar name plus same date of birth is shown with both reasons', () => {
  const match = scoreDuplicate({ firstName: 'Mohammed', fatherName: 'Axmed', grandfatherName: 'Hassan', dateOfBirth: '1990-05-01' }, existing({ fatherName: 'Ahmed' }));
  // Somali spelling (x for h) is still caught.
  assert.deepEqual(match.reasons, ['Similar name', 'Same date of birth']);
  const close = scoreDuplicate({ firstName: 'Mohammed', fatherName: 'Ahmad', dateOfBirth: '1990-05-01' }, existing());
  assert.deepEqual(close.reasons, ['Similar name', 'Same date of birth']);
});

test('similar name plus phone ending in the same digits is shown', () => {
  const match = scoreDuplicate({ firstName: 'Mohamed', fatherName: 'Ahmed', phone: '65 412 3456' }, existing());
  assert.deepEqual(match.reasons, ['Phone ends in the same 6 digits', 'Same name']);
});

test('a common name alone, or a date of birth alone, is not a duplicate', () => {
  assert.equal(scoreDuplicate({ firstName: 'Mohamed', fatherName: 'Ali' }, existing()), null);
  assert.equal(scoreDuplicate({ firstName: 'Hodan', fatherName: 'Ali', dateOfBirth: '1990-05-01' }, existing()), null);
  // Exactly the same three names is shown even without other evidence.
  assert.deepEqual(scoreDuplicate({ firstName: 'Mohamed', fatherName: 'Ahmed', grandfatherName: 'Hassan' }, existing()).reasons, ['Same name']);
});

test('short partial phones are ignored and stronger matches score higher', () => {
  assert.equal(scoreDuplicate({ firstName: 'Hodan', phone: '3456' }, existing()), null);
  const strong = scoreDuplicate({ firstName: 'Mohamed', fatherName: 'Ahmed', dateOfBirth: '1990-05-01', phone: '634123456' }, existing());
  const weak = scoreDuplicate({ firstName: 'Mohamed', fatherName: 'Ahmad', dateOfBirth: '1990-05-01' }, existing());
  assert.ok(strong.score > weak.score);
});
