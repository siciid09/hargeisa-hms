import assert from 'node:assert/strict';
import { test, expect } from '@playwright/test';

const baseURL = process.env.HMS_BASE_URL ?? 'http://localhost:3000';
const organizationId = 'a0000000-0000-4000-8000-000000000001';
const patientId = 'a2000000-0000-4000-8000-000000000002';
const encounterId = 'b2000000-0000-4000-8000-000000000001';
const dispenseId = 'c2000000-0000-4000-8000-000000000001';

function envelope(data) {
  return { success: true, data, error: null };
}

test('an outpatient visit can be completed after a synthetic Pharmacy dispense', async ({ page }) => {
  const completionRequests = [];
  const encounterListReads = [];
  const unexpectedApiRequests = [];
  const blockedExternalRequests = [];
  const syntheticEncounter = {
    id: encounterId,
    patientId,
    encounterNumber: 'SYN-ENCOUNTER-0001',
    encounterType: 'synthetic outpatient visit',
    status: 'in_progress',
    startedAt: '2026-10-09T08:00:00.000Z',
    endedAt: null,
    facilityName: 'Synthetic Test Facility',
    departmentName: 'Synthetic Test Department',
    reasonForVisit: 'AUTOMATED TEST FIXTURE ONLY',
  };
  const syntheticDispense = {
    id: dispenseId,
    patientId,
    encounterId,
    medicationGenericName: 'Synthetic prior Pharmacy dispense',
    status: 'completed',
  };

  await page.addInitScript(() => {
    sessionStorage.setItem('hms-session', JSON.stringify({
      accessToken: 'synthetic-patient-journey-token',
      displayName: 'Synthetic Patient Journey Tester',
    }));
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

    const method = request.method();
    if (url.pathname === '/api/v1/auth/context' && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(envelope({
          user: { username: 'synthetic-journey-tester', email: null, displayName: 'Synthetic Patient Journey Tester' },
          role: { code: 'synthetic-test-role', name: 'Synthetic Test Role' },
          organizationId,
          organizationName: 'Synthetic UI Test Organization',
          permissions: ['patients.read', 'encounters.read', 'encounters.update', 'medication_dispenses.read'],
        })),
      });
      return;
    }

    if (url.pathname === `/api/v1/patients/${patientId}` && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(envelope({
          id: patientId,
          first_name: 'Synthetic',
          middle_name: 'Journey',
          last_name: 'Patient',
          medical_record_number: 'SYN-JOURNEY-0001',
          date_of_birth: '2000-01-01',
          status: 'active',
        })),
      });
      return;
    }

    if (url.pathname === '/api/v1/encounters' && method === 'GET') {
      encounterListReads.push(url.searchParams.get('patientId'));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(envelope([syntheticEncounter])),
      });
      return;
    }

    if (url.pathname === `/api/v1/encounters/${encounterId}` && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(syntheticEncounter)) });
      return;
    }

    if (url.pathname === '/api/v1/medication-dispenses' && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(envelope({ items: [syntheticDispense], total: 1 })),
      });
      return;
    }

    if (url.pathname === `/api/v1/encounters/${encounterId}` && method === 'PATCH') {
      const payload = JSON.parse(request.postData() ?? '{}');
      completionRequests.push(payload);
      syntheticEncounter.status = 'completed';
      syntheticEncounter.endedAt = payload.endedAt;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(syntheticEncounter)) });
      return;
    }

    unexpectedApiRequests.push(`${method} ${url.pathname}`);
    await route.fulfill({
      status: 501,
      contentType: 'application/json',
      body: JSON.stringify({ success: false, data: null, error: { message: 'Unexpected API request in synthetic patient-journey test.' } }),
    });
  });

  await page.goto(`/clinical/${patientId}`);
  await expect(page.getByRole('heading', { name: 'Synthetic Journey Patient' })).toBeVisible();
  await page.getByRole('button', { name: 'Encounters', exact: true }).click();
  await page.getByRole('button', { name: /SYN-ENCOUNTER-0001/ }).click();

  await expect(page.getByText('Synthetic prior Pharmacy dispense')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Complete encounter' })).toBeVisible();
  const completionRequest = page.waitForRequest((request) => (
    request.url().endsWith(`/api/v1/encounters/${encounterId}`) && request.method() === 'PATCH'
  ));
  await page.getByRole('button', { name: 'Complete encounter' }).click();
  await completionRequest;

  assert.equal(completionRequests.length, 1);
  assert.equal(completionRequests[0].status, 'completed');
  assert.equal(typeof completionRequests[0].endedAt, 'string');
  assert.equal(new Date(completionRequests[0].endedAt).toISOString(), completionRequests[0].endedAt);
  assert.ok(Date.parse(completionRequests[0].endedAt) >= Date.parse(syntheticEncounter.startedAt));
  assert.equal(syntheticEncounter.endedAt, completionRequests[0].endedAt);
  await expect(page.getByRole('button', { name: 'Complete encounter' })).toHaveCount(0);
  await expect(page.getByRole('article').getByText('Completed', { exact: true })).toBeVisible();
  expect(encounterListReads.length).toBeGreaterThanOrEqual(2, 'the encounter list reloads after completion');
  expect(unexpectedApiRequests).toEqual([]);
  expect(blockedExternalRequests).toEqual([]);
});
