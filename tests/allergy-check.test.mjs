// Backlog 2026-11-22 A2: dispensing allergy warning.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isActiveAllergy, matchingAllergies } from '../src/lib/allergy-check.ts';

const names = (list) => list.map((a) => a.substanceName);

test('family names warn on members: penicillin → amoxicillin, sulfa → co-trimoxazole, NSAID → ibuprofen', () => {
  assert.deepEqual(names(matchingAllergies([{ substanceName: 'Penicillin' }], ['Amoxicillin', 'Amoxil'])), ['Penicillin']);
  assert.deepEqual(names(matchingAllergies([{ substanceName: 'Sulphonamides' }], ['Co-trimoxazole'])), ['Sulphonamides']);
  assert.deepEqual(names(matchingAllergies([{ substanceName: 'NSAIDs' }], ['Ibuprofen'])), ['NSAIDs']);
  assert.deepEqual(names(matchingAllergies([{ substanceName: 'Cephalosporins' }], ['Ceftriaxone'])), ['Cephalosporins']);
});

test('direct name match either way, case-insensitive', () => {
  assert.equal(matchingAllergies([{ substanceName: 'amoxicillin (rash)' }], ['Amoxicillin']).length, 1);
  assert.equal(matchingAllergies([{ substanceName: 'Metronidazole' }], ['Flagyl', 'metronidazole']).length, 1);
});

test('no false warning for unrelated medicine or inactive/refuted allergies', () => {
  assert.equal(matchingAllergies([{ substanceName: 'Penicillin' }], ['Paracetamol']).length, 0);
  assert.equal(matchingAllergies([{ substanceName: 'Peanuts' }], ['Amoxicillin']).length, 0);
  assert.equal(matchingAllergies([{ substanceName: 'Penicillin', clinicalStatus: 'resolved' }], ['Amoxicillin']).length, 0);
  assert.equal(matchingAllergies([{ substanceName: 'Penicillin', verificationStatus: 'refuted' }], ['Amoxicillin']).length, 0);
  assert.equal(matchingAllergies([{ substanceName: 'Penicillin' }], ['']).length, 0);
  assert.equal(isActiveAllergy({ substanceName: 'X' }), true);
});
