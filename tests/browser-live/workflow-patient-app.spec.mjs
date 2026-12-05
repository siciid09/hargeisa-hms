// Patient app Steps 1 and 2 (owner decisions 2026-12-05). TEST- data only; the TEST patient app login is
// linked to a new TEST- patient with a reception code and unlinked at the end.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, tag, watch } from './roles-lib.mjs';

const refused = (call) => call.then(() => 'allowed', (e) => e.message);

test('reception code links the app; the patient sees only their record, asks for a time, reception accepts, the patient cancels', async ({ page }) => {
  test.skip(!['RECEPTION', 'PATIENTAPP'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(360_000);
  const reception = await apiAs('RECEPTION');
  const app = await apiAs('PATIENTAPP');
  // A run that stopped half way may have left the login linked: unlink it first.
  const before = await app('GET', '/patients/me/health').catch(() => null);
  if (before?.patientId) await reception('POST', `/patients/${before.patientId}/app-link/unlink`, { reason: 'TEST- clean start' });

  const name = `TEST-APP${tag()}`;
  const patient = await reception('POST', '/patients', { first_name: name, last_name: 'Patient', sex_at_birth: 'female', date_of_birth: '1990-04-04' });
  expect(await refused(app('GET', '/patients/me/appointments'))).toMatch(/404 .*not linked/);

  // Reception: ID check, then the code (shown once).
  const problems = watch(page);
  await login(page, 'RECEPTION');
  await page.goto(`/patients/${patient.id}`); await settle(page);
  const card = page.getByRole('region', { name: 'Patient app' });
  await expect(card).toContainText('Not linked', { timeout: 30_000 });
  await card.getByRole('button', { name: 'Give app code' }).click();
  await expect(card.getByRole('alert')).toContainText('Check the patient’s ID card first');
  await card.getByLabel("I checked the patient's ID card").check();
  await card.getByRole('button', { name: 'Give app code' }).click();
  const shown = card.getByRole('status');
  await expect(shown).toContainText('It works once', { timeout: 30_000 });
  const code = (await shown.locator('p.font-mono').textContent()).trim();
  expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  // Patient: a wrong code, then the right one (typed loosely).
  expect(await refused(app('POST', '/patients/me/link', { code: 'ZZZZ-ZZZZ' }))).toMatch(/not right, or it was already used/);
  await app('POST', '/patients/me/link', { code: code.toLowerCase().replace('-', ' ') });
  expect(await refused(app('POST', '/patients/me/link', { code }))).toMatch(/already linked/);
  const health = await app('GET', '/patients/me/health');
  expect(health.patientId).toBe(patient.id);
  expect(health.clinicalNotes).toEqual([]);
  expect(Object.keys(health.patient)).not.toContain('metadata');

  await page.reload(); await settle(page);
  await expect(card).toContainText('Linked to test-patientapp', { timeout: 30_000 });

  // Appointments: ask for a free time; reception accepts it.
  const clinics = await app('GET', '/patients/me/booking-options');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Mogadishu' }).format(new Date());
  let slots = [], clinic = null;
  for (const c of clinics.filter((x) => /TEST|DEMO/i.test(`${x.name} ${x.facility}`))) {
    const free = await app('GET', `/patients/me/free-slots?departmentId=${c.id}&from=${today}&days=14`);
    slots = free.days.flatMap((d) => d.slots);
    if (slots.length > 1) { clinic = c; break; }
  }
  test.skip(!clinic, 'no TEST clinic with free times');
  expect(slots.every((s) => new Date(s.start) - Date.now() >= 2 * 3600_000)).toBe(true);
  const asked = await app('POST', '/patients/me/appointment-requests', { departmentId: clinic.id, providerStaffId: slots[0].providerStaffId, start: slots[0].start, reason: 'TEST- check-up' });
  expect(asked.status).toBe('requested');
  expect(await refused(app('POST', '/patients/me/appointment-requests', { departmentId: clinic.id, providerStaffId: slots[0].providerStaffId, start: slots[0].start }))).toMatch(/no longer free/);
  const second = await app('POST', '/patients/me/appointment-requests', { departmentId: clinic.id, providerStaffId: slots[1].providerStaffId, start: slots[1].start });

  await page.goto(`/appointments?open=${asked.id}`); await settle(page);
  const accept = page.getByRole('button', { name: 'Accept request' });
  await accept.click({ timeout: 30_000 }); // the request waits for reception on the appointment screen
  await expect.poll(async () => (await app('GET', '/patients/me/appointments')).find((a) => a.id === asked.id)?.status, { timeout: 30_000 }).toBe('booked');

  // The patient cancels the second one; never another patient's appointment.
  expect((await app('POST', `/patients/me/appointments/${second.id}/cancel`, { reason: 'TEST- not needed' })).status).toBe('cancelled');
  const others = await reception('GET', '/appointments?page=1&limit=5');
  const other = (others.items ?? others).find((a) => a.patientId !== patient.id);
  if (other) expect(await refused(app('POST', `/patients/me/appointments/${other.id}/cancel`, {}))).toMatch(/404 Appointment not found/);
  expect(Array.isArray(await app('GET', '/patients/me/receipts'))).toBe(true);

  // Clean up: reception cancels the booked time and unlinks the login.
  await reception('PATCH', `/appointments/${asked.id}`, { status: 'cancelled', cancellationReason: 'TEST- finished', changeReason: 'TEST- finished' }).catch(() => undefined);
  await page.goto(`/patients/${patient.id}`); await settle(page);
  await card.getByRole('button', { name: 'Unlink the app login' }).click({ timeout: 30_000 });
  await card.getByLabel('Why is the login unlinked?').fill('TEST- test finished');
  await card.getByRole('button', { name: 'Unlink', exact: true }).click();
  await expect(card).toContainText('Not linked', { timeout: 30_000 });
  expect(await refused(app('GET', '/patients/me/health'))).toMatch(/404/);
  expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
});
