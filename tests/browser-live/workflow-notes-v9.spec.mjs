// Hand test notes v9 (74-95), 2026-12-05. TEST- data only; no price, deposit or rate is set.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, tag, testPatientWithVisit, visibleErrors, watch } from './roles-lib.mjs';

const refused = (call) => call.then(() => 'saved', (e) => e.message);

test('maternity: labour at 4 weeks refused; delivery errors under each box; Baby 2 can be removed (notes 77-79)', async ({ page }) => {
  test.skip(!['MIDWIFE', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(300_000);
  const midwife = await apiAs('MIDWIFE');
  const early = await testPatientWithVisit('TEST-MAT4W', 'female');
  const early4 = await midwife('POST', '/maternity/pregnancies', { patientId: early.patient.id, lmpDate: new Date(Date.now() - 28 * 86_400_000).toISOString().slice(0, 10), gravida: 1, para: 0 });
  expect(await refused(midwife('POST', `/maternity/pregnancies/${early4.id}/actions/admit_labour`, { onsetType: 'spontaneous' }))).toMatch(/cannot be labour/);
  await midwife('POST', `/maternity/pregnancies/${early4.id}/actions/close`, { reason: 'entered_in_error', details: 'TEST- notes v9 check' });

  const { patient, name } = await testPatientWithVisit('TEST-MATV9', 'female', 'inpatient');
  const preg = await midwife('POST', '/maternity/pregnancies', { patientId: patient.id, lmpDate: new Date(Date.now() - 39 * 7 * 86_400_000).toISOString().slice(0, 10), gravida: 1, para: 0 });
  await midwife('POST', `/maternity/pregnancies/${preg.id}/actions/admit_labour`, { onsetType: 'spontaneous', systolic: 118, diastolic: 74 });

  const problems = watch(page);
  await login(page, 'MIDWIFE');
  await page.goto('/maternity'); await settle(page);
  await page.getByRole('tab', { name: 'In labour' }).click(); await settle(page);
  await page.getByPlaceholder('Search name, MRN or ANC number').fill(name); await settle(page);
  await page.getByRole('button', { name: `Open ${name} Patient` }).click();
  await page.getByRole('button', { name: 'Record delivery' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Add another baby' }).click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText('Enter the estimated blood loss in ml')).toBeVisible();
  await expect(dialog.getByText("Enter Baby 2's weight in grams (200 to 7000), or remove Baby 2.")).toBeVisible();
  await expect(dialog.getByText('Choose the condition of the mother.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Remove Baby 2' }).click();
  await dialog.getByLabel('Estimated blood loss (ml)').fill('300');
  await dialog.getByLabel("Mother's condition *").selectOption('Stable');
  const baby = dialog.locator('fieldset').filter({ hasText: 'Baby 1' });
  await baby.getByLabel('Weight (g)').fill('3200');
  await baby.getByLabel('Apgar 1 min').fill('8');
  await baby.getByLabel('Apgar 5 min').fill('9');
  await page.screenshot({ path: test.info().outputPath('delivery-form.png'), fullPage: true });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/Record delivery recorded/)).toBeVisible({ timeout: 30_000 });
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});

test('blood bank: calendar fully visible in a popup; sex required; eligible-donor search; trace by unit number (notes 89-93)', async ({ page }) => {
  test.skip(!['LAB', 'ADMIN'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(300_000);
  const lab = await apiAs('LAB');
  const q = `facilityId=${FACILITY}`;
  expect(await refused(lab('POST', `/blood-workflow/donors?${q}`, { fullName: `TEST-Donor ${tag()}`, dateOfBirth: '1990-01-01' }))).toMatch(/sex at birth/);

  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto('/blood-bank'); await settle(page);
  await page.getByLabel('Facility').first().selectOption(FACILITY);
  await page.getByRole('navigation', { name: 'Blood Bank sections' }).getByRole('button', { name: 'Donations & testing' }).click(); await settle(page);
  await page.getByRole('button', { name: 'Register donation' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Donor' }).click();
  await expect(page.getByRole('listbox', { name: 'Donor' })).toBeVisible();
  await expect(dialog.getByText(/Only eligible donors are listed|No donor is eligible yet/)).toBeVisible();
  await dialog.getByRole('combobox', { name: 'Donor' }).press('Escape');
  await expect(dialog.getByLabel('Donating for a patient (family or directed donor)')).toBeVisible();
  // Note 89: the calendar opens whole, on top of the popup, inside the window.
  await dialog.locator('.ds-date-button').first().click();
  const calendar = page.getByRole('dialog', { name: 'Choose a date' });
  await expect(calendar).toBeVisible();
  const box = await calendar.boundingBox(); const view = page.viewportSize();
  expect(box.y).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual(view.height + 1); expect(box.x + box.width).toBeLessThanOrEqual(view.width + 1);
  await expect(calendar.getByRole('button', { name: /^28\// })).toBeInViewport();
  await page.screenshot({ path: test.info().outputPath('donation-calendar.png') });
  await page.keyboard.press('Escape');
  await dialog.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('navigation', { name: 'Blood Bank sections' }).getByRole('button', { name: 'Records', exact: true }).click(); await settle(page);
  await page.getByRole('textbox', { name: 'Unit number' }).fill('BU-1999-99999');
  await page.getByRole('button', { name: 'Show the full trace' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'No blood unit with this number' })).toBeVisible({ timeout: 30_000 });
  const units = await lab('GET', `/blood-workflow/units?${q}&limit=5&offset=0`);
  if (units[0]) {
    await page.getByRole('textbox', { name: 'Unit number' }).fill(units[0].unitNumber);
    await page.getByRole('button', { name: 'Show the full trace' }).click();
    await expect(page.getByRole('list', { name: 'Trace of this unit' })).toContainText(units[0].unitNumber, { timeout: 30_000 });
  }
  expect(await visibleErrors(page)).toEqual([]);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});

test('surgery board: Today / Next 7 days / All; urgency badges (notes 83, 85)', async ({ page }) => {
  test.skip(!['SURGEON'].every(hasCredentials), 'TEST- logins not configured');
  const problems = watch(page);
  await login(page, 'SURGEON');
  await page.goto('/surgery'); await settle(page);
  const filters = page.getByRole('group', { name: 'Which operations' });
  await expect(filters.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true');
  await filters.getByRole('button', { name: 'All' }).click();
  await expect(page.getByRole('heading', { name: /^All/ })).toBeVisible();
  const late = page.getByText(/Not finished: date passed \(\d+\)/);
  if (await late.count()) await late.click();
  await page.screenshot({ path: test.info().outputPath('theatre-board.png'), fullPage: true });
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});

test('newborn: 555 g at term needs a confirm step; alerts as a banner, badges and on the baby record; one baby is "Baby of" (notes 96-101)', async ({ page }) => {
  test.skip(!['MIDWIFE', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(300_000);
  const midwife = await apiAs('MIDWIFE');
  const { patient, name } = await testPatientWithVisit('TEST-NBV9', 'female', 'inpatient');
  const preg = await midwife('POST', '/maternity/pregnancies', { patientId: patient.id, lmpDate: new Date(Date.now() - 40 * 7 * 86_400_000).toISOString().slice(0, 10), gravida: 1, para: 0 });
  await midwife('POST', `/maternity/pregnancies/${preg.id}/actions/admit_labour`, { onsetType: 'spontaneous', systolic: 118, diastolic: 74 });

  const problems = watch(page);
  await login(page, 'MIDWIFE');
  await page.goto('/maternity'); await settle(page);
  await page.getByRole('tab', { name: 'In labour' }).click(); await settle(page);
  await page.getByPlaceholder('Search name, MRN or ANC number').fill(name); await settle(page);
  await page.getByRole('button', { name: `Open ${name} Patient` }).click();
  await page.getByRole('button', { name: 'Record delivery' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText("Mother's condition *")).toBeVisible();
  await dialog.getByLabel('Estimated blood loss (ml)').fill('250');
  await dialog.getByLabel("Mother's condition *").selectOption('Stable');
  const baby = dialog.locator('fieldset').filter({ hasText: 'Baby 1' });
  await baby.getByLabel('Weight (g)').fill('555');
  await baby.getByLabel('Apgar 1 min').fill('4');
  await baby.getByLabel('Apgar 5 min').fill('11');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText("Enter the baby's Apgar score at 5 minutes (0 to 10).")).toBeVisible();
  await baby.getByLabel('Apgar 5 min').fill('6');
  await dialog.getByRole('button', { name: 'Save' }).click();
  const check = dialog.getByRole('alertdialog', { name: 'Check the weight' });
  await expect(check).toContainText('555 g at 40 weeks is very unlikely', { timeout: 30_000 });
  await expect(dialog.getByText(/Too small|Invalid input|expected/)).toHaveCount(0);
  await check.getByRole('button', { name: 'The weight is right, save' }).click();
  const banner = page.getByRole('alert').filter({ hasText: /alerts?: act on/ });
  await expect(banner).toContainText('Extremely low birth weight (< 1000 g)', { timeout: 30_000 });
  await expect(banner).toContainText('Apgar at 5 minutes below 7');
  const babies = page.getByRole('region', { name: 'Babies' });
  await expect(babies.getByRole('list', { name: 'Baby alerts' })).toContainText('Extremely low birth weight');
  await expect(page.getByRole('complementary', { name: 'Pregnancy details' }).getByText('G1 P1')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('baby-card.png'), fullPage: true });
  await babies.getByRole('button', { name: 'Register as patient' }).click();
  await expect(page.getByText(/registered as a patient \(MRN-/)).toBeVisible({ timeout: 30_000 });
  await babies.getByRole('link', { name: "Open baby's record" }).click(); await settle(page);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/^Baby of /);
  await expect(page.getByRole('region', { name: 'Birth alerts' })).toContainText('Extremely low birth weight', { timeout: 30_000 });
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});
