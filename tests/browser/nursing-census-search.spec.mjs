import assert from 'node:assert/strict';
import { test, expect } from '@playwright/test';

const baseURL = process.env.HMS_BASE_URL ?? 'http://localhost:3000';
const organizationId = 'a0000000-0000-4000-8000-000000000201';
const wardOneId = 'a1000000-0000-4000-8000-000000000201';
const wardTwoId = 'a1000000-0000-4000-8000-000000000202';

function envelope(data) { return { success: true, data, error: null }; }

function makePatient(index) {
  const wardId = index % 2 === 0 ? wardOneId : wardTwoId;
  const special = index === 6;
  return {
    admissionId: `a2000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    patientId: `a3000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    admissionNumber: `SYN-ADM-${String(index + 1).padStart(3, '0')}`,
    admittedAt: '2026-10-10T08:00:00.000Z',
    admissionStatus: 'admitted',
    firstName: special ? 'Adam' : 'Synthetic',
    middleName: 'Nursing',
    lastName: `Patient ${String(index + 1).padStart(2, '0')}`,
    preferredName: null,
    medicalRecordNumber: `SYN-NURSING-${String(index + 1).padStart(4, '0')}`,
    encounterNumber: `SYN-ENC-${String(index + 1).padStart(3, '0')}`,
    encounterId: `a4000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    wardId,
    wardName: wardId === wardOneId ? 'Synthetic Ward One' : 'Synthetic Ward Two',
    roomNumber: `R-${index + 1}`,
    bedNumber: `B-${index + 1}`,
    facilityName: 'Synthetic Nursing Test Facility',
    latestVitalAt: null,
    activeCarePlanTitle: null,
    pendingTaskCount: null,
  };
}

async function installNursingFixture(page) {
  const censusRequests = [];
  const unexpectedRequests = [];
  const externalRequests = [];
  const rows = Array.from({ length: 30 }, (_, index) => makePatient(index));

  await page.addInitScript(() => {
    sessionStorage.setItem('hms-session', JSON.stringify({ accessToken: 'synthetic-nursing-search-token' }));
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
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        user: { username: 'synthetic-nurse', displayName: 'Synthetic Nurse', email: null },
        role: { code: 'synthetic-nurse', name: 'Synthetic Nurse' },
        organizationId,
        organizationName: 'Synthetic Nursing Test Organization',
        permissions: ['nursing_workspace.read'],
      })) });
      return;
    }
    if (url.pathname === '/api/v1/nursing/census' && request.method() === 'GET') {
      const params = url.searchParams;
      censusRequests.push({ search: params.get('search') ?? '', wardId: params.get('wardId') ?? '', offset: Number(params.get('offset') ?? 0) });
      const search = (params.get('search') ?? '').toLocaleLowerCase();
      const wardId = params.get('wardId') ?? '';
      const matching = rows.filter((row) => {
        const patientText = [row.firstName, row.middleName, row.lastName, row.preferredName, row.medicalRecordNumber].filter(Boolean).join(' ').toLocaleLowerCase();
        return (!search || patientText.includes(search)) && (!wardId || row.wardId === wardId);
      });
      const limit = Number(params.get('limit') ?? 25);
      const offset = Number(params.get('offset') ?? 0);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        items: matching.slice(offset, offset + limit), total: matching.length, limit, offset,
      })) });
      return;
    }
    if (url.pathname === '/api/v1/nursing/queues' && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ tasks: [], handovers: [] })) });
      return;
    }
    unexpectedRequests.push(`${request.method()} ${url.pathname}${url.search}`);
    await route.fulfill({ status: 501, contentType: 'application/json', body: JSON.stringify({
      success: false, data: null, error: { message: 'Unexpected request in synthetic Nursing census test.' },
    }) });
  });

  await page.goto('/nursing');
  await expect(page.getByRole('heading', { name: 'Active inpatient census' })).toBeVisible();
  await expect(page.getByText('SYN-NURSING-0001')).toBeVisible();
  return { censusRequests, unexpectedRequests, externalRequests };
}

test('census search waits four seconds after the latest typing and matches patient names', async ({ page }) => {
  const fixture = await installNursingFixture(page);
  const initialReadCount = fixture.censusRequests.length;
  assert.ok(initialReadCount >= 1);
  await expect(page.getByRole('button', { name: 'Search', exact: true })).toHaveCount(0);

  const search = page.getByLabel('Search current inpatients');
  await search.fill('Ada');
  await page.waitForTimeout(2500);
  await search.pressSequentially('m');
  await page.waitForTimeout(3700);
  assert.equal(fixture.censusRequests.filter((request) => request.search === 'Adam').length, 0, 'typing again restarts the full debounce interval');

  await expect.poll(() => fixture.censusRequests.filter((request) => request.search === 'Adam').length, { timeout: 1500 }).toBe(1);
  assert.deepEqual(fixture.censusRequests.find((request) => request.search === 'Adam'), { search: 'Adam', wardId: '', offset: 0 });
  await expect(page.getByText('SYN-NURSING-0007')).toBeVisible();
  assert.deepEqual(fixture.unexpectedRequests, []);
  assert.deepEqual(fixture.externalRequests, []);
});

test('ward changes refresh the census immediately and reset pagination to page one', async ({ page }) => {
  const fixture = await installNursingFixture(page);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect.poll(() => fixture.censusRequests.filter((request) => request.offset === 25).length).toBe(1);
  let readsBeforePageChange = fixture.censusRequests.length;
  await page.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect.poll(() => fixture.censusRequests.length).toBeGreaterThan(readsBeforePageChange);
  assert.equal(fixture.censusRequests.at(-1).offset, 0);
  readsBeforePageChange = fixture.censusRequests.length;
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect.poll(() => fixture.censusRequests.length).toBeGreaterThan(readsBeforePageChange);
  assert.equal(fixture.censusRequests.at(-1).offset, 25);

  await page.getByLabel('Filter by ward').selectOption(wardOneId);
  await expect.poll(() => fixture.censusRequests.filter((request) => request.wardId === wardOneId).length).toBe(1);
  assert.deepEqual(fixture.censusRequests.find((request) => request.wardId === wardOneId), { search: '', wardId: wardOneId, offset: 0 });
  await expect(page.getByText('SYN-NURSING-0001')).toBeVisible();
  assert.deepEqual(fixture.unexpectedRequests, []);
  assert.deepEqual(fixture.externalRequests, []);
});

test('Enter applies an MRN search immediately and empty matches show the existing empty state', async ({ page }) => {
  const fixture = await installNursingFixture(page);
  const search = page.getByLabel('Search current inpatients');
  await search.fill('SYN-NURSING-0007');
  await search.press('Enter');
  await expect.poll(() => fixture.censusRequests.filter((request) => request.search === 'SYN-NURSING-0007').length).toBe(1);
  assert.deepEqual(fixture.censusRequests.find((request) => request.search === 'SYN-NURSING-0007'), { search: 'SYN-NURSING-0007', wardId: '', offset: 0 });
  await expect(page.getByText('SYN-NURSING-0007')).toBeVisible();

  await search.fill('NO-SYNTHETIC-MATCH');
  await expect(page.getByText('No active admissions found')).toBeVisible({ timeout: 6000 });
  assert.deepEqual(fixture.censusRequests.find((request) => request.search === 'NO-SYNTHETIC-MATCH'), { search: 'NO-SYNTHETIC-MATCH', wardId: '', offset: 0 });
  await expect(page.getByText('SYN-NURSING-0007')).toHaveCount(0);
  assert.deepEqual(fixture.unexpectedRequests, []);
  assert.deepEqual(fixture.externalRequests, []);
});
