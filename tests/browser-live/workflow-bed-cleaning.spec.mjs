// M6 (owner 2026-11-23): a bed freed by a bed move (or discharge / transfer) needs cleaning; it
// cannot be given to the next patient until Housekeeping marks it clean. TEST- ward, beds and
// patients only.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, tag, testPatientWithVisit } from './roles-lib.mjs';

test('freed bed needs cleaning; refused until Housekeeping marks it clean', async ({ page }) => {
  test.skip(!['ADMIN', 'DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const t = tag();
  const admin = await apiAs('ADMIN');
  const ward = await admin('POST', '/wards', { facilityId: FACILITY, code: `TEST-WC-${t}`, name: `TEST-Ward Cleaning ${t}`, wardType: 'general' });
  const room = await admin('POST', `/wards/${ward.id}/rooms`, { wardId: ward.id, roomNumber: 'T-101', roomType: 'general' });
  const bed1 = await admin('POST', `/rooms/${room.id}/beds`, { wardId: ward.id, roomId: room.id, bedNumber: 'T1', bedType: 'standard' });
  const bed2 = await admin('POST', `/rooms/${room.id}/beds`, { wardId: ward.id, roomId: room.id, bedNumber: 'T2', bedType: 'standard' });

  const doctor = await apiAs('DOCTOR');
  const first = await testPatientWithVisit('TEST-BEDCLEAN-A', 'male', 'inpatient');
  const admission = await doctor('POST', '/admissions', { encounterId: first.encounter.id, patientId: first.patient.id, admissionType: 'inpatient', admissionReason: 'TEST- bed cleaning', admittedAt: new Date().toISOString() });
  await admin('POST', `/admissions/${admission.id}/bed-assignments`, { bedId: bed1.id });
  // Move the patient to bed 2: bed 1 now needs cleaning.
  await admin('POST', `/admissions/${admission.id}/bed-assignments`, { bedId: bed2.id, reasonForChange: 'TEST- move' });
  const waiting = await admin('GET', '/beds/cleaning');
  expect(waiting.map((b) => b.id)).toContain(bed1.id);

  // The next patient cannot get bed 1 yet.
  const second = await testPatientWithVisit('TEST-BEDCLEAN-B', 'female', 'inpatient');
  const admission2 = await doctor('POST', '/admissions', { encounterId: second.encounter.id, patientId: second.patient.id, admissionType: 'inpatient', admissionReason: 'TEST- bed cleaning', admittedAt: new Date().toISOString() });
  await expect(admin('POST', `/admissions/${admission2.id}/bed-assignments`, { bedId: bed1.id })).rejects.toThrow(/-> 409 This bed needs cleaning first/);

  // Bed board shows it; Housekeeping marks it clean on its page.
  await login(page, 'ADMIN');
  await page.goto('/housekeeping'); await settle(page);
  const panel = page.getByRole('region', { name: 'Beds to clean' });
  const row = panel.getByRole('listitem').filter({ hasText: `TEST-Ward Cleaning ${t} · Bed T1` });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Mark clean' }).click();
  await expect(panel.getByRole('status')).toContainText(`TEST-Ward Cleaning ${t} · Bed T1 is clean and available.`);
  await expect(row).toHaveCount(0);

  // Now bed 1 can be assigned.
  await admin('POST', `/admissions/${admission2.id}/bed-assignments`, { bedId: bed1.id });
});
