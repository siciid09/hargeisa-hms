import assert from 'node:assert/strict';
import { expect, test } from '@playwright/test';

const baseURL = 'http://localhost:3000';
const organizationId = 'a0000000-0000-4000-8000-000000000001';
const eventId = 'a1000000-0000-4000-8000-000000000001';
const patientId = 'a2000000-0000-4000-8000-000000000001';
const encounterId = 'a3000000-0000-4000-8000-000000000001';
const admissionId = 'a4000000-0000-4000-8000-000000000001';
const permissionSet = ['emergency_events.read', 'emergency_events.create', 'emergency_events.update', 'admissions.read', 'admissions.create', 'admissions.update'];
const pending = {
  id: eventId, encounterId, patientId, eventType: 'emergency', workflowStatus: 'in_care', requestedDisposition: null,
  disposition: null, version: 1, startedAt: '2026-10-18T08:00:00.000Z', endedAt: null, closedAt: null,
};
const admission = {
  id: admissionId, encounterId, patientId, admissionNumber: 'ADM-000001', status: 'admitted', admittedAt: '2026-10-18T08:01:00.000Z',
};
function envelope(data) { return { success: true, data, error: null }; }

test('Emergency admitted handoff retains admission identity after acknowledgement failure and retries without duplicate create', async ({ page }) => {
  const unexpectedRequests = [];
  const externalRequests = [];
  const admissionCreates = [];
  const acknowledgements = [];
  let dispositionRequested = false;
  let dispositionAcknowledged = false;

  await page.addInitScript(() => {
    sessionStorage.setItem('hms-session', JSON.stringify({ accessToken: 'synthetic-emergency-handoff-token', displayName: 'Synthetic Emergency Operator' }));
  });
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== baseURL) { externalRequests.push(request.url()); await route.abort(); return; }
    if (!url.pathname.startsWith('/api/')) { await route.continue(); return; }
    if (url.pathname === '/api/v1/auth/context' && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        user: { username: 'synthetic-emergency-operator', email: null, displayName: 'Synthetic Emergency Operator' },
        role: { code: 'synthetic-emergency-operator', name: 'Synthetic Emergency Operator' }, organizationId,
        organizationName: 'Synthetic Emergency Organization', permissions: permissionSet,
      })) });
      return;
    }
    if (url.pathname === '/api/v1/emergency-events' && request.method() === 'GET') {
      if (dispositionAcknowledged) { await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope([])) }); return; }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope([{
        ...pending,
        workflowStatus: dispositionRequested ? 'disposition_pending' : 'in_care',
        requestedDisposition: dispositionRequested ? 'admitted' : null,
        version: dispositionRequested ? 2 : 1,
      }])) });
      return;
    }
    if (url.pathname === `/api/v1/emergency-events/${eventId}/triage-assessments` && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ items: [] })) }); return;
    }
    if (url.pathname === `/api/v1/emergency-events/${eventId}/history` && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ items: [] })) }); return;
    }
    if (url.pathname === `/api/v1/emergency-events/${eventId}/disposition` && request.method() === 'POST') {
      assert.deepEqual(JSON.parse(request.postData() ?? '{}'), { disposition: 'admitted', expectedVersion: 1, reason: '' });
      dispositionRequested = true;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ ...pending, workflowStatus: 'disposition_pending', requestedDisposition: 'admitted', version: 2 })) }); return;
    }
    if (url.pathname === `/api/v1/encounters/${encounterId}/admissions` && request.method() === 'GET') {
      await new Promise((resolve) => setTimeout(resolve, 200));
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope([])) }); return;
    }
    if (url.pathname === '/api/v1/admissions' && request.method() === 'POST') {
      admissionCreates.push({ key: request.headers()['idempotency-key'], body: JSON.parse(request.postData() ?? '{}') });
      if (admissionCreates.length === 1) {
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'Synthetic admission response lost after commit.' } }) }); return;
      }
      assert.equal(admissionCreates[1].key, admissionCreates[0].key, 'ambiguous admission creation retry reuses the original idempotency key');
      assert.deepEqual(admissionCreates[1].body, admissionCreates[0].body, 'ambiguous admission creation retry reuses the identical request body');
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(envelope(admission)) }); return;
    }
    if (url.pathname === `/api/v1/emergency-events/${eventId}/disposition-acknowledgement` && request.method() === 'POST') {
      acknowledgements.push({ key: request.headers()['idempotency-key'], body: JSON.parse(request.postData() ?? '{}') });
      if (acknowledgements.length === 1) {
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'Synthetic acknowledgement outage.' } }) }); return;
      }
      dispositionAcknowledged = true;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ ...pending, workflowStatus: 'closed', requestedDisposition: null, disposition: 'admitted', version: 3 })) }); return;
    }
    unexpectedRequests.push(`${request.method()} ${url.pathname}${url.search}`);
    await route.fulfill({ status: 501, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'Unexpected API request in Emergency admission handoff test.' } }) });
  });

  await page.goto('/emergency');
  await expect(page.getByRole('heading', { name: 'Emergency & Triage' })).toBeVisible();
  await expect(page.getByText('Patient', { exact: false }).filter({ hasText: patientId })).toBeVisible();
  await page.getByLabel('Requested outcome').selectOption('admitted');
  await page.getByRole('button', { name: 'Request disposition' }).click();
  await expect(page.locator('[aria-label="Emergency admission handoff"]')).toBeVisible();
  await expect(page.locator('input[placeholder="Owner module record UUID"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Acknowledge owner record' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create admission and acknowledge' })).toBeDisabled();
  await page.getByRole('button', { name: 'Find matching admission' }).click();
  await expect(page.getByRole('button', { name: 'Finding matching admissions…' })).toBeVisible();
  await expect(page.getByText('No matching admission exists yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create admission and acknowledge' })).toBeEnabled();
  await page.getByRole('button', { name: 'Create admission and acknowledge' }).click();

  await expect(page.getByRole('alert').filter({ hasText: 'Synthetic admission response lost after commit.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry admission creation' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Create admission and acknowledge' })).toHaveCount(0);
  assert.equal(admissionCreates.length, 1, 'the first ambiguous creation attempt was sent once');
  assert.equal(typeof admissionCreates[0].key, 'string');
  assert.ok(admissionCreates[0].key.length >= 8);

  await page.getByRole('button', { name: 'Retry admission creation' }).click();

  await expect(page.getByRole('alert').filter({ hasText: 'Synthetic acknowledgement outage.' })).toBeVisible();
  await expect(page.getByText(admissionId, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry acknowledgement' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Create admission and acknowledge' })).toBeDisabled();
  assert.equal(admissionCreates.length, 2, 'one ambiguous create and one replay attempt were sent');
  assert.deepEqual(admissionCreates[0].body, { encounterId, patientId, admittedAt: admissionCreates[0].body.admittedAt });
  assert.equal(typeof admissionCreates[0].body.admittedAt, 'string');
  assert.equal(admissionCreates[1].key, admissionCreates[0].key);
  assert.deepEqual(admissionCreates[1].body, admissionCreates[0].body);
  assert.equal(typeof acknowledgements[0].key, 'string');
  assert.ok(acknowledgements[0].key.length > 0);
  assert.deepEqual(acknowledgements.map(({ body }) => body), [{ resourceId: admissionId }]);

  await page.getByRole('button', { name: 'Retry acknowledgement' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Admission verified and Emergency disposition acknowledged.' })).toBeVisible();
  assert.equal(admissionCreates.length, 2, 'retrying acknowledgement does not submit admission creation again');
  assert.deepEqual(acknowledgements.map(({ body }) => body), [{ resourceId: admissionId }, { resourceId: admissionId }]);
  assert.equal(acknowledgements[1].key, acknowledgements[0].key, 'an ambiguous acknowledgement retry reuses its original idempotency key');
  assert.deepEqual(unexpectedRequests, []);
  assert.deepEqual(externalRequests, []);
});

test('Emergency admitted handoff can select a scoped existing admission without creating another', async ({ page }) => {
  const unexpectedRequests = [];
  const externalRequests = [];
  const admissionCreates = [];
  const selectedResources = [];
  let dispositionAcknowledged = false;
  await page.addInitScript(() => {
    sessionStorage.setItem('hms-session', JSON.stringify({ accessToken: 'synthetic-emergency-handoff-token', displayName: 'Synthetic Emergency Operator' }));
  });
  await page.route('**/*', async (route) => {
    const request = route.request(); const url = new URL(request.url());
    if (url.origin !== baseURL) { externalRequests.push(request.url()); await route.abort(); return; }
    if (!url.pathname.startsWith('/api/')) { await route.continue(); return; }
    if (url.pathname === '/api/v1/auth/context' && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        user: { username: 'synthetic-emergency-operator', email: null, displayName: 'Synthetic Emergency Operator' },
        role: { code: 'synthetic-emergency-operator', name: 'Synthetic Emergency Operator' }, organizationId,
        organizationName: 'Synthetic Emergency Organization', permissions: permissionSet,
      })) }); return;
    }
    if (url.pathname === '/api/v1/emergency-events' && request.method() === 'GET') {
      if (dispositionAcknowledged) { await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope([])) }); return; }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope([{ ...pending, workflowStatus: 'disposition_pending', requestedDisposition: 'admitted', version: 2 }])) }); return;
    }
    if (url.pathname === `/api/v1/emergency-events/${eventId}/triage-assessments` && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ items: [] })) }); return;
    }
    if (url.pathname === `/api/v1/emergency-events/${eventId}/history` && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ items: [] })) }); return;
    }
    if (url.pathname === `/api/v1/encounters/${encounterId}/admissions` && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope([admission])) }); return;
    }
    if (url.pathname === '/api/v1/admissions' && request.method() === 'POST') {
      admissionCreates.push(JSON.parse(request.postData() ?? '{}'));
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(envelope(admission)) }); return;
    }
    if (url.pathname === `/api/v1/emergency-events/${eventId}/disposition-acknowledgement` && request.method() === 'POST') {
      selectedResources.push(JSON.parse(request.postData() ?? '{}'));
      dispositionAcknowledged = true;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ ...pending, workflowStatus: 'closed', requestedDisposition: null, disposition: 'admitted', version: 3 })) }); return;
    }
    unexpectedRequests.push(`${request.method()} ${url.pathname}${url.search}`);
    await route.fulfill({ status: 501, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'Unexpected API request in Emergency admission handoff test.' } }) });
  });

  await page.goto('/emergency');
  await expect(page.getByRole('heading', { name: 'Emergency & Triage' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Find matching admission' })).toBeVisible();
  await page.getByRole('button', { name: 'Find matching admission' }).click();
  await expect(page.getByRole('button', { name: 'Select and acknowledge' })).toBeVisible();
  await page.getByRole('button', { name: 'Select and acknowledge' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Admission verified and Emergency disposition acknowledged.' })).toBeVisible();
  assert.deepEqual(selectedResources, [{ resourceId: admissionId }]);
  assert.deepEqual(admissionCreates, [], 'selecting an existing admission does not create a duplicate');
  assert.deepEqual(unexpectedRequests, []);
  assert.deepEqual(externalRequests, []);
});
