// Surgery: the anaesthetist completes the WHO sign-in checklist in the browser for a TEST-
// operation that the doctor requested and the surgeon scheduled (set up through the API).
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, staffIdByFirstName, tag, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

test('surgery: anaesthetist records the WHO sign-in checklist', async ({ page }) => {
  test.skip(!['ANAESTHETIST', 'SURGEON', 'DOCTOR', 'RECEPTION', 'ADMIN'].every(hasCredentials), 'TEST- logins not configured');
  const { patient, encounter, name } = await testPatientWithVisit('TEST-PW-SURG', 'female', 'inpatient');
  const admin = await apiAs('ADMIN'); const doctor = await apiAs('DOCTOR'); const surgeon = await apiAs('SURGEON');
  const theatre = await admin('POST', '/locations', { facilityId: FACILITY, code: `TEST-OT-${tag()}`, name: `TEST-Theatre PW ${tag()}`, locationType: 'theatre', active: true });
  const request = await doctor('POST', '/surgery/requests', { patientId: patient.id, encounterId: encounter.id, facilityId: FACILITY, procedureName: 'TEST- browser hernia repair', urgency: 'elective', reason: 'TEST- browser walkthrough' });
  const start = new Date(Date.now() + 2 * 3600_000);
  await surgeon('POST', `/surgery/requests/${request.id}/schedule`, { theatreLocationId: theatre.id, scheduledStartAt: start.toISOString(), scheduledEndAt: new Date(start.valueOf() + 90 * 60000).toISOString(),
    leadSurgeonStaffId: await staffIdByFirstName('TEST-Surgeon'), anesthetistStaffId: await staffIdByFirstName('TEST-Anaesthetist') });
  await surgeon('POST', `/patients/${patient.id}/consents`, { consentType: 'surgery', signedByName: `${name} Patient`, signerRelationship: 'self', witnessStaffId: await staffIdByFirstName('TEST-Nurse'), notes: 'TEST- consent' });

  const problems = watch(page);
  await login(page, 'ANAESTHETIST');
  await page.goto('/surgery'); await settle(page);
  const card = page.locator('article').filter({ hasText: name });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Sign in' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const item = (text) => dialog.locator('li').filter({ hasText: text });
  for (const q of ['confirmed identity', 'Anaesthesia machine', 'Pulse oximeter']) await item(q).getByLabel('Confirmed').check();
  await item('Site marked').getByLabel('Yes').check();
  await item('known allergy').getByLabel('No').check();
  await item('Difficult airway').getByLabel('No').check();
  await item('blood loss').getByLabel('No').check();
  await dialog.getByRole('button', { name: 'Record sign in' }).click();
  await expect(dialog).toBeHidden();
  await expect(card.getByLabel('WHO checklist progress').getByText(/✓ Sign in/)).toBeVisible();
  expect(problems, problems.join('\n')).toEqual([]);
  expect(await visibleErrors(page)).toEqual([]);
  await admin('PATCH', `/locations/${theatre.id}`, { active: false });
});
