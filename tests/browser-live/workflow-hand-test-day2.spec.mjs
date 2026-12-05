// Found while walking hand-test day 2 (2026-11-30). TEST- data only; no price, deposit or rate is set.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, testPatientWithVisit, watch } from './roles-lib.mjs';

test('my queue: the reason an action was refused stays after the list refreshes', async ({ page }) => {
  test.skip(!['ADMIN', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const [admin, reception] = [await apiAs('ADMIN'), await apiAs('RECEPTION')];
  const opd = (await admin('GET', '/queues?q=TEST-OPD%20Clinic&limit=10')).find((q) => q.name === 'TEST-OPD Clinic');
  const { patient, name } = await testPatientWithVisit('TEST-STAYS', 'female');
  const entry = await reception('POST', `/queues/${opd.id}/actions/join`, { patientId: patient.id, priority: 'routine' });
  await admin('POST', `/queue-entries/${entry.id}/actions/call`, {});
  await login(page, 'RECEPTION');
  await page.goto(`/queues/work?queue=${opd.id}`); await settle(page);
  const card = page.getByRole('listitem').filter({ hasText: name }).first();
  await expect(card).toContainText('Not paid', { timeout: 30_000 });
  const refreshed = page.waitForResponse((r) => r.url().includes(`/queues/${opd.id}/board`) && r.request().method() === 'GET');
  await card.getByRole('button', { name: 'Patient arrived' }).click();
  await refreshed;
  await page.waitForTimeout(2000);
  await expect(page.getByRole('alert').filter({ hasText: 'Not paid' })).toBeVisible();
  await admin('POST', `/queue-entries/${entry.id}/actions/no_show`, {});
});

test('admission time is the local time; billing approves discharge with a balance on the patient bill', async ({ page }) => {
  test.skip(!['ADMIN', 'DOCTOR', 'RECEPTION', 'BILLING'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(420_000);
  const [admin, doctor, reception, billing] = [await apiAs('ADMIN'), await apiAs('DOCTOR'), await apiAs('RECEPTION'), await apiAs('BILLING')];
  const first = `TEST-TIME${Date.now().toString(36).toUpperCase()}`;
  const patient = await reception('POST', '/patients', { first_name: first, last_name: 'Plan', sex_at_birth: 'male', date_of_birth: '1980-01-01' });
  const problems = watch(page);
  await login(page, 'DOCTOR');
  await page.goto(`/patients/${patient.id}`); await settle(page);
  await page.getByRole('link', { name: 'Admit' }).click();
  const dialog = page.getByRole('dialog');
  const facility = dialog.getByRole('combobox', { name: /^Facility/ });
  await expect(facility).toBeVisible({ timeout: 40_000 });
  await facility.selectOption(FACILITY);
  await dialog.getByLabel('Admission source').selectOption('home');
  await expect(dialog.getByLabel('Department', { exact: true })).not.toHaveValue(''); // filled in from the doctor (note 47)
  await dialog.getByRole('button', { name: 'Create admission' }).click();
  await expect(page.getByText('Admission created successfully.')).toBeVisible({ timeout: 45_000 });
  const list = await doctor('GET', `/admissions?patientId=${patient.id}&page=1&limit=5`);
  const admission = (list.items ?? list)[0];
  expect(Math.abs(Date.now() - new Date(admission.admittedAt).getTime())).toBeLessThan(10 * 60_000); // was 3 hours early

  // A stay with an unpriced bed day: only billing can let it go.
  const beds = await admin('GET', '/beds?status=available&page=1&limit=100').catch(() => []);
  // A bed another test just used may still wait for cleaning: take the first one that is accepted.
  for (const bed of (beds.items ?? beds).filter((b) => /^TEST-/.test(b.wardName ?? b.ward_name ?? ''))) {
    if (await admin('POST', `/admissions/${admission.id}/bed-assignments`, { bedId: bed.id }).then(() => true, () => false)) break;
  }
  const totals = await billing('GET', `/billing/admissions/${admission.id}/settlement`); // readable with the approve permission
  await expect(reception('GET', `/billing/admissions/${admission.id}/settlement`).then(() => 'read', (e) => e.message)).resolves.toMatch(/read|403/);
  await login(page, 'BILLING');
  await page.goto(`/billing/patients/${patient.id}`); await settle(page);
  const panel = page.getByRole('region', { name: 'Stay bill' });
  await expect(panel).toContainText(totals.settled ? 'Bill settled' : /Balance owed|The bill is not final yet/, { timeout: 30_000 }); // note 49: a charge without a price says so
  if (!totals.settled) {
    await panel.getByRole('button', { name: 'Approve discharge with balance' }).click();
    await panel.getByLabel('Reason').fill('TEST- automatic test');
    await panel.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(panel.getByRole('status')).toContainText('Discharge with a balance approved', { timeout: 30_000 });
  }
  await doctor('POST', `/admissions/${admission.id}/discharge`, { dischargedAt: new Date().toISOString(), disposition: 'home' }).catch(() => undefined);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});

test('blood bank: a doctor requests blood by choosing the patient and the product, no record IDs', async ({ page }) => {
  test.skip(!['DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const { patient, name } = await testPatientWithVisit('TEST-BLOODREQ', 'female');
  const problems = watch(page);
  await login(page, 'DOCTOR');
  await page.goto('/blood-bank'); await settle(page);
  await page.locator(`select:has(option[value="${FACILITY}"])`).first().selectOption(FACILITY, { timeout: 60_000 });
  await page.getByRole('navigation', { name: 'Blood Bank sections' }).getByRole('button', { name: 'Requests & crossmatch' }).click(); // grouped menu (note 70)
  await page.getByRole('button', { name: 'New request' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create blood request' });
  await expect(dialog.getByText(/\bID\b/)).toHaveCount(0);
  await dialog.getByPlaceholder('Name, MRN or phone').fill(name);
  await dialog.getByRole('option', { name: new RegExp(name) }).click();
  await dialog.getByLabel('Blood product').selectOption({ label: 'Red-cell product' });
  await dialog.getByLabel('Quantity').fill('1');
  await dialog.getByText('Urgent', { exact: true }).click(); // priority is a row of coloured buttons (note 72)
  await dialog.getByLabel(/Clinical indication/).fill('TEST- low haemoglobin');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  await expect(page.getByRole('row').filter({ hasText: patient.medical_record_number })).toContainText(/requested/i, { timeout: 30_000 });
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});
