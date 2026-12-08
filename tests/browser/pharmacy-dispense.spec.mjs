import assert from 'node:assert/strict';
import { test, expect } from '@playwright/test';

const baseURL = process.env.HMS_BASE_URL ?? 'http://localhost:3000';
const organizationId = 'a0000000-0000-4000-8000-000000000001';
const patientId = 'a2000000-0000-4000-8000-000000000001';
const medicationId = 'a3000000-0000-4000-8000-000000000001';
const eligibleRequestId = 'b1000000-0000-4000-8000-000000000001';
const ineligibleRequestId = 'b1000000-0000-4000-8000-000000000002';
const dispenseId = 'c1000000-0000-4000-8000-000000000001';

const eligibleRequest = {
  id: eligibleRequestId,
  prescriptionNumber: 'SYN-UI-REQUEST-ELIGIBLE',
  patientId,
  patientName: 'Synthetic UI Patient',
  medicalRecordNumber: 'SYN-UI-MRN-0001',
  medicationId,
  medicationGenericName: 'Synthetic UI medication',
  medicationStrength: 'Synthetic strength label',
  doseUnit: 'synthetic-test-unit',
  quantityPrescribed: 1,
  status: 'active',
  intent: 'order',
  instructions: 'AUTOMATED PLAYWRIGHT FIXTURE ONLY',
};

const ineligibleRequest = {
  ...eligibleRequest,
  id: ineligibleRequestId,
  prescriptionNumber: 'SYN-UI-REQUEST-INELIGIBLE',
  intent: 'proposal',
};

function envelope(data) {
  return { success: true, data, error: null };
}

test('Pharmacy records a synthetic dispense and refreshes the Dispenses tab', async ({ page }) => {
  const dispenseRequests = [];
  const dispenseListReads = [];
  const unexpectedApiRequests = [];
  const blockedExternalRequests = [];
  const dispenses = [];

  await page.addInitScript(() => {
    sessionStorage.setItem('hms-session', JSON.stringify({
      accessToken: 'synthetic-playwright-token',
      displayName: 'Synthetic Pharmacy Tester',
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
          user: { username: 'synthetic-pharmacy-tester', email: null, displayName: 'Synthetic Pharmacy Tester' },
          role: { code: 'synthetic-pharmacist', name: 'Synthetic Pharmacist' },
          organizationId,
          organizationName: 'Synthetic UI Test Organization',
          permissions: [
            'medication_requests.read',
            'medication_dispenses.read',
            'medication_dispenses.create',
          ],
        })),
      });
      return;
    }

    if (url.pathname === '/api/v1/medication-requests' && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(envelope({ items: [eligibleRequest, ineligibleRequest], total: 2, limit: 20, offset: 0 })),
      });
      return;
    }

    const requestDetail = url.pathname.match(/^\/api\/v1\/medication-requests\/([^/]+)$/);
    if (requestDetail && method === 'GET') {
      const row = requestDetail[1] === eligibleRequestId
        ? eligibleRequest
        : requestDetail[1] === ineligibleRequestId ? ineligibleRequest : null;
      if (!row) {
        unexpectedApiRequests.push(`${method} ${url.pathname}`);
        await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ success: false, data: null, error: { message: 'Unexpected synthetic request id.' } }) });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(row)) });
      return;
    }

    if (url.pathname === '/api/v1/inventory/dispensing-options' && method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(envelope({ hasLinkedItem: false, items: [], locations: [], balances: [] })),
      });
      return;
    }

    if (url.pathname === '/api/v1/medication-dispenses' && method === 'POST') {
      const body = request.postData() ?? '{}';
      const payload = JSON.parse(body);
      dispenseRequests.push(payload);
      const row = {
        id: dispenseId,
        medicationRequestId: payload.medicationRequestId,
        patientId: payload.patientId,
        patientName: 'Synthetic UI Patient',
        medicalRecordNumber: 'SYN-UI-MRN-0001',
        medicationId: payload.medicationId,
        medicationGenericName: 'Synthetic UI medication',
        quantity: payload.quantity,
        unit: payload.unit,
        status: 'completed',
        dispensedAt: '2026-10-09T08:00:00.000Z',
      };
      dispenses.unshift(row);
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(envelope(row)) });
      return;
    }

    if (url.pathname === '/api/v1/medication-dispenses' && method === 'GET') {
      dispenseListReads.push(url.search);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(envelope({ items: dispenses, total: dispenses.length, limit: 20, offset: 0 })),
      });
      return;
    }

    // Pay first (2026-11): the dispense form checks whether the prescription is paid; here it is.
    if (/^\/api\/v1\/billing\/prescriptions\/[^/]+\/pay-status$/.test(url.pathname) && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ state: 'paid' })) });
      return;
    }

    unexpectedApiRequests.push(`${method} ${url.pathname}${url.search}`);
    await route.fulfill({
      status: 501,
      contentType: 'application/json',
      body: JSON.stringify({ success: false, data: null, error: { message: 'Unexpected API request in the local UI fixture.' } }),
    });
  });

  await page.goto('/pharmacy?tab=orders');
  await expect(page.getByRole('heading', { name: 'Pharmacy & Medication Management' })).toBeVisible();

  await page.getByRole('button', { name: /SYN-UI-REQUEST-INELIGIBLE/ }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Record dispense' })).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Record dispense' }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Record medication dispense' })).toBeVisible();
  await dialog.getByLabel('I checked the patient’s allergies').check(); // safety step added 2026-11
  await dialog.getByLabel('Quantity dispensed').fill('1');
  // Unit is now a list (2026-11): pick the first real choice.
  const unitField = dialog.getByLabel('Unit');
  await unitField.selectOption({ index: 1 });
  const chosenUnit = await unitField.inputValue();

  const createRequest = page.waitForRequest((request) => request.url().includes('/api/v1/medication-dispenses') && request.method() === 'POST');
  await dialog.getByRole('button', { name: 'Record dispense' }).click();
  await createRequest;

  assert.equal(dispenseRequests.length, 1, 'the UI submitted exactly one dispense request');
  assert.deepEqual(dispenseRequests[0], {
    medicationRequestId: eligibleRequestId,
    patientId,
    medicationId,
    encounterId: null,
    quantity: 1,
    unit: chosenUnit,
    daysSupply: null,
  });

  await expect(page.getByRole('status').filter({ hasText: 'Medication dispense recorded.' })).toBeVisible();
  const dispensesTab = page.getByRole('button', { name: 'Dispenses' });
  await expect(dispensesTab).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: /Synthetic UI medication/ })).toBeVisible();
  expect(dispenseListReads).toHaveLength(1);
  expect(unexpectedApiRequests).toEqual([]);
  expect(blockedExternalRequests).toEqual([]);
});
