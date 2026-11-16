import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

test('Nursing census displays an assigned bed ward within the admission organization across its facilities', async () => {
  const service = await readFile(new URL('../src/modules/nursing/nursing-workflow.service.ts', import.meta.url), 'utf8');
  const admissionRepository = await readFile(new URL('../src/modules/admissions/admission.repository.ts', import.meta.url), 'utf8');
  const censusQuery = service.slice(service.indexOf('export async function listNursingCensus'), service.indexOf('export async function listNursingWorkspaceQueues'));

  assert.match(censusQuery, /JOIN hms\.facilities f ON f\.id=e\.facility_id AND f\.organization_id=\$1/);
  assert.match(censusQuery, /bed_ward\.id=b\.ward_id AND bed_facility\.organization_id=\$1/);
  assert.match(censusQuery, /LEFT JOIN hms\.wards w ON w\.id=b\.ward_id/);
  assert.match(censusQuery, /LEFT JOIN hms\.rooms r ON r\.id=b\.room_id AND r\.ward_id=w\.id/);
  assert.doesNotMatch(censusQuery, /w\.facility_id=f\.id/);
  assert.match(admissionRepository, /f2\.organization_id = f\.organization_id/);
});
