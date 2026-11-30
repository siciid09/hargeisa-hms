import assert from 'node:assert/strict';
import { expect, test } from '@playwright/test';

const baseURL = process.env.HMS_BASE_URL ?? 'http://localhost:3000';
const organizationId = 'a0000000-0000-4000-8000-000000000001';
const queueId = 'a1000000-0000-4000-8000-000000000001';
const patientId = 'a2000000-0000-4000-8000-000000000001';
const facilityId = 'a3000000-0000-4000-8000-000000000001';
const departmentId = 'a4000000-0000-4000-8000-000000000001';
const createdQueueId = 'a1000000-0000-4000-8000-000000000002';
const facility = { id: facilityId, code: 'SYN-FAC', name: 'Synthetic Test Facility', active: true };
const department = { id: departmentId, facilityId, code: 'SYN-DEP', name: 'Synthetic Reception', active: true };

const queue = { id: queueId, facilityId, departmentId, locationId: null, name: 'Synthetic Reception Queue', active: true };
const entry = {
  id: 'a5000000-0000-4000-8000-000000000001',
  queueId,
  patientId,
  appointmentId: 'a6000000-0000-4000-8000-000000000001',
  encounterId: null,
  ticketNumber: 'SYN-Q-001',
  priority: 'normal',
  status: 'waiting',
  joinedAt: '2026-10-16T06:00:00.000Z',
  calledAt: null,
  serviceStartedAt: null,
  completedAt: null,
};

function envelope(data, meta) {
  return { success: true, data, ...(meta ? { meta } : {}) };
}

async function installApiFixtures(page, {
  queues = [queue],
  entries = [entry],
  holdQueueList = false,
  holdQueueCreate = false,
  failQueueReads = false,
  rejectQueueCreate = false,
  rejectQueueRename = false,
  denyQueueRename = false,
  failFacilityReads = false,
  failDepartmentReads = false,
  facilities = [facility],
  departments = [department],
  permissions = ['queues.read', 'queue_entries.read', 'patients.read'],
  organizationWidePermissions = ['queues.read', 'queue_entries.read', 'patients.read'],
} = {}) {
  const unexpectedApiRequests = [];
  const blockedExternalRequests = [];
  let queueListRequests = 0;
  let queueCreateRequests = 0;
  let queueUpdateRequests = 0;
  let departmentListRequests = 0;
  let departmentFailuresRemaining = failDepartmentReads ? 1 : 0;
  let shouldRejectQueueCreate = rejectQueueCreate;
  let shouldRejectQueueRename = rejectQueueRename;
  let shouldDenyQueueRename = denyQueueRename;
  let facilityFailuresRemaining = failFacilityReads ? 1 : 0;
  const departmentFacilityQueries = [];
  let queueRecords = [...queues];
  let queueDetails = [...queues];
  const createdPayloads = [];
  const updatedPayloads = [];
  let releaseQueueList = () => {};
  const queueListGate = new Promise((resolve) => { releaseQueueList = resolve; });
  let releaseQueueCreate = () => {};
  const queueCreateGate = new Promise((resolve) => { releaseQueueCreate = resolve; });
  let shouldFailQueueReads = failQueueReads;

  await page.addInitScript(() => {
    sessionStorage.setItem('hms-session', JSON.stringify({ accessToken: 'synthetic-queue-ui-token' }));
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
        user: { username: 'synthetic-queue-operator', email: null, displayName: 'Synthetic Queue Operator' },
        role: { code: 'synthetic-queue-operator', name: 'Synthetic Queue Operator' },
        organizationId,
        organizationName: 'Synthetic Queue Test Organization',
        permissions,
        organizationWidePermissions,
      })) });
      return;
    }

    if (url.pathname === '/api/v1/queues' && request.method() === 'GET') {
      queueListRequests += 1;
      if (shouldFailQueueReads) {
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'Synthetic queue service unavailable.' } }) });
        return;
      }
      if (holdQueueList) await queueListGate;
      const filtered = url.searchParams.get('active') === 'true'
        ? queueRecords.filter((item) => item.active)
        : url.searchParams.get('active') === 'false' ? queueRecords.filter((item) => !item.active) : queueRecords;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(filtered, {
        total: filtered.length,
        page: Number(url.searchParams.get('page') || 1),
        limit: Number(url.searchParams.get('limit') || 50),
        totalPages: filtered.length ? 1 : 0,
      })) });
      return;
    }

    if (url.pathname === '/api/v1/facilities' && request.method() === 'GET') {
      if (facilityFailuresRemaining > 0) {
        facilityFailuresRemaining -= 1;
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'Synthetic facility lookup failed.' } }) });
        return;
      }
      const filtered = url.searchParams.get('active') === 'true' ? facilities.filter((item) => item.active) : facilities;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(filtered, { total: filtered.length, page: 1, limit: 100, totalPages: filtered.length ? 1 : 0 })) });
      return;
    }

    if (url.pathname === '/api/v1/departments' && request.method() === 'GET') {
      departmentListRequests += 1;
      departmentFacilityQueries.push(url.searchParams.get('facilityId'));
      if (departmentFailuresRemaining > 0) {
        departmentFailuresRemaining -= 1;
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'Synthetic department lookup failed.' } }) });
        return;
      }
      const filtered = departments.filter((item) => item.facilityId === url.searchParams.get('facilityId') && (url.searchParams.get('active') !== 'true' || item.active));
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(filtered, { total: filtered.length, page: 1, limit: 100, totalPages: filtered.length ? 1 : 0 })) });
      return;
    }

    if (url.pathname === '/api/v1/queues' && request.method() === 'POST') {
      queueCreateRequests += 1;
      if (holdQueueCreate) await queueCreateGate;
      if (shouldRejectQueueCreate) {
        await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'Queue creation is not authorized for this scope.' } }) });
        return;
      }
      const payload = request.postDataJSON();
      createdPayloads.push(payload);
      const created = { id: createdQueueId, facilityId: payload.facilityId, departmentId: payload.departmentId, locationId: null, name: payload.name, active: true };
      queueRecords = [...queueRecords, created];
      queueDetails = [...queueDetails, created];
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(envelope(created)) });
      return;
    }

    const queueDetailPath = url.pathname.match(/^\/api\/v1\/queues\/([^/]+)$/);
    if (queueDetailPath && request.method() === 'GET') {
      const selected = queueDetails.find((item) => item.id === queueDetailPath[1]);
      await route.fulfill({ status: selected ? 200 : 404, contentType: 'application/json', body: JSON.stringify(selected ? envelope(selected) : { success: false, error: { message: 'Queue not found.' } }) });
      return;
    }

    if (queueDetailPath && request.method() === 'PATCH') {
      queueUpdateRequests += 1;
      const payload = request.postDataJSON();
      updatedPayloads.push(payload);
      if (shouldDenyQueueRename) {
        await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'Queue rename is not authorized.' } }) });
        return;
      }
      if (shouldRejectQueueRename) {
        await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'Queue name is invalid.' } }) });
        return;
      }
      queueDetails = queueDetails.map((item) => item.id === queueDetailPath[1] ? { ...item, name: payload.name } : item);
      queueRecords = queueRecords.map((item) => item.id === queueDetailPath[1] ? { ...item, name: payload.name } : item);
      const updated = queueDetails.find((item) => item.id === queueDetailPath[1]);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(updated)) });
      return;
    }

    if (/^\/api\/v1\/queues\/[^/]+\/entries$/.test(url.pathname) && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(entries, {
        total: entries.length,
        page: Number(url.searchParams.get('page') || 1),
        limit: Number(url.searchParams.get('limit') || 50),
        totalPages: entries.length ? 1 : 0,
      })) });
      return;
    }

    // The queue page now also shows the live board (counts and who is waiting); an empty board here.
    const boardPath = url.pathname.match(/^\/api\/v1\/queues\/([^/]+)\/board$/);
    if (boardPath && request.method() === 'GET') {
      const selected = queueDetails.find((item) => item.id === boardPath[1]) ?? queueRecords.find((item) => item.id === boardPath[1]);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        queue: selected ?? { id: boardPath[1] }, mine: false, oldestWaitingAt: null,
        counts: { waiting: 0, called: 0, inService: 0, completedToday: 0, noShowToday: 0 }, entries: [],
      })) });
      return;
    }

    unexpectedApiRequests.push(`${request.method()} ${url.pathname}${url.search}`);
    await route.fulfill({ status: 501, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'Unexpected API request in synthetic queue test.' } }) });
  });

  return {
    unexpectedApiRequests,
    blockedExternalRequests,
    get queueListRequests() { return queueListRequests; },
    get queueCreateRequests() { return queueCreateRequests; },
    get queueUpdateRequests() { return queueUpdateRequests; },
    get departmentListRequests() { return departmentListRequests; },
    departmentFacilityQueries,
    createdPayloads,
    updatedPayloads,
    releaseQueueList,
    releaseQueueCreate,
    allowQueueReads: () => { shouldFailQueueReads = false; },
    allowQueueCreate: () => { shouldRejectQueueCreate = false; },
    allowQueueRename: () => { shouldRejectQueueRename = false; },
    allowQueueRenameAuthorization: () => { shouldDenyQueueRename = false; },
    allowFacilityReads: () => { facilityFailuresRemaining = 0; },
  };
}

test('queues workspace lists queues and displays existing queue details and entries', async ({ page }) => {
  const fixtures = await installApiFixtures(page, { holdQueueList: true });
  await page.goto('/queues');

  await expect(page.getByRole('heading', { name: 'Queue Management' })).toBeVisible();
  try {
    await expect(page.getByRole('status').filter({ hasText: 'Loading queues' })).toBeVisible();
  } finally {
    fixtures.releaseQueueList();
  }
  await expect(page.getByRole('link', { name: 'Queue Management' })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', { name: /Synthetic Reception Queue/ }).click();
  await expect(page.getByRole('heading', { name: 'Synthetic Reception Queue' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'SYN-Q-001' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'waiting' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open patient record' })).toHaveAttribute('href', `/patients/${patientId}`);
  await expect(page.getByRole('button', { name: /Call next|Complete|Cancel|Delete/i })).toHaveCount(0);
  assert.deepEqual(fixtures.unexpectedApiRequests, []);
  assert.deepEqual(fixtures.blockedExternalRequests, []);
});

test('authorized staff can create a queue using an active facility and its matching department', async ({ page }) => {
  const fixtures = await installApiFixtures(page, {
    permissions: ['queues.read', 'queue_entries.read', 'patients.read', 'queues.create', 'departments.read'],
    organizationWidePermissions: ['queues.read', 'queue_entries.read', 'patients.read', 'facilities.read'],
  });
  await page.goto('/queues');
  await page.getByRole('button', { name: 'New queue' }).click();
  await page.getByLabel('Queue name').fill('Synthetic Imaging Queue');
  await page.getByLabel('Facility').selectOption(facilityId);
  await page.getByLabel('Department (optional)').selectOption(departmentId);
  await page.getByRole('button', { name: 'Create queue' }).click();

  await expect(page.getByRole('heading', { name: 'Synthetic Imaging Queue' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Queue created.' })).toBeVisible();
  assert.equal(fixtures.queueCreateRequests, 1);
  assert.deepEqual(fixtures.createdPayloads, [{ name: 'Synthetic Imaging Queue', facilityId, departmentId, servicePoint: null }]); // queue type is sent too (not chosen here)
  assert.equal(fixtures.departmentListRequests, 1);
  assert.deepEqual(fixtures.departmentFacilityQueries, [facilityId]);
  assert.deepEqual(fixtures.unexpectedApiRequests, []);
  assert.deepEqual(fixtures.blockedExternalRequests, []);
});

test('duplicate create submissions while a request is pending send only one request', async ({ page }) => {
  const fixtures = await installApiFixtures(page, {
    holdQueueCreate: true,
    permissions: ['queues.read', 'queues.create'],
    organizationWidePermissions: ['queues.read', 'facilities.read'],
  });
  await page.goto('/queues');
  await page.getByRole('button', { name: 'New queue' }).click();
  await page.getByLabel('Queue name').fill('Synthetic Single Submit Queue');
  await page.getByLabel('Facility').selectOption(facilityId);
  const form = page.getByRole('form', { name: 'Create queue form' });
  await form.evaluate((element) => element.requestSubmit());
  await expect.poll(() => fixtures.queueCreateRequests).toBe(1);
  await expect(page.getByRole('button', { name: 'Creating…' })).toBeDisabled();
  await form.evaluate((element) => element.requestSubmit());
  await page.waitForTimeout(100);
  assert.equal(fixtures.queueCreateRequests, 1);
  fixtures.releaseQueueCreate();
  await expect(page.getByRole('heading', { name: 'Synthetic Single Submit Queue' })).toBeVisible();
  assert.deepEqual(fixtures.unexpectedApiRequests, []);
});

test('department options load for the selected facility and can be retried after lookup failure', async ({ page }) => {
  const fixtures = await installApiFixtures(page, {
    failDepartmentReads: true,
    permissions: ['queues.read', 'queues.create', 'departments.read'],
    organizationWidePermissions: ['queues.read', 'facilities.read'],
  });
  await page.goto('/queues');
  await page.getByRole('button', { name: 'New queue' }).click();
  await page.getByLabel('Facility').selectOption(facilityId);
  await expect(page.getByRole('alert').filter({ hasText: 'Synthetic department lookup failed.' })).toBeVisible();
  await expect(page.getByLabel('Department (optional)')).toBeDisabled();
  await page.getByRole('button', { name: 'Retry departments' }).click();
  await expect(page.getByLabel('Department (optional)')).toBeEnabled();
  await expect(page.getByLabel('Department (optional)').locator('option', { hasText: 'Synthetic Reception' })).toHaveCount(1);
  assert.deepEqual(fixtures.departmentFacilityQueries, [facilityId, facilityId]);
  assert.equal(fixtures.queueCreateRequests, 0);
  assert.deepEqual(fixtures.unexpectedApiRequests, []);
});

test('facility options can be retried after a lookup failure without submitting stale data', async ({ page }) => {
  const fixtures = await installApiFixtures(page, {
    failFacilityReads: true,
    permissions: ['queues.read', 'queues.create'],
    organizationWidePermissions: ['queues.read', 'facilities.read'],
  });
  await page.goto('/queues');
  await page.getByRole('button', { name: 'New queue' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Synthetic facility lookup failed.' })).toBeVisible();
  await expect(page.getByLabel('Facility')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Create queue' })).toBeDisabled();
  fixtures.allowFacilityReads();
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByLabel('Facility')).toBeEnabled();
  await expect(page.getByLabel('Facility').locator('option', { hasText: 'Synthetic Test Facility' })).toHaveCount(1);
  assert.equal(fixtures.queueCreateRequests, 0);
  assert.deepEqual(fixtures.unexpectedApiRequests, []);
});

test('queue creation displays a scoped authorization rejection without claiming success', async ({ page }) => {
  const fixtures = await installApiFixtures(page, {
    rejectQueueCreate: true,
    permissions: ['queues.read', 'queues.create'],
    organizationWidePermissions: ['queues.read', 'facilities.read'],
  });
  await page.goto('/queues');
  await page.getByRole('button', { name: 'New queue' }).click();
  await page.getByLabel('Queue name').fill('Synthetic Restricted Queue');
  await page.getByLabel('Facility').selectOption(facilityId);
  await page.getByRole('button', { name: 'Create queue' }).click();

  await expect(page.getByRole('alert').filter({ hasText: 'Queue creation is not authorized for this scope.' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Queue created.' })).toHaveCount(0);
  assert.equal(fixtures.queueCreateRequests, 1);
  assert.equal(await page.getByLabel('Queue name').inputValue(), 'Synthetic Restricted Queue');
  fixtures.allowQueueCreate();
  await page.getByRole('button', { name: 'Create queue' }).click();
  await expect(page.getByRole('heading', { name: 'Synthetic Restricted Queue' })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'Queue creation is not authorized for this scope.' })).toHaveCount(0);
  assert.equal(fixtures.queueCreateRequests, 2);
  assert.deepEqual(fixtures.unexpectedApiRequests, []);
});

test('authorized organization-wide queue editors can rename a queue without changing its scope', async ({ page }) => {
  const fixtures = await installApiFixtures(page, {
    permissions: ['queues.read', 'queue_entries.read', 'patients.read', 'queues.update'],
    organizationWidePermissions: ['queues.read', 'queue_entries.read', 'patients.read', 'queues.update'],
  });
  await page.goto('/queues');
  await page.getByRole('button', { name: /Synthetic Reception Queue/ }).click();
  await page.getByRole('button', { name: 'Rename queue' }).click();
  await page.getByLabel('Queue name').fill('Renamed Synthetic Queue');
  await page.getByRole('button', { name: 'Save name' }).click();

  await expect(page.getByRole('heading', { name: 'Renamed Synthetic Queue' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Queue name updated.' })).toBeVisible();
  assert.equal(fixtures.queueUpdateRequests, 1);
  assert.deepEqual(fixtures.updatedPayloads, [{ name: 'Renamed Synthetic Queue' }]);
  assert.deepEqual(fixtures.unexpectedApiRequests, []);
});

test('queue rename validation errors stay visible and allow a corrected retry', async ({ page }) => {
  const fixtures = await installApiFixtures(page, {
    rejectQueueRename: true,
    permissions: ['queues.read', 'queue_entries.read', 'patients.read', 'queues.update'],
    organizationWidePermissions: ['queues.read', 'queue_entries.read', 'patients.read', 'queues.update'],
  });
  await page.goto('/queues');
  await page.getByRole('button', { name: /Synthetic Reception Queue/ }).click();
  await page.getByRole('button', { name: 'Rename queue' }).click();
  await page.getByLabel('Queue name').fill('Invalid retry name');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Queue name is invalid.' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Synthetic Reception Queue/ })).toBeVisible();

  fixtures.allowQueueRename();
  await page.getByLabel('Queue name').fill('Corrected Queue Name');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByRole('heading', { name: 'Corrected Queue Name' })).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'Queue name is invalid.' })).toHaveCount(0);
  assert.equal(fixtures.queueUpdateRequests, 2);
  assert.deepEqual(fixtures.updatedPayloads, [{ name: 'Invalid retry name' }, { name: 'Corrected Queue Name' }]);
  assert.deepEqual(fixtures.unexpectedApiRequests, []);
});

test('queue rename authorization errors are surfaced without changing the displayed name', async ({ page }) => {
  const fixtures = await installApiFixtures(page, {
    denyQueueRename: true,
    permissions: ['queues.read', 'queue_entries.read', 'patients.read', 'queues.update'],
    organizationWidePermissions: ['queues.read', 'queue_entries.read', 'patients.read', 'queues.update'],
  });
  await page.goto('/queues');
  await page.getByRole('button', { name: /Synthetic Reception Queue/ }).click();
  await page.getByRole('button', { name: 'Rename queue' }).click();
  await page.getByLabel('Queue name').fill('Denied Rename Attempt');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Queue rename is not authorized.' })).toBeVisible();
  await expect(page.getByLabel('Queue name')).toHaveValue('Denied Rename Attempt');
  assert.equal(fixtures.queueUpdateRequests, 1);
  fixtures.allowQueueRenameAuthorization();
  await page.getByLabel('Queue name').fill('Authorized Retry Name');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByRole('heading', { name: 'Authorized Retry Name' })).toBeVisible();
  assert.equal(fixtures.queueUpdateRequests, 2);
  assert.deepEqual(fixtures.unexpectedApiRequests, []);
});

test('queue create and rename controls are hidden without the matching permission scope', async ({ page }) => {
  const fixtures = await installApiFixtures(page, {
    permissions: ['queues.read', 'queue_entries.read', 'patients.read', 'queues.create', 'queues.update'],
    organizationWidePermissions: ['queues.read', 'queue_entries.read', 'patients.read'],
  });
  await page.goto('/queues');
  await expect(page.getByRole('button', { name: 'New queue' })).toHaveCount(0);
  await page.getByRole('button', { name: /Synthetic Reception Queue/ }).click();
  await expect(page.getByRole('button', { name: 'Rename queue' })).toHaveCount(0);
  assert.equal(fixtures.queueCreateRequests, 0);
  assert.equal(fixtures.queueUpdateRequests, 0);
  assert.deepEqual(fixtures.unexpectedApiRequests, []);
});

test('queues workspace displays the empty state when no queues are returned', async ({ page }) => {
  const { unexpectedApiRequests } = await installApiFixtures(page, { queues: [], entries: [] });
  await page.goto('/queues');
  await expect(page.getByText('No queues match these filters.')).toBeVisible();
  assert.deepEqual(unexpectedApiRequests, []);
});

test('queues workspace reports list errors and retries successfully', async ({ page }) => {
  const fixtures = await installApiFixtures(page, { failQueueReads: true });
  await page.goto('/queues');
  await expect(page.getByRole('alert').filter({ hasText: 'Synthetic queue service unavailable.' })).toBeVisible();
  fixtures.allowQueueReads();
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('button', { name: /Synthetic Reception Queue/ })).toBeVisible();
  assert.deepEqual(fixtures.unexpectedApiRequests, []);
});

test('scoped-only queue read grants do not trigger unfiltered queue API requests', async ({ page }) => {
  const fixtures = await installApiFixtures(page, {
    permissions: ['queues.read', 'queue_entries.read'],
    organizationWidePermissions: [],
  });
  await page.goto('/queues');
  const accessNotice = page.locator('main section[role="alert"]');
  await expect(accessNotice).toContainText('organization-wide');
  await expect(accessNotice).toContainText('queues.read');
  assert.equal(fixtures.queueListRequests, 0);
  assert.deepEqual(fixtures.unexpectedApiRequests, []);
});
