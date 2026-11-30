import assert from 'node:assert/strict';
import { test, expect } from '@playwright/test';

const baseURL = process.env.HMS_BASE_URL ?? 'http://localhost:3000';
const organizationId = 'a0000000-0000-4000-8000-000000000101';
const facilityId = 'a1000000-0000-4000-8000-000000000101';
const wardId = 'a2000000-0000-4000-8000-000000000101';
const roomId = 'a3000000-0000-4000-8000-000000000101';
const bedId = 'a4000000-0000-4000-8000-000000000101';

const facility = { id: facilityId, code: 'SYN-FAC-01', name: 'Synthetic Location Facility', active: true };
const ward = { id: wardId, facilityId, code: 'SYN-WARD-01', name: 'Synthetic Location Ward', active: true };
const room = { id: roomId, wardId, roomNumber: 'SYN-ROOM-01', active: true };
const bed = { id: bedId, wardId, roomId, bedNumber: 'SYN-BED-01', bedType: null, operationalStatus: 'available', active: true };
const envelope = (data) => ({ success: true, data, error: null });

async function configureAuthenticatedPage(page, permissions, handleLocationRequests) {
  const unknownRequests = [];
  const externalRequests = [];
  await page.addInitScript(() => {
    sessionStorage.setItem('hms-session', JSON.stringify({ accessToken: 'synthetic-location-ui-token' }));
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
        user: { username: 'synthetic-location-admin', email: null, displayName: 'Synthetic Location Admin' },
        role: { code: 'synthetic-admin', name: 'Synthetic Administrator' }, organizationId,
        organizationName: 'Synthetic Location Organization', permissions,
      })) });
      return;
    }
    if (url.pathname === '/api/v1/facilities' && request.method() === 'GET') {
      assert.equal(url.searchParams.get('active'), 'true');
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope([facility])) });
      return;
    }
    const handled = await handleLocationRequests(route, url, request);
    if (handled) return;
    // The page now also shows the bed board; an empty board is enough for these form tests.
    if (url.pathname === '/api/v1/beds/board' && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: [] }) });
      return;
    }
    unknownRequests.push(`${request.method()} ${url.pathname}${url.search}`);
    await route.fulfill({ status: 501, contentType: 'application/json', body: JSON.stringify({ success: false, data: null, error: { message: 'Unexpected location API request in test fixture.' } }) });
  });
  return { unknownRequests, externalRequests };
}

test('location UI creates a facility-scoped active ward, active room, and available bed through existing APIs', async ({ page }) => {
  const requests = [];
  let wards = [];
  let rooms = [];
  let beds = [];
  const monitored = await configureAuthenticatedPage(page, [
    'facilities.read', 'wards.read', 'wards.create', 'rooms.read', 'rooms.create', 'beds.read', 'beds.create',
  ], async (route, url, request) => {
    const method = request.method();
    if (url.pathname === '/api/v1/wards' && method === 'GET') {
      assert.equal(url.searchParams.get('facilityId'), facilityId);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(wards)) });
      return true;
    }
    if (url.pathname === '/api/v1/wards' && method === 'POST') {
      const payload = request.postDataJSON(); requests.push({ method, path: url.pathname, payload });
      wards = [{ ...ward, ...payload }];
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(envelope(wards[0])) });
      return true;
    }
    if (url.pathname === `/api/v1/wards/${wardId}/rooms` && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(rooms)) });
      return true;
    }
    if (url.pathname === `/api/v1/wards/${wardId}/rooms` && method === 'POST') {
      const payload = request.postDataJSON(); requests.push({ method, path: url.pathname, payload });
      rooms = [{ ...room, ...payload }];
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(envelope(rooms[0])) });
      return true;
    }
    if (url.pathname === `/api/v1/rooms/${roomId}/beds` && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(beds)) });
      return true;
    }
    if (url.pathname === `/api/v1/rooms/${roomId}/beds` && method === 'POST') {
      const payload = request.postDataJSON(); requests.push({ method, path: url.pathname, payload });
      beds = [{ ...bed, ...payload }];
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(envelope(beds[0])) });
      return true;
    }
    return false;
  });

  await page.goto('/locations');
  await expect(page.getByRole('heading', { name: 'Wards, rooms & beds' })).toBeVisible();
  await expect(page.getByLabel('Facility')).toHaveValue(facilityId);

  await page.getByRole('button', { name: 'Add ward' }).click();
  await page.getByLabel('Ward code').fill('SYN-WARD-01');
  await page.getByLabel('Ward name').fill('Synthetic Location Ward');
  await page.getByRole('button', { name: 'Create active ward' }).click();
  await expect(page.getByRole('button', { name: /Synthetic Location Ward/ })).toBeVisible();

  await page.getByRole('button', { name: 'Add room' }).click();
  await page.getByLabel('Room number').fill('SYN-ROOM-01');
  await page.getByRole('button', { name: 'Create active room' }).click();
  await expect(page.getByRole('button', { name: /Room SYN-ROOM-01/ })).toBeVisible();

  await page.getByRole('button', { name: 'Add bed' }).click();
  await page.getByLabel('Bed number').fill('SYN-BED-01');
  await page.getByRole('button', { name: 'Create available bed' }).click();
  await expect(page.getByText('Bed SYN-BED-01')).toBeVisible();
  await expect(page.getByText(/available · active/)).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Bed created as active and available.' })).toBeVisible();

  assert.deepEqual(requests, [
    { method: 'POST', path: '/api/v1/wards', payload: { facilityId, code: 'SYN-WARD-01', name: 'Synthetic Location Ward', active: true } },
    { method: 'POST', path: `/api/v1/wards/${wardId}/rooms`, payload: { wardId, roomNumber: 'SYN-ROOM-01', active: true } },
    { method: 'POST', path: `/api/v1/rooms/${roomId}/beds`, payload: { wardId, roomId, bedNumber: 'SYN-BED-01', operationalStatus: 'available', active: true } },
  ]);
  expect(monitored.unknownRequests).toEqual([]);
  expect(monitored.externalRequests).toEqual([]);
});

test('room creation stays unavailable when the authenticated account lacks rooms.create', async ({ page }) => {
  const monitored = await configureAuthenticatedPage(page, ['facilities.read', 'wards.read', 'rooms.read', 'beds.read', 'roles.permission.manage'], async (route, url, request) => {
    if (url.pathname === '/api/v1/wards' && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope([ward])) });
      return true;
    }
    if (url.pathname === `/api/v1/wards/${wardId}/rooms` && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope([])) });
      return true;
    }
    return false;
  });

  await page.goto('/locations');
  await page.getByRole('button', { name: /Synthetic Location Ward/ }).click();
  await expect(page.getByText(/Room creation requires rooms\.create/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Roles & Permissions' })).toHaveAttribute('href', '/roles');
  await expect(page.getByRole('button', { name: 'Add room' })).toHaveCount(0);
  expect(monitored.unknownRequests).toEqual([]);
  expect(monitored.externalRequests).toEqual([]);
});
