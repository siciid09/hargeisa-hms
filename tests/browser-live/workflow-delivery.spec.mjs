// Maternity: the midwife records a delivery (with a newborn) in the browser for a TEST- mother
// who was registered antenatally and admitted in labour (set up through the API).
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

const localDateTime = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

test('maternity: midwife records the delivery and newborn; the baby is registered as a patient linked to the mother', async ({ page, browser }) => {
  test.skip(!['MIDWIFE', 'OBSTETRICIAN', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  const { patient, name } = await testPatientWithVisit('TEST-PW-MAT', 'female');
  const midwife = await apiAs('MIDWIFE'); const obstetrician = await apiAs('OBSTETRICIAN');
  const lmp = new Date(Date.now() - 39 * 7 * 86400_000).toISOString().slice(0, 10);
  const pregnancy = await midwife('POST', '/maternity/pregnancies', { patientId: patient.id, lmpDate: lmp, gravida: 1, para: 0 });
  await obstetrician('POST', `/maternity/pregnancies/${pregnancy.id}/actions/admit_labour`, { onsetType: 'spontaneous', cervicalDilationCm: 6, fetalHeartRate: 140 });

  const problems = watch(page);
  await login(page, 'MIDWIFE');
  await page.goto('/maternity'); await settle(page);
  await page.getByRole('tablist', { name: 'Maternity view' }).getByRole('tab', { name: 'In labour' }).click().catch(async () => {
    await page.getByRole('button', { name: 'In labour' }).click();
  });
  await settle(page);
  await page.getByRole('region', { name: 'Pregnancies' }).getByRole('button', { name: new RegExp(name) }).click();
  await page.getByRole('button', { name: 'Record delivery' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Delivery time').fill(localDateTime(new Date(Date.now() - 5 * 60000)));
  await dialog.getByLabel('Estimated blood loss (ml)').fill('300');
  await dialog.getByLabel('Placenta complete').selectOption('yes');
  await dialog.getByLabel('Maternal condition').fill('TEST- stable');
  await dialog.getByLabel('Baby 1 sex').selectOption('male');
  await dialog.getByLabel('Weight (g)').fill('3300');
  await dialog.getByLabel('Apgar 1 min').fill('8');
  await dialog.getByLabel('Apgar 5 min').fill('9');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status').filter({ hasText: /Record delivery recorded/i })).toBeVisible();
  const detail = await midwife('GET', `/maternity/pregnancies/${pregnancy.id}`);
  expect(detail.stage ?? detail.pregnancy?.stage).toBe('postnatal');
  expect(problems, problems.join('\n')).toEqual([]);
  expect(await visibleErrors(page)).toEqual([]);

  // M7 (owner 2026-11-23): the baby gets their own patient record (own MRN), linked to the mother.
  test.skip(!hasCredentials('ADMIN'), 'admin login not configured');
  const adminContext = await browser.newContext(); const admin = await adminContext.newPage();
  await login(admin, 'ADMIN');
  await admin.goto(`/maternity?open=${pregnancy.id}`); await settle(admin);
  await admin.getByRole('button', { name: 'Register as patient' }).first().click();
  await expect(admin.getByRole('status').filter({ hasText: /registered as a patient \(MRN-\d+\), linked to the mother/ })).toBeVisible({ timeout: 30_000 });
  const baby = admin.getByRole('link', { name: "Open baby's record" }).first();
  await expect(baby).toBeVisible();
  await baby.click(); await settle(admin);
  await expect(admin.getByRole('heading', { level: 1 })).toContainText(`Baby of ${name}`);
  await expect(admin.getByRole('region', { name: 'Mother' })).toBeVisible();
  await admin.getByRole('link', { name: "Open the mother's record" }).click(); await settle(admin);
  await expect(admin.getByRole('region', { name: 'Babies' })).toContainText(`Baby of ${name}`);
  // Registering the same baby twice is refused.
  const newborn = (await midwife('GET', `/maternity/pregnancies/${pregnancy.id}`)).newborns[0];
  await expect((await apiAs('ADMIN'))('POST', `/newborns/${newborn.id}/register-patient`, {})).rejects.toThrow(/-> 409 This baby is already registered/);
  await adminContext.close();
});
