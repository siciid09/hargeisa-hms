// Hand test notes v7 (43, 44, 46, 47). TEST- data only.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, tag, visibleErrors, watch } from './roles-lib.mjs';

test('admission filters are searchable dropdowns; admission needs a department and a source', async ({ page }) => {
  test.skip(!['DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const patient = await (await apiAs('RECEPTION'))('POST', '/patients', { first_name: `TEST-NOTES${tag()}`, last_name: 'Seven', sex_at_birth: 'male', date_of_birth: '1980-01-01' });
  const doctor = await apiAs('DOCTOR');
  const problems = watch(page);
  await login(page, 'DOCTOR');
  await page.goto('/admissions'); await settle(page);
  for (const label of ['Facility', 'Department', 'Ward']) {
    const box = page.getByRole('combobox', { name: label, exact: true });
    await box.click();
    await expect(page.getByRole('listbox', { name: label }).getByRole('option').nth(1)).toBeVisible({ timeout: 30_000 });
    await box.press('Escape');
  }
  const ward = page.getByRole('combobox', { name: 'Ward', exact: true });
  await ward.fill('TEST-');
  const option = page.getByRole('listbox', { name: 'Ward' }).getByRole('option').first();
  await expect(option).toContainText('TEST', { timeout: 30_000 });
  await option.click();
  await expect(ward).toHaveValue(/TEST/);
  await ward.fill('zzzz');
  await expect(page.getByRole('listbox', { name: 'Ward' })).toContainText('Nothing found');
  await ward.press('Escape');

  await page.goto(`/patients/${patient.id}`); await settle(page);
  await page.getByRole('link', { name: 'Admit' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: /^Facility/ }).selectOption(FACILITY, { timeout: 40_000 });
  const department = dialog.getByLabel('Department', { exact: true });
  await expect(department).not.toHaveValue('', { timeout: 30_000 });
  const chosen = await department.locator('option:checked').textContent();
  await dialog.getByRole('button', { name: 'Create admission' }).click();
  await expect(dialog.getByText('Choose where the patient came from')).toBeVisible();
  await dialog.getByLabel('Admission source').selectOption('referral');
  await dialog.getByRole('button', { name: 'Create admission' }).click();
  await expect(page.getByText('Admission created successfully.')).toBeVisible({ timeout: 45_000 });
  const list = await doctor('GET', `/admissions?patientId=${patient.id}&page=1&limit=5`);
  const admission = (list.items ?? list)[0];
  expect(admission.departmentName).toBe(chosen);
  expect(admission.admissionSource).toBe('referral');

  // Note 44: the admitting doctor gives a bed, the nurse changes it, the names are recorded.
  const beds = await doctor('GET', '/beds?status=available&page=1&limit=100');
  const free = (beds.items ?? beds).filter((b) => /^TEST-/.test(b.wardName ?? b.ward_name ?? '') && !(b.occupied));
  expect(free.length, 'free TEST- beds').toBeGreaterThan(1);
  const assign = async (call, reason) => { let last; for (const bed of free) { try { return await call('POST', `/admissions/${admission.id}/bed-assignments`, { bedId: bed.id, reasonForChange: reason }); } catch (e) { last = e; } } throw last; };
  await assign(doctor, 'TEST- by the admitting doctor');
  await login(page, 'NURSE');
  await page.goto(`/admissions/${admission.id}`); await settle(page);
  await page.getByRole('button', { name: 'Assign or change bed' }).click();
  const bedDialog = page.getByRole('dialog', { name: 'Assign a bed' });
  const choice = bedDialog.getByLabel('Available bed');
  await expect(choice.locator('option').nth(1)).toBeAttached({ timeout: 30_000 });
  const value = await choice.locator('option').evaluateAll((os) => os.find((o) => o.textContent.includes('TEST-'))?.value);
  await choice.selectOption(value);
  await bedDialog.getByRole('button', { name: 'Assign bed' }).click();
  await expect(bedDialog).toBeHidden({ timeout: 30_000 });
  const history = page.locator('section', { has: page.getByRole('heading', { name: 'Bed assignment history' }) }).last();
  await expect(history.getByText(/^By TEST-Nurse/)).toBeVisible({ timeout: 30_000 });
  await expect(history.getByText(/^By TEST-Doctor/)).toBeVisible();
  expect(await visibleErrors(page)).toEqual([]);
  await doctor('POST', `/admissions/${admission.id}/discharge`, { dischargedAt: new Date().toISOString(), disposition: 'home' }).catch(() => undefined);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});

test('a doctor cannot change the bed of a patient they did not admit and do not treat', async () => {
  test.skip(!['DOCTOR', 'SURGEON', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(180_000);
  const [doctor, reception, admin] = [await apiAs('DOCTOR'), await apiAs('RECEPTION'), await apiAs('ADMIN')];
  const patient = await reception('POST', '/patients', { first_name: `TEST-OTHERDOC${tag()}`, last_name: 'Seven', sex_at_birth: 'female', date_of_birth: '1985-01-01' });
  const visit = await admin('POST', '/encounters', { facilityId: FACILITY, patientId: patient.id, encounterType: 'inpatient', status: 'in_progress', startedAt: new Date().toISOString() });
  const admission = await admin('POST', '/admissions', { encounterId: visit.id, patientId: patient.id, admissionType: 'elective', admissionSource: 'home', admittedAt: new Date().toISOString() });
  const beds = await admin('GET', '/beds?status=available&page=1&limit=100');
  const bed = (beds.items ?? beds).find((b) => /^TEST-/.test(b.wardName ?? b.ward_name ?? ''));
  await expect(doctor('POST', `/admissions/${admission.id}/bed-assignments`, { bedId: bed.id }).then(() => 'allowed', (e) => e.message)).resolves.toMatch(/403|you admitted/);
  await admin('POST', `/admissions/${admission.id}/discharge`, { dischargedAt: new Date().toISOString(), disposition: 'home' }).catch(() => undefined);
});
