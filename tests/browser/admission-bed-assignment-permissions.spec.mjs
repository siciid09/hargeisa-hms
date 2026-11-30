import assert from 'node:assert/strict';
import { expect, test } from '@playwright/test';

const baseURL = process.env.HMS_BASE_URL ?? 'http://localhost:3000';
const organizationId = 'b0000000-0000-4000-8000-000000000001';
const admissionId = 'b1000000-0000-4000-8000-000000000001';

function envelope(data) {
  return { success: true, data, error: null };
}

function admissionFixture() {
  return {
    id: admissionId,
    encounterId: 'b2000000-0000-4000-8000-000000000001',
    patientId: 'b3000000-0000-4000-8000-000000000001',
    admissionNumber: 'SYN-BED-001',
    admittedByStaffName: 'Synthetic Operator',
    admissionType: 'synthetic inpatient',
    admissionSource: 'synthetic test',
    admissionReason: 'AUTOMATED TEST FIXTURE ONLY',
    admittedAt: '2026-10-16T07:00:00.000Z',
    expectedDischargeAt: null,
    dischargedAt: null,
    dischargeDisposition: null,
    status: 'admitted',
    patientName: 'Synthetic Bed Test Patient',
    medicalRecordNumber: 'SYN-BED-001',
    patientDateOfBirth: null,
    patientSexAtBirth: null,
    facilityId: 'b4000000-0000-4000-8000-000000000001',
    facilityName: 'Synthetic Bed Facility',
    departmentId: null,
    departmentName: null,
    encounterNumber: 'SYN-BED-ENC-001',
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
}

async function openAdmission(page, { permissions, organizationWidePermissions }) {
  const apiRequests = [];
  const blockedExternalRequests = [];
  const bed = {
    id: 'b5000000-0000-4000-8000-000000000001',
    facilityName: 'Synthetic Bed Facility',
    wardName: 'Synthetic Ward',
    roomNumber: 'SYN-1',
    bedNumber: 'SYN-1',
    bedType: 'synthetic test bed',
  };

  await page.addInitScript(() => {
    sessionStorage.setItem('hms-session', JSON.stringify({ accessToken: 'synthetic-bed-ui-token' }));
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

    apiRequests.push({ method: request.method(), path: url.pathname });
    if (url.pathname === '/api/v1/auth/context' && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        user: { username: 'synthetic-bed-operator', email: null, displayName: 'Synthetic Bed Operator' },
        role: { code: 'synthetic-bed-operator', name: 'Synthetic Bed Operator' },
        organizationId,
        organizationName: 'Synthetic Bed Test Organization',
        permissions,
        organizationWidePermissions,
      })) });
      return;
    }
    if (url.pathname === `/api/v1/admissions/${admissionId}` && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(admissionFixture())) });
      return;
    }
    if (url.pathname === '/api/v1/beds' && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope([bed])) });
      return;
    }

    await route.fulfill({ status: 501, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'Unexpected API request in synthetic bed-assignment test.' } }) });
  });

  await page.goto(`/admissions/${admissionId}`);
  await expect(page.getByRole('heading', { name: 'SYN-BED-001' })).toBeVisible();
  return { apiRequests, blockedExternalRequests };
}

test('scoped-only bed permissions do not expose organization-wide assignment controls', async ({ page }) => {
  const { apiRequests, blockedExternalRequests } = await openAdmission(page, {
    permissions: ['admissions.read', 'bed_assignments.create', 'bed_assignments.read', 'beds.read'],
    organizationWidePermissions: ['admissions.read'],
  });

  await expect(page.getByRole('button', { name: 'Assign or change bed' })).toHaveCount(0);
  await expect(page.getByText('Bed assignment requires organization-wide bed_assignments.create access.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Bed assignment history' })).toHaveCount(0);
  assert.equal(apiRequests.some((request) => request.path.includes('/bed-assignments') || request.path === '/api/v1/beds'), false);
  assert.deepEqual(blockedExternalRequests, []);
});

test('organization-wide create without organization-wide bed read explains the prerequisite', async ({ page }) => {
  const { apiRequests, blockedExternalRequests } = await openAdmission(page, {
    permissions: ['admissions.read', 'bed_assignments.create', 'beds.read'],
    organizationWidePermissions: ['admissions.read', 'bed_assignments.create'],
  });

  await expect(page.getByRole('button', { name: 'Assign or change bed' })).toHaveCount(0);
  await expect(page.getByText('Bed assignment also requires organization-wide beds.read access to choose an available bed.')).toBeVisible();
  assert.equal(apiRequests.some((request) => request.path === '/api/v1/beds'), false);
  assert.deepEqual(blockedExternalRequests, []);
});

test('organization-wide bed placement access opens the available-bed selector', async ({ page }) => {
  const { apiRequests, blockedExternalRequests } = await openAdmission(page, {
    permissions: ['admissions.read', 'bed_assignments.create', 'beds.read'],
    organizationWidePermissions: ['admissions.read', 'bed_assignments.create', 'beds.read'],
  });

  await page.getByRole('button', { name: 'Assign or change bed' }).click();
  await expect(page.getByRole('dialog', { name: 'Assign a bed' })).toBeVisible();
  await expect(page.getByLabel('Available bed')).toContainText('Synthetic Bed Facility');
  assert.equal(apiRequests.some((request) => request.path === '/api/v1/beds'), true);
  assert.equal(apiRequests.some((request) => request.method === 'POST' && request.path.includes('/bed-assignments')), false);
  assert.deepEqual(blockedExternalRequests, []);
});

