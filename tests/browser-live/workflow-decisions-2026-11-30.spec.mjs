// Owner decisions 2026-11-30: theatres screen, midwife registers the baby, hospital time; hand test note 41.
// TEST- data only; no price, deposit or rate is set.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, tag, testPatientWithVisit, watch } from './roles-lib.mjs';

test('admin adds, edits and switches off a theatre; others cannot', async ({ page }) => {
  test.skip(!['ADMIN', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const admin = await apiAs('ADMIN');
  await expect((await apiAs('RECEPTION'))('POST', '/locations', { facilityId: FACILITY, name: 'TEST-No', locationType: 'theatre' })).rejects.toThrow(/-> 403/);
  const name = `TEST-Theatre Screen ${tag()}`;
  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Wards, Rooms & Beds', exact: true }).click(); await settle(page);
  await page.locator('#location-facility').selectOption(FACILITY, { timeout: 60_000 });
  const panel = page.getByRole('region', { name: 'Operating theatres' });
  await panel.getByRole('button', { name: 'Add theatre' }).click();
  const form = panel.getByRole('form', { name: 'Add theatre' });
  await form.getByRole('button', { name: 'Save theatre' }).click();
  await expect(form.getByRole('alert')).toHaveText('Type the theatre name.');
  await form.getByLabel('Theatre name').fill(name);
  await form.getByLabel('Floor (optional)').fill('First floor');
  await form.getByRole('button', { name: 'Save theatre' }).click();
  await expect(panel.getByRole('status')).toHaveText(`${name} saved.`, { timeout: 30_000 });
  const row = panel.getByRole('listitem').filter({ hasText: name });
  await expect(row).toContainText('First floor');
  await expect(row).toContainText('Active');
  // The same name twice is refused.
  await panel.getByRole('button', { name: 'Add theatre' }).click();
  await form.getByLabel('Theatre name').fill(name.toLowerCase());
  await form.getByRole('button', { name: 'Save theatre' }).click();
  await expect(form.getByRole('alert')).toContainText('already exists');
  await form.getByRole('button', { name: 'Cancel' }).click();
  // Edit and switch off; it stays findable.
  await row.getByRole('button', { name: `Edit ${name}` }).click();
  const edit = panel.getByRole('form', { name: 'Edit theatre' });
  await edit.getByLabel('Code (optional)').fill(`TEST-OT-${tag()}`);
  await edit.getByLabel('Can be booked (active)').uncheck();
  await edit.getByRole('button', { name: 'Save theatre' }).click();
  await expect(panel.getByRole('status')).toHaveText(`${name} saved.`, { timeout: 30_000 });
  await expect(row).toHaveCount(0);
  await panel.getByLabel(/Show switched off/).check();
  await expect(row).toContainText('Switched off');
  await expect(row).toContainText('First floor');
  const saved = await admin('GET', `/locations?facilityId=${FACILITY}&locationType=theatre&page=1&limit=100`);
  expect((saved.items ?? saved).find((t) => t.name === name)).toMatchObject({ active: false, locationType: 'theatre' });
  expect(problems).toEqual([]);
});

test('midwife and obstetrician register a baby as a patient, and still cannot register others', async ({ page }) => {
  test.skip(!['MIDWIFE', 'OBSTETRICIAN', 'NURSE', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(300_000);
  const problems = watch(page);
  for (const role of ['MIDWIFE', 'OBSTETRICIAN']) {
    const api = await apiAs(role); const midwife = await apiAs('MIDWIFE'); const obstetrician = await apiAs('OBSTETRICIAN');
    const { patient, name } = await testPatientWithVisit(`TEST-BABY${role.slice(0, 2)}`, 'female');
    const lmp = new Date(Date.now() - 39 * 7 * 86400_000).toISOString().slice(0, 10);
    const pregnancy = await midwife('POST', '/maternity/pregnancies', { patientId: patient.id, lmpDate: lmp, gravida: 1, para: 0 });
    await obstetrician('POST', `/maternity/pregnancies/${pregnancy.id}/actions/admit_labour`, { onsetType: 'spontaneous', cervicalDilationCm: 6, fetalHeartRate: 140 });
    await midwife('POST', `/maternity/pregnancies/${pregnancy.id}/actions/record_delivery`, { deliveryAt: new Date(Date.now() - 300_000).toISOString(), deliveryMode: 'spontaneous_vaginal', estimatedBloodLossMl: 200, placentaComplete: true, maternalCondition: 'TEST- stable', newborns: [{ sexAtBirth: 'female', birthWeightG: 3200, apgar1: 8, apgar5: 9 }] });
    const baby = (await midwife('GET', `/maternity/pregnancies/${pregnancy.id}`)).newborns[0];
    await expect((await apiAs('NURSE'))('POST', `/newborns/${baby.id}/register-patient`, {})).rejects.toThrow(/-> 403/);
    await expect(api('POST', '/patients', { first_name: `TEST-Not${tag()}`, sex_at_birth: 'male' })).rejects.toThrow(/-> 403/);
    await login(page, role);
    await page.goto(`/maternity?open=${pregnancy.id}`); await settle(page);
    await page.getByRole('button', { name: 'Register as patient' }).first().click();
    await expect(page.getByRole('status').filter({ hasText: /registered as a patient \(MRN-\d+\), linked to the mother/ })).toBeVisible({ timeout: 40_000 });
    expect((await midwife('GET', `/maternity/pregnancies/${pregnancy.id}`)).newborns[0].id).toBe(baby.id);
    expect(name).toContain('TEST-BABY');
  }
  expect(problems).toEqual([]);
});

test('my queue, Done today: every row has a ticket, the whole name and a status (note 41)', async ({ page }) => {
  test.skip(!['ADMIN', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const [admin, reception] = [await apiAs('ADMIN'), await apiAs('RECEPTION')];
  const opd = (await admin('GET', '/queues?q=TEST-OPD%20Clinic&limit=10')).find((q) => q.name === 'TEST-OPD Clinic');
  const { patient, name } = await testPatientWithVisit('TEST-MYQ-LONGNAME-FORTHECARD', 'female');
  const entry = await reception('POST', `/queues/${opd.id}/entries`, { patientId: patient.id, priority: 'urgent' });
  expect(entry.ticketNumber).toMatch(/^U-\d{3}$/);
  await admin('POST', `/queue-entries/${entry.id}/actions/no_show`, {});
  await page.setViewportSize({ width: 1366, height: 768 });
  await login(page, 'ADMIN');
  await page.goto(`/queues/work?queue=${opd.id}`); await settle(page);
  const done = page.getByRole('region', { name: 'Done today' }).getByRole('listitem');
  await expect(done.filter({ hasText: name })).toBeVisible({ timeout: 30_000 });
  for (const text of await done.allInnerTexts()) {
    expect(text).toMatch(/[REU]-\d{3}|No ticket/);
    expect(text).toMatch(/Done|No-show|Cancelled/);
  }
  const cut = await done.evaluateAll((rows) => rows.flatMap((row) => [...row.querySelectorAll('p')]).filter((p) => p.scrollWidth > p.clientWidth + 1).map((p) => p.innerText));
  expect(cut).toEqual([]);
});
