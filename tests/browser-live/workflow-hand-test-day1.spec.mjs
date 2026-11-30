// Owner hand test, day 1 (2026-11-30), notes 2, 10, 11, 13, 15 and 16 on the real screens. TEST- data only.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, tag, testPatientWithVisit, watch } from './roles-lib.mjs';

const phone = () => `63${String(Date.now()).slice(-7)}`;
const spaced = (d) => `+252 ${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5)}`;
const findQueue = async (admin, name) => (await admin('GET', `/queues?q=${encodeURIComponent(name)}&limit=10`)).find((q) => q.name === name);

test('registration: phone required, or "Patient has no phone" with a reason; old patients can be edited', async ({ page }) => {
  test.skip(!hasCredentials('RECEPTION'), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const reception = await apiAs('RECEPTION');
  await expect(reception('POST', '/patients', { first_name: `TEST-NoPhone${tag()}`, sex_at_birth: 'male', date_of_birth_estimated: true, no_phone_reason: '' })).rejects.toThrow(/422 Enter the phone number/);
  const problems = watch(page);
  await login(page, 'RECEPTION');
  await page.goto('/patients'); await settle(page);
  await page.getByRole('button', { name: 'Register patient' }).first().click();
  const dialog = page.getByRole('dialog').first();
  const first = `TEST-NoPhone${tag()}`;
  await dialog.getByLabel('First name').fill(first);
  await dialog.getByRole('combobox', { name: 'Sex' }).selectOption('female');
  await dialog.getByRole('button', { name: 'Register patient' }).click();
  await expect(dialog.getByText('Enter the phone number, or tick "Patient has no phone".')).toBeVisible();
  await dialog.getByLabel('Patient has no phone').check();
  await expect(dialog.getByText("add a relative's phone below", { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: 'Register patient' }).click();
  await expect(dialog.getByText('Write why there is no phone (at least 3 letters).')).toBeVisible();
  await dialog.getByLabel('Why is there no phone?').fill('elderly');
  await dialog.getByRole('button', { name: 'Register patient' }).click();
  await expect(page.getByText(/Patient MRN-\d+ registered\./)).toBeVisible();
  const saved = (await reception('GET', `/patients/search?q=${encodeURIComponent(first)}&page=1&limit=5`)).find((p) => p.first_name === first);
  expect((await reception('GET', `/patients/${saved.id}`)).no_phone_reason).toBe('elderly');
  // Editing keeps the reason; adding a phone clears it.
  await page.goto(`/patients?patientId=${saved.id}&edit=1`); await settle(page);
  const edit = page.getByRole('dialog', { name: 'Edit patient details' });
  await expect(edit.getByLabel('Why is there no phone?')).toHaveValue('elderly');
  await edit.getByLabel('Patient has no phone').uncheck();
  await edit.getByLabel('Phone number after +252').first().fill(phone());
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Patient details saved.').first()).toBeVisible({ timeout: 30_000 });
  expect((await reception('GET', `/patients/${saved.id}`)).no_phone_reason).toBeNull();
  expect(problems).toEqual([]);
});

test('edit patient: a phone another patient has shows the same duplicate popup', async ({ page }) => {
  test.skip(!hasCredentials('RECEPTION'), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const reception = await apiAs('RECEPTION');
  const digits = phone();
  const other = await reception('POST', '/patients', { first_name: `TEST-Owner${tag()}`, sex_at_birth: 'male', date_of_birth_estimated: true, contacts: [{ contact_type: 'phone', contact_value: spaced(digits), label: 'Mobile' }] });
  const mine = await reception('POST', '/patients', { first_name: `TEST-Editor${tag()}`, sex_at_birth: 'female', date_of_birth_estimated: true });
  await login(page, 'RECEPTION');
  await page.goto(`/patients?patientId=${mine.id}&edit=1`); await settle(page);
  const dialog = page.getByRole('dialog', { name: 'Edit patient details' });
  await dialog.getByLabel('Patient has no phone').uncheck();
  await dialog.getByLabel('Phone number after +252').first().fill(digits);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  const popup = page.getByRole('alertdialog', { name: 'This patient may already be registered' });
  await expect(popup).toContainText(other.medical_record_number);
  await expect(popup).not.toContainText(mine.medical_record_number);
  await popup.getByRole('button', { name: 'Ignore and continue' }).click();
  await expect(page.getByText('Patient details saved.').first()).toBeVisible({ timeout: 30_000 });
});

test('my queue: what has no price is named, errors show in the popup, prescription warnings, radiology and ward queues', async ({ page }) => {
  test.skip(!['ADMIN', 'RECEPTION', 'DOCTOR', 'PHARMACY', 'BILLING'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(420_000);
  const [admin, reception, billing] = [await apiAs('ADMIN'), await apiAs('RECEPTION'), await apiAs('BILLING')];
  for (const name of ['TEST-Radiology', 'TEST-Ward']) expect((await findQueue(admin, name))?.active, `${name} is set up`).toBe(true);
  const opd = await findQueue(admin, 'TEST-OPD Clinic');
  const pharmacyQueue = await findQueue(admin, 'TEST-Pharmacy');
  const { patient, name } = await testPatientWithVisit('TEST-DAY1', 'female');
  const entry = await reception('POST', `/queues/${opd.id}/actions/join`, { patientId: patient.id, priority: 'routine' });
  // ADMIN calls the patient, so TEST-Doctor is not the doctor in charge.
  await admin('POST', `/queue-entries/${entry.id}/actions/call`, {});

  const board = await admin('GET', `/queues/${opd.id}/board`);
  const status = board.entries.find((e) => e.id === entry.id).payStatus;
  const problems = watch(page);
  await login(page, 'RECEPTION');
  await page.goto(`/queues/work?queue=${opd.id}`); await settle(page);
  const card = page.getByRole('region', { name: /In consultation/ }).getByRole('listitem').filter({ hasText: name });
  await expect(card).toContainText(status.label, { timeout: 30_000 });
  if (status.state === 'needs_price') {
    // Note 2: the missing service is named here, and at the top of the bill.
    expect(status.label).toMatch(/no price yet: .+/);
    await expect(card).toContainText('Ask billing to set the price');
    const bill = await billing('GET', `/billing/patients/${patient.id}/bill`);
    expect(bill.groups.some((g) => g.items.some((i) => i.needsPrice))).toBe(true);
  }
  // Note 13: the refusal is inside the popup.
  if (['not_paid', 'needs_price'].includes(status.state)) {
    await card.getByRole('button', { name: 'Allow without payment' }).click();
    const allow = page.getByRole('dialog', { name: 'Allow without payment' });
    await allow.getByLabel('Reason').fill('TEST- should be refused');
    await allow.getByRole('button', { name: 'Allow', exact: true }).click();
    await expect(allow.getByRole('alert')).toContainText('Only the doctor in charge, the department head or an administrator');
    await allow.getByRole('button', { name: 'Cancel' }).click();
    await admin('POST', '/billing/clearances', { entityType: 'queue_entry', entityId: entry.id, reason: 'TEST- automatic test' });
  }

  // Note 16: Prescription chosen, nothing written.
  await login(page, 'DOCTOR');
  await page.goto(`/queues/work?queue=${opd.id}`); await settle(page);
  await page.getByLabel(/Only my patients/).uncheck();
  const mine = page.getByRole('region', { name: /In consultation/ }).getByRole('listitem').filter({ hasText: name });
  await mine.getByRole('button', { name: /Finish consult/ }).click();
  const finish = page.getByRole('dialog', { name: 'Finish consultation' });
  await expect(finish.getByText(/No active (radiology|ward) queue/)).toHaveCount(0);
  await finish.getByRole('checkbox', { name: /Prescription/ }).check();
  await expect(finish.getByRole('alert')).toContainText('No prescription written yet.');
  await expect(finish.getByRole('link', { name: 'Write the prescription' })).toHaveAttribute('href', `/clinical/${patient.id}?section=medications`);
  await finish.getByRole('button', { name: 'Finish and send' }).click();
  await expect(finish.getByText('Write it first, or tick', { exact: false })).toBeVisible();
  await finish.getByLabel('Send without a prescription').check();
  await finish.getByRole('button', { name: 'Finish and send' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Sent to' })).toBeVisible({ timeout: 30_000 });

  // The pharmacist is warned before closing with nothing dispensed.
  await login(page, 'PHARMACY');
  await page.goto(`/queues/work?queue=${pharmacyQueue.id}`); await settle(page);
  const waiting = page.getByRole('region', { name: 'Waiting' }).getByRole('listitem').filter({ hasText: name });
  await waiting.getByRole('button', { name: 'Call', exact: true }).click();
  const served = page.getByRole('region', { name: 'Being served' }).getByRole('listitem').filter({ hasText: name });
  await served.getByRole('button', { name: 'Done', exact: true }).click();
  const warning = page.getByRole('alertdialog', { name: 'Nothing dispensed' });
  await expect(warning).toContainText('no prescription was written for this visit');
  await warning.getByRole('button', { name: 'Go back' }).click();
  await served.getByRole('button', { name: 'Done', exact: true }).click();
  await warning.getByRole('button', { name: 'Done without medicine' }).click();
  await expect(page.getByRole('region', { name: 'Done today' }).getByRole('listitem').filter({ hasText: name })).toBeVisible({ timeout: 30_000 });

  // The medicines section opens from the link.
  await login(page, 'DOCTOR');
  await page.goto(`/clinical/${patient.id}?section=medications`); await settle(page);
  await expect(page.getByRole('heading', { name: 'Medications' }).first()).toBeVisible();
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
  expect(FACILITY).toBeTruthy();
});
