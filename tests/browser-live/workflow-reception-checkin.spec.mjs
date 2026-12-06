// Hand test 2026-11-30: RECEPTION, My Queue, TEST-OPD Clinic, Check in patient, "Next available
// doctor", gave "The patient could not be checked in." (the dev server had lost the route: 404 page).
// This is that exact case through the screen, plus what the screen says when it goes wrong. TEST- only.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, tag, watch } from './roles-lib.mjs';

test('reception checks a patient in for the next available doctor; failures say why', async ({ page }) => {
  test.skip(!['RECEPTION', 'ADMIN'].every(hasCredentials), 'TEST- logins not configured');
  test.setTimeout(240_000);
  const reception = await apiAs('RECEPTION');
  const admin = await apiAs('ADMIN');
  const name = `TEST-Amina${tag()}`;
  await reception('POST', '/patients', { first_name: name, middle_name: 'Ali', last_name: 'Hassan', sex_at_birth: 'female', date_of_birth: '1996-01-01', date_of_birth_estimated: true });
  const problems = watch(page);
  await login(page, 'RECEPTION');
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'My Queue', exact: true }).click(); await settle(page);
  const queue = page.getByRole('combobox', { name: 'Queue', exact: true });
  await expect(queue.locator('option', { hasText: 'TEST-OPD Clinic' })).toHaveCount(1, { timeout: 30_000 });
  await queue.selectOption({ label: (await queue.locator('option', { hasText: 'TEST-OPD Clinic' }).innerText()).trim() });
  const queueId = await queue.inputValue();
  await expect(page.getByRole('heading', { name: 'My Queue: TEST-OPD Clinic' })).toBeVisible();

  const form = page.getByRole('form', { name: 'Check in patient' });
  const open = async () => {
    await page.getByRole('button', { name: 'Check in patient' }).click();
    await form.getByLabel('Patient').fill(name);
    await form.getByRole('button', { name: new RegExp(name) }).click();
    await expect(form.getByRole('combobox', { name: 'Doctor' })).toHaveValue(''); // Next available doctor
  };
  const give = form.getByRole('button', { name: 'Check in and give ticket' });
  const join = `**/api/v1/queues/${queueId}/actions/join`;
  await open();

  // 1. The bug: the server answers with a web page. The screen says what is wrong and keeps the form.
  await page.route(join, (route) => route.fulfill({ status: 404, contentType: 'text/html', body: '<!DOCTYPE html><html></html>' }));
  await give.click();
  await expect(form).toContainText('The patient could not be checked in. The server does not know this action. It may be out of date: ask IT to restart it, then try again.');
  await page.unroute(join);
  // 2. No connection.
  await page.route(join, (route) => route.abort('connectionfailed'));
  await give.click();
  await expect(form).toContainText('No answer from the server. Check the internet connection');
  await page.unroute(join);

  // 3. The real thing: the ticket is given and the patient is waiting.
  const answer = page.waitForResponse((r) => r.url().endsWith(`/queues/${queueId}/actions/join`));
  await give.click();
  expect((await answer).status()).toBe(201);
  await expect(page.getByRole('status').filter({ hasText: new RegExp(`${name}.*checked in — ticket [A-Z]-\\d{3}`) })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('region', { name: 'Waiting' }).getByText(new RegExp(name))).toBeVisible();

  // 4. A second time: the server's own reason is shown.
  await open();
  await give.click();
  await expect(form).toContainText(/This patient is already in the queue \(ticket [A-Z]-\d{3}\)\./);
  expect(problems).toEqual([]);

  // Leave the TEST- queue as it was (records are kept).
  const board = await admin('GET', `/queues/${queueId}/board`);
  const entry = board.entries.find((e) => e.status === 'waiting' && (e.patientName ?? '').includes(name));
  expect(entry, 'the new entry is on the board').toBeTruthy();
  await admin('POST', `/queue-entries/${entry.id}/actions/no_show`, {});
});

test('the running server knows every queue action route', async ({ request }) => {
  const id = '00000000-0000-4000-8000-000000000000';
  for (const path of [`/api/v1/queues/${id}/actions/join`, `/api/v1/queues/${id}/actions/call-next`, `/api/v1/queue-entries/${id}/actions/complete`]) {
    expect((await request.fetch(path, { method: 'OPTIONS' })).status(), path).not.toBe(404);
  }
});
