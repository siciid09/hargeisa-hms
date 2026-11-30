import { test, expect } from '@playwright/test';

const baseURL = process.env.HMS_BASE_URL ?? 'http://localhost:3000';
const organizationId = 'b0000000-0000-4000-8000-000000000001';
const patientId = 'b1000000-0000-4000-8000-000000000001';
const encounterId = 'b2000000-0000-4000-8000-000000000001';
const medicationId = 'b3000000-0000-4000-8000-000000000001';
const medicationRequestId = 'b4000000-0000-4000-8000-000000000001';

function envelope(data) { return { success: true, data }; }

test('Nursing medication administration validates inline and displays API field errors', async ({ page }) => {
  const medicationPosts = [];
  const externalRequests = [];
  const unexpectedRequests = [];
  await page.addInitScript(() => {
    sessionStorage.setItem('hms-session', JSON.stringify({ accessToken: 'synthetic-nursing-validation-token' }));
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
    if (url.pathname === '/api/v1/auth/context') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        user: { username: 'synthetic-nurse', displayName: 'Synthetic Nurse', email: null },
        role: { code: 'synthetic-nurse', name: 'Synthetic Nurse' },
        organizationId,
        organizationName: 'Synthetic Nursing Test Organization',
        permissions: ['nursing_workspace.read', 'medication_administrations.read', 'medication_administrations.create', 'medication_requests.read'],
      })) });
      return;
    }
    if (url.pathname === '/api/v1/nursing/census') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        items: [{ patientId, encounterId, admissionId: 'b5000000-0000-4000-8000-000000000001', admissionNumber: 'SYN-ADM-001', firstName: 'Synthetic', lastName: 'Nursing Patient', medicalRecordNumber: 'SYN-MRN-001', admissionStatus: 'admitted' }],
        total: 1, limit: 25, offset: 0,
      })) });
      return;
    }
    if (url.pathname === '/api/v1/nursing/queues') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ tasks: [], handovers: [] })) });
      return;
    }
    if (url.pathname === `/api/v1/nursing/patients/${patientId}`) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        patient: { id: patientId, first_name: 'Synthetic', last_name: 'Nursing Patient', medical_record_number: 'SYN-MRN-001' },
        medicationRequests: [{ id: medicationRequestId, medication_id: medicationId, medication_name: 'Synthetic Test Medication', strength: 'test fixture', status: 'active', route: 'test fixture', dose_text: 'automated test only' }],
        medicationAdministrations: [],
      })) });
      return;
    }
    if (url.pathname === '/api/v1/nursing/medication-administrations' && request.method() === 'POST') {
      medicationPosts.push(request.postDataJSON());
      if (medicationPosts.length === 1) {
        await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({
          success: false,
          error: { message: 'Invalid medication administration.', code: 'ValidationError', details: [{ code: 'custom', path: ['notGivenReason'], message: 'Synthetic server-side reason validation.' }] },
        }) });
        return;
      }
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(envelope({ id: 'b6000000-0000-4000-8000-000000000001' })) });
      return;
    }
    unexpectedRequests.push(`${request.method()} ${url.pathname}${url.search}`);
    await route.fulfill({ status: 501, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: `Unexpected request ${request.method()} ${url.pathname}` } }) });
  });

  await page.goto(`/nursing?patientId=${patientId}`);
  await expect(page.getByRole('heading', { name: 'Nursing', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Medication administration', exact: true }).click();
  const requestSelect = page.getByLabel('Medication request');
  const status = page.getByLabel('Status');
  const dose = page.getByLabel('Actual dose');
  const reason = page.getByLabel('Reason if not administered');
  await requestSelect.selectOption(medicationRequestId);

  await page.getByRole('button', { name: 'Record medication event' }).click();
  await expect(page.getByText('Record the administered dose.')).toBeVisible();
  expect(medicationPosts).toHaveLength(0);
  expect(await dose.evaluate((input) => input.getAttribute('aria-invalid'))).toBe('true');
  await dose.fill('1');
  await expect(page.getByText('Record the administered dose.')).toHaveCount(0);

  await status.selectOption('held');
  await page.getByRole('button', { name: 'Record medication event' }).click();
  await expect(page.getByText('A reason is required for a dose that was not administered.')).toBeVisible();
  expect(medicationPosts).toHaveLength(0);

  await reason.fill('  synthetic test reason  ');
  await page.getByRole('button', { name: 'Record medication event' }).click();
  await expect(page.getByText('Synthetic server-side reason validation.')).toBeVisible();
  await expect(reason).toBeFocused();
  expect(medicationPosts[0].notGivenReason).toBe('synthetic test reason');
  expect(medicationPosts[0].doseUnit).toBeNull();

  await reason.fill('corrected synthetic test reason');
  await expect(page.getByText('Synthetic server-side reason validation.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Record medication event' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved to the patient record.' })).toBeVisible();
  expect(medicationPosts).toHaveLength(2);
  expect(externalRequests).toEqual([]);
  expect(unexpectedRequests).toEqual([]);
});
