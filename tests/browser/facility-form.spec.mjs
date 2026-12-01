import assert from 'node:assert/strict';
import { test, expect } from '@playwright/test';

const baseURL = process.env.HMS_BASE_URL ?? 'http://localhost:3000';
const organizationId = 'a0000000-0000-4000-8000-000000000201';
const facilityId = 'a1000000-0000-4000-8000-000000000201';
const envelope = (data, meta) => ({ success: true, data, error: null, ...(meta ? { meta } : {}) });

function makeFacility(payload) {
  return {
    id: facilityId,
    organizationId,
    ...payload,
    metadata: {},
    createdAt: '2026-10-11T10:00:00.000Z',
    updatedAt: '2026-10-11T10:00:00.000Z',
  };
}

async function configureAuthenticatedPage(page, onFacilityRequest) {
  const unknownRequests = [];
  const externalRequests = [];
  await page.addInitScript(() => {
    sessionStorage.setItem('hms-session', JSON.stringify({ accessToken: 'synthetic-facility-ui-token' }));
  });
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== baseURL) {
      externalRequests.push(request.url());
      await route.abort();
      return;
    }
    if (!url.pathname.startsWith('/api/')) {
      await route.continue();
      return;
    }
    if (url.pathname === '/api/v1/auth/context' && request.method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(envelope({
          user: { username: 'synthetic-facility-admin', email: null, displayName: 'Synthetic Facility Admin' },
          role: { code: 'synthetic-admin', name: 'Synthetic Administrator' },
          organizationId,
          organizationName: 'Synthetic Facility Organization',
          permissions: ['facilities.read', 'facilities.create', 'facilities.update'],
        })),
      });
      return;
    }
    if (url.pathname === '/api/v1/facilities' || url.pathname.startsWith('/api/v1/facilities/')) {
      const handled = await onFacilityRequest(route, url, request);
      if (handled) return;
    }
    unknownRequests.push(`${request.method()} ${url.pathname}${url.search}`);
    await route.fulfill({
      status: 501,
      contentType: 'application/json',
      body: JSON.stringify({ success: false, error: { message: 'Unexpected facility API request in test fixture.' } }),
    });
  });
  return { unknownRequests, externalRequests };
}

test('facility form validates, maps API field errors, and submits the unchanged facility contract', async ({ page }) => {
  const requests = [];
  let savedFacility = null;
  const monitored = await configureAuthenticatedPage(page, async (route, url, request) => {
    if (request.method() === 'GET') {
      const rows = savedFacility ? [savedFacility] : [];
      const pageNumber = Number(url.searchParams.get('page') || '1');
      const limit = Number(url.searchParams.get('limit') || '10');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(envelope(rows.slice(0, limit), { total: rows.length, page: pageNumber, limit, totalPages: rows.length ? 1 : 0 })),
      });
      return true;
    }
    if (request.method() !== 'POST') return false;
    const payload = request.postDataJSON();
    requests.push(payload);
    if (requests.length === 1) {
      await route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({
          success: false,
          error: {
            message: 'Review the facility information and try again.',
            code: 'ValidationError',
            details: [{ path: ['email'], message: 'This email is already in use.' }],
          },
        }),
      });
      return true;
    }
    savedFacility = makeFacility(payload);
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(envelope(savedFacility)) });
    return true;
  });

  await page.goto('/facilities');
  await expect(page.getByRole('heading', { name: 'Facilities', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: /Add Facility/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Add facility' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Facility name')).toBeFocused();

  await dialog.getByRole('button', { name: 'Add facility' }).click();
  await expect(dialog.locator('#facility-name-error')).toHaveText('Facility name is required.');
  await expect(dialog.locator('#facility-code-error')).toHaveText('Facility code is required.');
  await expect(dialog.getByLabel('Facility name')).toBeFocused();
  assert.equal(requests.length, 0, 'empty required fields must not reach the API');

  await dialog.getByLabel('Facility name').fill('Synthetic UI Facility');
  await dialog.getByLabel('Facility code').fill('SYN-UI-204');
  await dialog.getByLabel('Email').fill('not-an-email');
  await dialog.getByRole('button', { name: 'Add facility' }).click();
  await expect(dialog.locator('#facility-email-error')).toContainText(/email/i);
  assert.equal(requests.length, 0, 'client schema validation must prevent an invalid email request');

  await dialog.getByLabel('Email').fill('facility-ui@synthetic.example');
  await dialog.getByLabel('Facility type').fill('test clinic');
  await dialog.getByLabel('Phone').fill('+252 63 000 0000');
  await dialog.getByLabel('Address line 1').fill('Automated UI fixture');
  await dialog.getByLabel('City').fill('Hargeisa');
  await dialog.getByLabel('Region').fill('Maroodi Jeex');
  await dialog.getByLabel('Country code').fill('so');
  await dialog.getByLabel('Latitude').fill('9.56');
  await dialog.getByLabel('Longitude').fill('44.07');
  await dialog.getByRole('button', { name: 'Add facility' }).click();

  await expect(dialog.locator('#facility-email-error')).toHaveText('This email is already in use.');
  await expect(dialog.getByLabel('Email')).toHaveValue('facility-ui@synthetic.example');
  await expect(dialog.getByLabel('Email')).toBeFocused();
  await dialog.getByLabel('Email').fill('facility-ui-2@synthetic.example');
  await expect(dialog.locator('#facility-email-error')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Add facility' }).click();

  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.staff-toast')).toHaveText(/Facility added\./);
  await expect(page.getByRole('dialog', { name: 'Synthetic UI Facility' })).toBeVisible();
  assert.deepEqual(requests[1], {
    code: 'SYN-UI-204',
    name: 'Synthetic UI Facility',
    facilityType: 'test clinic',
    phone: '+252 63 000 0000',
    email: 'facility-ui-2@synthetic.example',
    addressLine1: 'Automated UI fixture',
    addressLine2: null,
    city: 'Hargeisa',
    region: 'Maroodi Jeex',
    countryCode: 'SO',
    latitude: 9.56,
    longitude: 44.07,
    active: true,
  });
  await expect.poll(() => page.locator('.facility-table tbody tr').count()).toBe(1);
  expect(monitored.unknownRequests).toEqual([]);
  expect(monitored.externalRequests).toEqual([]);
});

test('facility dialog fits desktop, tablet, and mobile and keeps keyboard focus inside until closed', async ({ page }) => {
  const monitored = await configureAuthenticatedPage(page, async (route, url, request) => {
    if (url.pathname === '/api/v1/facilities' && request.method() === 'GET') {
      const pageNumber = Number(url.searchParams.get('page') || '1');
      const limit = Number(url.searchParams.get('limit') || '10');
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope([], { total: 0, page: pageNumber, limit, totalPages: 0 })) });
      return true;
    }
    return false;
  });
  await page.goto('/facilities');

  const viewports = [
    { width: 1280, height: 900, closeBy: 'cancel' },
    { width: 820, height: 900, closeBy: 'button' },
    { width: 390, height: 844, closeBy: 'backdrop' },
  ];
  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const trigger = page.getByRole('button', { name: /Add Facility/ });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Add facility' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Facility name')).toBeFocused();
    const box = await dialog.boundingBox();
    assert.ok(box, 'dialog should have a measurable visible box');
    expect(box.width).toBeLessThanOrEqual(viewport.width * 0.94 + 1);
    expect(box.height).toBeLessThanOrEqual(viewport.height * 0.9 + 1);
    expect(await dialog.evaluate((element) => getComputedStyle(element).fontFamily)).toMatch(/Public[ _]Sans/); // the app's typeface

    await dialog.getByRole('button', { name: 'Add facility' }).focus();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Close facility form' })).toBeFocused();

    if (viewport.width === 390) {
      const scroll = dialog.locator('.facility-form-scroll');
      const dimensions = await scroll.evaluate((element) => ({ clientHeight: element.clientHeight, scrollHeight: element.scrollHeight }));
      expect(dimensions.scrollHeight).toBeGreaterThan(dimensions.clientHeight);
      const footer = dialog.locator('.facility-form-footer');
      const before = await footer.boundingBox();
      await scroll.evaluate((element) => { element.scrollTop = 200; });
      const after = await footer.boundingBox();
      expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(0.5); // part-pixel rounding
    }

    if (viewport.closeBy === 'cancel') {
      await dialog.getByRole('button', { name: 'Cancel' }).click();
    } else if (viewport.closeBy === 'button') {
      await dialog.getByRole('button', { name: 'Close facility form' }).click();
    } else {
      await page.mouse.click(4, 4);
    }
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  }

  expect(monitored.unknownRequests).toEqual([]);
  expect(monitored.externalRequests).toEqual([]);
});

test('editing from the facility profile returns focus to its visible list action when the drawer closes', async ({ page }) => {
  const facility = makeFacility({
    code: 'SYN-FAC-EDIT-01',
    name: 'Synthetic Edit Focus Facility',
    facilityType: 'test clinic',
    phone: null,
    email: null,
    addressLine1: null,
    addressLine2: null,
    city: 'Hargeisa',
    region: 'Test Region',
    countryCode: 'SO',
    latitude: null,
    longitude: null,
    active: true,
  });
  const monitored = await configureAuthenticatedPage(page, async (route, url, request) => {
    if (request.method() !== 'GET') return false;
    if (url.pathname === `/api/v1/facilities/${facilityId}`) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(facility)) });
      return true;
    }
    if (url.pathname === '/api/v1/facilities') {
      const pageNumber = Number(url.searchParams.get('page') || '1');
      const limit = Number(url.searchParams.get('limit') || '10');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(envelope([facility].slice(0, limit), { total: 1, page: pageNumber, limit, totalPages: 1 })),
      });
      return true;
    }
    return false;
  });

  await page.goto('/facilities');
  await page.locator('.facility-table .facility-name-button').click();
  const profile = page.getByRole('dialog', { name: facility.name });
  await expect(profile).toBeVisible();
  await profile.getByRole('button', { name: 'Edit facility' }).click();

  const form = page.getByRole('dialog', { name: 'Edit facility' });
  await expect(form).toBeVisible();
  await expect(form.getByLabel('Facility name')).toBeFocused();
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(form).toHaveCount(0);

  const rowEditAction = page.locator(`.facility-table [data-facility-edit-id="${facilityId}"]`);
  await expect(rowEditAction).toBeVisible();
  await expect(rowEditAction).toBeFocused();
  expect(monitored.unknownRequests).toEqual([]);
  expect(monitored.externalRequests).toEqual([]);
});
