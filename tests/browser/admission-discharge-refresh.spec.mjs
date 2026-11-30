import assert from 'node:assert/strict';
import { expect, test } from '@playwright/test';

const baseURL = process.env.HMS_BASE_URL ?? 'http://localhost:3000';
const organizationId = 'a0000000-0000-4000-8000-000000000001';
const admissionId = 'a1000000-0000-4000-8000-000000000001';
const patientId = 'a2000000-0000-4000-8000-000000000001';
const encounterId = 'a3000000-0000-4000-8000-000000000001';
const dischargeId = 'a4000000-0000-4000-8000-000000000001';

function envelope(data) {
  return { success: true, data, error: null };
}

test('successful discharge remains confirmed when admission refresh temporarily fails', async ({ page }) => {
  const unexpectedApiRequests = [];
  const blockedExternalRequests = [];
  const dischargeRequests = [];
  let admissionReads = 0;
  const admission = {
    id: admissionId,
    encounterId,
    patientId,
    admissionNumber: 'SYN-ADM-001',
    admittedByStaffName: 'Synthetic Operator',
    admissionType: 'synthetic inpatient',
    admissionSource: 'synthetic test',
    admissionReason: 'AUTOMATED TEST FIXTURE ONLY',
    admittedAt: '2026-10-16T07:00:00.000Z',
    expectedDischargeAt: null,
    dischargedAt: null,
    dischargeDisposition: null,
    status: 'admitted',
    patientName: 'Synthetic Test Patient',
    medicalRecordNumber: 'SYN-ADM-001',
    patientDateOfBirth: null,
    patientSexAtBirth: null,
    facilityId: 'a5000000-0000-4000-8000-000000000001',
    facilityName: 'Synthetic Test Facility',
    departmentId: null,
    departmentName: null,
    encounterNumber: 'SYN-ENC-001',
    encounterType: 'synthetic inpatient',
    serviceType: null,
    encounterStatus: 'in_progress',
    attendingStaffName: null,
    currentBedAssignmentId: null,
    currentBedId: null,
    currentBedNumber: null,
    currentBedType: null,
    currentWardId: null,
    currentWardName: null,
    currentRoomId: null,
    currentRoomNumber: null,
    currentLocationId: null,
    currentLocationName: null,
    currentFacilityId: null,
    currentFacilityName: null,
    currentAssignmentStartsAt: null,
  };
  const discharge = {
    id: dischargeId,
    dischargedAt: '2026-10-16T10:30:00.000Z',
    disposition: 'synthetic test disposition',
    finalDiagnosisSummary: null,
    treatmentSummary: null,
    dischargeInstructions: null,
    followUpPlan: null,
    medicationSummary: null,
    conditionAtDischarge: null,
  };

  await page.addInitScript(() => {
    sessionStorage.setItem('hms-session', JSON.stringify({ accessToken: 'synthetic-discharge-ui-token' }));
  });

  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== baseURL) {
      blockedExternalRequests.push(request.url());
      await route.abort();
      return;
    }
    if (!url.pathname.startsWith('/api/')) {
      await route.continue();
      return;
    }

    if (url.pathname === '/api/v1/auth/context' && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        user: { username: 'synthetic-discharge-operator', email: null, displayName: 'Synthetic Discharge Operator' },
        role: { code: 'synthetic-discharge-operator', name: 'Synthetic Discharge Operator' },
        organizationId,
        organizationName: 'Synthetic Discharge Test Organization',
        permissions: ['admissions.read', 'discharges.read', 'discharges.create'],
      })) });
      return;
    }

    if (url.pathname === `/api/v1/admissions/${admissionId}` && request.method() === 'GET') {
      admissionReads += 1;
      if (admissionReads === 2) {
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'Synthetic admission refresh failed.' } }) });
        return;
      }
      if (admissionReads >= 3) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
          ...admission,
          status: 'discharged',
          dischargedAt: discharge.dischargedAt,
          dischargeDisposition: discharge.disposition,
        })) });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(admission)) });
      return;
    }

    if (url.pathname === `/api/v1/admissions/${admissionId}/discharge` && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(admissionReads >= 3 ? discharge : null)) });
      return;
    }

    if (url.pathname === `/api/v1/admissions/${admissionId}/discharge` && request.method() === 'POST') {
      dischargeRequests.push(JSON.parse(request.postData() ?? '{}'));
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(envelope(discharge)) });
      return;
    }

    // The admission page now shows the stay bill; a settled, zero bill is enough here.
    if (/^\/api\/v1\/billing\/admissions\/[^/]+\/settlement$/.test(url.pathname) && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { patientId: 'synthetic', charged: '0.00', credit: '0.00', balance: '0.00', needsPrice: 0, settled: true, approval: null } }) });
      return;
    }
    unexpectedApiRequests.push(`${request.method()} ${url.pathname}${url.search}`);
    await route.fulfill({ status: 501, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'Unexpected API request in synthetic discharge test.' } }) });
  });

  await page.goto(`/admissions/${admissionId}`);
  await expect(page.getByRole('heading', { name: 'SYN-ADM-001' })).toBeVisible();
  await page.getByRole('button', { name: 'Record discharge' }).click();
  await page.getByLabel('Discharged at').fill('2026-10-16T10:30');
  // Disposition is now a list (2026-11): pick the first real choice.
  const disposition = page.getByLabel('Disposition');
  await disposition.selectOption({ index: 1 });
  const chosenDisposition = await disposition.inputValue();
  await page.getByRole('button', { name: 'Confirm discharge' }).click();

  await expect(page.getByRole('alert').filter({ hasText: 'Synthetic admission refresh failed.' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Discharge recorded successfully.' })).toBeVisible();
  assert.equal(dischargeRequests.length, 1);
  assert.equal(dischargeRequests[0].disposition, chosenDisposition);

  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Discharged', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Record discharge' })).toHaveCount(0);
  assert.deepEqual(unexpectedApiRequests, []);
  assert.deepEqual(blockedExternalRequests, []);
});
