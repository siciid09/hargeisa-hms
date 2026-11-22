// Backlog 2026-11-22 item 10: modern patient page. Header with key facts and actions that are
// never clipped, allergy alert, summary tiles and section links.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

for (const width of [1280, 1024, 390]) {
  test(`doctor sees the redesigned patient page at ${width}px`, async ({ page }) => {
    test.skip(!['DOCTOR', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
    const { patient, encounter } = await testPatientWithVisit('TEST-PROF');
    const doctor = await apiAs('DOCTOR');
    await doctor('POST', `/patients/${patient.id}/allergies`, { patientId: patient.id, encounterId: encounter.id, substanceName: 'TEST-Penicillin', clinicalStatus: 'active', verificationStatus: 'confirmed', criticality: 'high' });
    const problems = watch(page);
    await login(page, 'DOCTOR');
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`/patients/${patient.id}`); await settle(page);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('TEST-PROF');
    await expect(page.getByRole('alert').filter({ hasText: 'Allergies' })).toContainText('TEST-Penicillin');
    await expect(page.locator('#history')).toContainText('TEST-Penicillin');
    await expect(page.getByRole('region', { name: 'Summary' })).toContainText('Allergies');
    // Header actions are fully visible inside the page.
    for (const name of ['Open clinical record']) {
      const link = page.getByRole('link', { name, exact: true });
      await expect(link).toBeVisible();
      const box = await link.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    if (process.env.HMS_SHOT_DIR) await page.screenshot({ path: `${process.env.HMS_SHOT_DIR}/patient-top-${width}.png` });
    await page.getByRole('navigation', { name: 'Jump to part of the record' }).getByRole('link', { name: 'History' }).click();
    await expect(page.getByRole('heading', { name: 'History', exact: true })).toBeInViewport();
    if (process.env.HMS_SHOT_DIR) await page.screenshot({ path: `${process.env.HMS_SHOT_DIR}/patient-${width}.png` });
    expect(await visibleErrors(page)).toEqual([]);
    expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
  });
}
