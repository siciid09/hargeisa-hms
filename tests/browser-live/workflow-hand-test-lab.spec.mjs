// Owner hand test, day 1 (2026-11-30), notes 18-19, 21-25, 30-31, 34, 37 on the real screens. TEST- data only.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, tag, testPatientWithVisit, watch } from './roles-lib.mjs';

test('lab: all results of an order at once, not verified yet, critical alert, verifier verifies', async ({ page }) => {
  test.skip(!['DOCTOR', 'LAB', 'LABVERIFIER', 'RECEPTION', 'ADMIN'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(480_000);
  const [doctor, lab, verifier, admin] = [await apiAs('DOCTOR'), await apiAs('LAB'), await apiAs('LABVERIFIER'), await apiAs('ADMIN')];
  const { patient, encounter, name } = await testPatientWithVisit('TEST-LABALL', 'female');
  const tests = (await lab('GET', '/lab-test-catalog?active=true&limit=50&offset=0')).items.filter((t) => /^TESTMW|^TESTMX/.test(t.code) && t.specimenType).slice(0, 2);
  expect(tests.length).toBe(2);
  // Ordered by the doctor without naming the requester or the visit: both are filled in (note 22).
  const request = await doctor('POST', '/service-requests', { facilityId: FACILITY, patientId: patient.id, requestType: 'laboratory', category: 'laboratory', serviceName: 'TEST- two tests', status: 'active', intent: 'order' });
  expect(request.encounterId).toBe(encounter.id);
  const order = await doctor('POST', '/lab-orders', { serviceRequestId: request.id, patientId: patient.id, testIds: tests.map((t) => t.id), specimenRequired: true });
  await doctor('POST', `/lab-orders/${order.id}/submit`, {});
  const detail = await doctor('GET', `/lab-orders/${order.id}`);
  expect(detail.encounterNumber).toBeTruthy();
  expect(detail.requestedByName).toMatch(/TEST-Doctor|Doctor/);
  const items = await lab('GET', `/lab-orders/${order.id}/items`);
  const list = Array.isArray(items) ? items : items.items;
  // Without a specimen, results are refused in plain words.
  await expect(lab('POST', `/lab-orders/${order.id}/results`, { items: [{ labOrderItemId: list[0].id, value: '10' }] })).rejects.toThrow(/Collect the specimen first/);
  const specimen = await lab('POST', '/specimens', { patientId: patient.id, labOrderId: order.id, encounterId: encounter.id, specimenType: tests[0].specimenType });
  for (const step of ['collect', 'receive', 'process', 'complete']) await lab('POST', `/specimens/${specimen.id}/${step}`, {});

  const problems = watch(page);
  await login(page, 'LAB');
  await page.goto(`/laboratory?open=${order.id}`); await settle(page);
  const dialog = page.getByRole('dialog', { name: 'Laboratory order' });
  await expect(dialog).toContainText('Requested by');
  await expect(dialog).not.toContainText(/workflow actions|Not linked/);
  await dialog.getByRole('button', { name: 'Enter results for this order' }).click();
  const form = dialog.getByRole('form', { name: 'Enter results for this order' });
  await form.getByLabel(`Result of ${tests[0].name}`, { exact: true }).fill('5');
  await form.getByLabel(`Result of ${tests[1].name}`, { exact: true }).fill('14.5');
  await form.getByLabel(`${tests[0].name} is critical`, { exact: true }).check();
  await page.screenshot({ path: 'tests/browser-live/_walk/look-enter-results.png' }).catch(() => {});
  await form.getByRole('button', { name: 'Save and release 2 results' }).click();
  await expect(dialog.getByRole('status').filter({ hasText: '2 results saved and released' })).toContainText('Critical alert sent to', { timeout: 40_000 });
  await expect(dialog).toContainText('Not verified yet');
  await expect(dialog.getByRole('button', { name: /^Verify / })).toHaveCount(0); // a technician cannot verify

  // The doctor: alert in the app, and the values on the record marked "Not verified yet" (notes 24, 34).
  const alerts = (await doctor('GET', '/notifications?limit=10&offset=0')).items;
  const alert = alerts.find((n) => n.title.includes(tests[0].name) && n.title.includes(name));
  expect(alert, 'critical alert').toBeTruthy();
  expect(alert.priority).toBe('urgent');
  await login(page, 'DOCTOR');
  await page.goto(`/clinical/${patient.id}`); await settle(page);
  const labs = page.locator('section', { has: page.getByRole('heading', { name: 'Laboratory results', exact: true }) }).last();
  await expect(labs).toContainText(`${tests[0].name}: 5`, { timeout: 30_000 });
  await expect(labs).toContainText('Not verified yet');
  await expect(labs).toContainText('Critical');
  await expect(labs).toContainText('(low)');
  await expect(page.getByText('access is not available for your current permissions')).toHaveCount(0);

  // The verifier: the critical one waits for the recorded call, the other is verified.
  const results = (await verifier('GET', `/lab-results?labOrderId=${order.id}&limit=10&offset=0`)).items;
  await login(page, 'LABVERIFIER');
  await page.goto(`/laboratory?open=${order.id}`); await settle(page);
  await dialog.getByRole('button', { name: 'Verify 2 results' }).click();
  await expect(dialog.getByRole('status').filter({ hasText: '1 result verified.' })).toContainText(`Not verified: ${tests[0].name}`, { timeout: 40_000 });
  const critical = results.find((r) => r.criticalResult);
  const doctorStaff = (await admin('GET', '/staff?q=TEST-Doctor&page=1&limit=5')).find((s) => (s.firstName ?? s.first_name) === 'TEST-Doctor');
  await verifier('POST', `/lab-results/${critical.id}/critical-notification`, { recipientStaffId: doctorStaff.id, method: 'Phone' });
  await page.goto(`/laboratory?open=${order.id}`); await settle(page);
  await dialog.getByRole('button', { name: 'Verify 1 result' }).click();
  await expect(dialog.getByRole('status').filter({ hasText: '1 result verified.' })).toBeVisible({ timeout: 40_000 });

  // One result window: plain words, no IDs (note 21).
  await page.goto(`/laboratory?resultId=${critical.id}`); await settle(page);
  const result = page.getByRole('dialog', { name: 'Laboratory result' });
  await expect(result).toContainText(tests[0].name);
  expect(await result.innerText()).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|order item|catalog test|workflow|analyte|association/i);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});

test('lab test list refuses junk', async () => {
  test.skip(!hasCredentials('ADMIN'), 'TEST- logins not configured');
  const admin = await apiAs('ADMIN');
  await expect(admin('POST', '/lab-test-catalog', { code: '64', name: 'TEST- Glucose', active: false })).rejects.toThrow(/-> 4\d\d/);
  await expect(admin('POST', '/lab-test-catalog', { code: `TEST${tag()}`, name: 'sdfvs', active: false })).rejects.toThrow(/-> 4\d\d/);
});

test('emergency: Triage button on the card, unfinished triage says so, 24-hour filter', async ({ page }) => {
  test.skip(!['NURSE', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(300_000);
  const problems = watch(page);
  const first = `TEST-TRIAGE${tag()}`;
  await login(page, 'NURSE');
  await page.goto('/emergency'); await settle(page);
  await page.getByRole('button', { name: 'New arrival' }).click();
  const dialog = page.getByRole('dialog', { name: 'New arrival' });
  await dialog.getByRole('button', { name: 'New patient' }).click();
  await dialog.getByLabel('First name').fill(first);
  await dialog.getByLabel(/^Father's name/).fill('Ali');
  await dialog.getByLabel('Sex').selectOption('male');
  await dialog.getByLabel('Age (years)').fill('40');
  await dialog.getByLabel('Relationship').selectOption('self');
  const facility = dialog.getByLabel('Facility');
  if (await facility.count()) await facility.selectOption(FACILITY).catch(() => {});
  await dialog.getByRole('button', { name: 'Start emergency visit' }).click();
  await expect(page.getByRole('status').filter({ hasText: `${first} Ali is in the emergency queue` })).toBeVisible({ timeout: 45_000 });
  const queue = page.getByRole('region', { name: 'Emergency queue' });
  await queue.getByRole('button', { name: `Triage ${first} Ali` }).click();
  const form = page.locator('#triage-panel');
  await form.getByLabel('Acuity').selectOption('2');
  await form.getByLabel('Main complaint').fill('TEST- chest pain');
  await form.getByRole('button', { name: 'Save triage' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Triage saved, but not finished yet. Press Finish triage.' })).toBeVisible({ timeout: 30_000 });
  await expect(form.getByRole('note')).toContainText('not finished');
  const card = queue.getByRole('listitem').filter({ hasText: first });
  await expect(card).toContainText('Triage not finished');
  await expect(card.getByRole('button', { name: `Finish triage ${first} Ali` })).toBeVisible();
  await form.getByRole('button', { name: 'Finish triage' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Triage finished.' })).toBeVisible({ timeout: 30_000 });
  await expect(card).not.toContainText('Triage not finished');
  await expect(card.getByRole('button', { name: /^(Finish triage|Triage) /i })).toHaveCount(0);
  // Long waits: counted in red above the list, one press shows them.
  const show = queue.getByRole('group', { name: 'Show' });
  await expect(show.getByRole('button', { name: /Last 24 hours/ })).toHaveAttribute('aria-pressed', 'true');
  const before = await queue.locator('ul').last().getByRole('listitem').count();
  if (await queue.getByText(/waited more than 24 hours/).count()) {
    await queue.getByRole('button', { name: 'Show them' }).click();
    expect(await queue.locator('ul').last().getByRole('listitem').count()).toBeGreaterThan(before);
  }
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});

test('appointments: the error shows at the top of the booking panel, the details have a clean header', async ({ page }) => {
  test.skip(!hasCredentials('RECEPTION'), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const { patient } = await testPatientWithVisit('TEST-BOOKERR', 'female');
  await login(page, 'RECEPTION');
  await page.goto(`/patients/${patient.id}`); await settle(page);
  await page.getByRole('button', { name: /Book appointment/ }).first().click();
  const panel = page.locator('.booking-panel');
  await expect(panel.getByRole('button', { name: 'Book', exact: true })).toBeVisible({ timeout: 30_000 });
  const clinic = panel.getByLabel('Clinic');
  if (!(await clinic.inputValue())) await clinic.selectOption({ index: 1 });
  await panel.getByRole('button', { name: 'Book', exact: true }).click();
  const alert = panel.getByRole('alert').first();
  await expect(alert).toContainText('Choose a free time');
  const [a, p] = [await alert.boundingBox(), await panel.boundingBox()];
  expect(a.y - p.y).toBeLessThan(260); // at the top, where the person looks
  await expect(panel.locator('#booking-missing')).toHaveClass(/text-rose-800/);
});

test('radiology: design tabs and folded old requests', async ({ page }) => {
  test.skip(!hasCredentials('RADIOLOGY'), 'TEST- logins not configured');
  await login(page, 'RADIOLOGY');
  await page.goto('/radiology'); await settle(page);
  for (const name of ['Overview', 'Orders', 'Studies', 'Reports']) {
    await page.getByRole('tablist', { name: 'Radiology sections' }).getByRole('tab', { name, exact: true }).click(); await settle(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${name} fits`).toBe(true);
  }
  await page.getByRole('tab', { name: 'Orders' }).click(); await settle(page);
  const old = page.locator('details', { hasText: 'Older requests without an order' });
  if (await old.count()) { await expect(old.getByRole('combobox').first()).toBeHidden(); await old.locator('summary').click(); await expect(old.getByRole('combobox').first()).toBeVisible(); }
});
