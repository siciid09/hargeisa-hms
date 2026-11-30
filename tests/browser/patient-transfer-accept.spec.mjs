import assert from 'node:assert/strict';
import { test, expect } from '@playwright/test';

const baseURL = process.env.HMS_BASE_URL ?? 'http://localhost:3000';
const organizationId = 'a0000000-0000-4000-8000-000000000001';
const admissionId = 'a1000000-0000-4000-8000-000000000001';
const encounterId = 'a2000000-0000-4000-8000-000000000001';
const transferId = 'a3000000-0000-4000-8000-000000000001';
const message = "You do not have permission to perform this action. Required permission: 'patient_transfers.accept'.";

function envelope(data) { return { success: true, data, error: null }; }

async function installAdmissionFixture(page, permissions, patchStatus = 403) {
  const patchRequests = [];
  const unexpectedRequests = [];
  const externalRequests = [];
  await page.addInitScript(() => {
    sessionStorage.setItem('hms-session', JSON.stringify({ accessToken: 'synthetic-transfer-token', displayName: 'Synthetic Transfer Tester' }));
  });

  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== baseURL) {
      externalRequests.push(request.url());
      await route.abort();
      return;
    }
    if (!url.pathname.startsWith('/api/')) { await route.continue(); return; }

    if (url.pathname === '/api/v1/auth/context' && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        user: { username: 'synthetic-transfer-tester', email: null, displayName: 'Synthetic Transfer Tester' },
        role: { code: 'synthetic-admin', name: 'Synthetic Administrator' },
        organizationId,
        organizationName: 'Synthetic UI Test Organization',
        permissions,
      })) });
      return;
    }
    if (url.pathname === `/api/v1/admissions/${admissionId}` && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        id: admissionId,
        encounterId,
        patientId: 'a4000000-0000-4000-8000-000000000001',
        admissionNumber: 'SYN-ADM-0001',
        admittedByStaffName: 'Synthetic staff',
        admissionType: 'synthetic test',
        admissionSource: null,
        admissionReason: 'AUTOMATED PLAYWRIGHT FIXTURE ONLY',
        admittedAt: '2026-10-10T08:00:00.000Z',
        expectedDischargeAt: null,
        dischargedAt: null,
        dischargeDisposition: null,
        status: 'admitted',
        patientName: 'Synthetic Transfer Patient',
        medicalRecordNumber: 'SYN-TRANSFER-0001',
        patientDateOfBirth: null,
        patientSexAtBirth: null,
        facilityId: 'a5000000-0000-4000-8000-000000000001',
        facilityName: 'Synthetic Test Facility',
        departmentId: null,
        departmentName: null,
        encounterNumber: 'SYN-ENC-0001',
        encounterType: 'inpatient',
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
      })) });
      return;
    }
    if (url.pathname === `/api/v1/encounters/${encounterId}/transfers` && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope([{
        id: transferId,
        transferNumber: 'SYN-TRANSFER-0001',
        transferType: 'synthetic test',
        priority: null,
        fromFacilityId: null,
        toFacilityId: null,
        fromDepartmentId: null,
        toDepartmentId: null,
        fromLocationId: null,
        toLocationId: null,
        fromBedId: null,
        toBedId: null,
        reason: 'AUTOMATED PLAYWRIGHT FIXTURE ONLY',
        clinicalSummary: null,
        transportRequirements: null,
        status: 'requested',
        requestedAt: '2026-10-10T08:00:00.000Z',
        requestedByStaffId: null,
        acceptedAt: null,
        departedAt: null,
        arrivedAt: null,
        completedAt: null,
        cancellationReason: null,
      }])) });
      return;
    }
    if (url.pathname === `/api/v1/patient-transfers/${transferId}` && request.method() === 'PATCH') {
      patchRequests.push(JSON.parse(request.postData() ?? '{}'));
      await route.fulfill({ status: patchStatus, contentType: 'application/json', body: JSON.stringify({
        success: false, data: null, error: { message },
      }) });
      return;
    }

    unexpectedRequests.push(`${request.method()} ${url.pathname}${url.search}`);
    await route.fulfill({ status: 501, contentType: 'application/json', body: JSON.stringify({
      success: false, data: null, error: { message: 'Unexpected request in synthetic transfer test.' },
    }) });
  });

  await page.goto(`/admissions/${admissionId}`);
  await expect(page.getByRole('heading', { name: 'SYN-ADM-0001' })).toBeVisible(); // also in the breadcrumb
  await expect(page.getByRole('heading', { name: 'Transfers' })).toBeVisible();
  return { patchRequests, unexpectedRequests, externalRequests };
}

test('Accept requires its dedicated permission and reports API denial visibly', async ({ page }) => {
  const fixture = await installAdmissionFixture(page, ['admissions.read', 'patient_transfers.read', 'patient_transfers.accept']);
  await expect(page.getByRole('button', { name: 'Accept' })).toBeVisible();
  await page.getByRole('button', { name: 'Accept' }).click();
  await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible();
  assert.deepEqual(fixture.patchRequests, [{ status: 'accepted', cancellationReason: null }]);
  assert.deepEqual(fixture.unexpectedRequests, []);
  assert.deepEqual(fixture.externalRequests, []);
});

test('generic update permission alone does not expose the Accept action', async ({ page }) => {
  const fixture = await installAdmissionFixture(page, ['admissions.read', 'patient_transfers.read', 'patient_transfers.update']);
  await expect(page.getByRole('button', { name: 'Accept' })).toHaveCount(0);
  assert.deepEqual(fixture.patchRequests, []);
  assert.deepEqual(fixture.unexpectedRequests, []);
  assert.deepEqual(fixture.externalRequests, []);
});
