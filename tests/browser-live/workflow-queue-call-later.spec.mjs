// M5 (owner 2026-11-23): a called patient who isn't there can be put back in line ("Call later");
// the next patient is called first, and the original arrival time (wait time) is kept. TEST- data only.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, testPatientWithVisit } from './roles-lib.mjs';

async function testQueue(admin, name, servicePoint) {
  const found = (await admin('GET', `/queues?q=${encodeURIComponent(name)}&limit=10`)).find((q) => q.name === name);
  if (found) return found.servicePoint === servicePoint && found.active ? found : admin('PATCH', `/queues/${found.id}`, { servicePoint, active: true });
  return admin('POST', '/queues', { facilityId: FACILITY, name, servicePoint });
}

test('call later: back in line after the next patient, arrival time kept', async ({ page }) => {
  test.skip(!['ADMIN', 'RECEPTION'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const admin = await apiAs('ADMIN');
  const reception = await apiAs('RECEPTION');
  const q = await testQueue(admin, 'TEST-Queue CallLater', 'other');
  const before = await admin('GET', `/queues/${q.id}/board`);
  for (const e of before.entries.filter((x) => ['waiting', 'called'].includes(x.status))) await admin('POST', `/queue-entries/${e.id}/actions/no_show`, {});
  for (const e of before.entries.filter((x) => x.status === 'in_service')) await admin('POST', `/queue-entries/${e.id}/actions/complete`, {}).catch(() => {});
  const first = await testPatientWithVisit('TEST-CALLLATER-A');
  const second = await testPatientWithVisit('TEST-CALLLATER-B');
  const a = await reception('POST', `/queues/${q.id}/entries`, { patientId: first.patient.id, priority: 'routine' });
  await reception('POST', `/queues/${q.id}/entries`, { patientId: second.patient.id, priority: 'routine' });

  // Call A from the screen, then "Call later".
  await login(page, 'ADMIN');
  await page.goto(`/queues/work?queue=${q.id}`); await settle(page);
  await admin('POST', `/queue-entries/${a.id}/actions/call`, {});
  await page.reload(); await settle(page);
  const card = page.getByRole('listitem').filter({ hasText: first.name });
  await card.getByRole('button', { name: 'Call later' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'will be called later' })).toBeVisible();

  const after = (await admin('GET', `/queue-entries/${a.id}`).catch(() => null)) ?? (await admin('GET', `/queues/${q.id}/board`)).entries.find((e) => e.id === a.id);
  expect(after.status).toBe('waiting');
  expect(new Date(after.joinedAt ?? after.joined_at).getTime()).toBe(new Date(a.joinedAt ?? a.joined_at).getTime());
  // "Call next" now takes B first, then A.
  const next = await admin('POST', `/queues/${q.id}/actions/call-next`, {});
  expect(next.patientId ?? next.patient_id ?? next.entry?.patientId).toBe(second.patient.id);
  await admin('POST', `/queue-entries/${next.id ?? next.entry?.id}/actions/no_show`, {});
  const then = await admin('POST', `/queues/${q.id}/actions/call-next`, {});
  expect(then.patientId ?? then.patient_id ?? then.entry?.patientId).toBe(first.patient.id);
  await admin('POST', `/queue-entries/${a.id}/actions/no_show`, {});
  // Owner 2026-11-30: this queue is switched on only while the test runs.
  await admin('PATCH', `/queues/${q.id}`, { active: false });
});
