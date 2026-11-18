// Incident two-person sign-off through the UI: the nurse reports, the department head
// investigates and signs off, the quality officer signs off and closes. TEST- data only.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle, visibleErrors, watch } from './roles-lib.mjs';

test('incident: report (nurse) -> findings + department sign-off (head) -> quality sign-off + close (quality)', async ({ browser }) => {
  test.skip(!['NURSE', 'DEPTHEAD', 'QUALITY'].every(hasCredentials), 'TEST- logins not configured');
  const session = async (role) => { const context = await browser.newContext(); const page = await context.newPage(); const problems = watch(page); await login(page, role); return { page, problems, context }; };

  // 1. Nurse reports.
  const nurse = await session('NURSE');
  await nurse.page.goto('/incidents'); await settle(nurse.page);
  await nurse.page.getByRole('button', { name: 'Report an incident' }).click();
  await expect(nurse.page.getByRole('button', { name: 'Submit report' })).toBeEnabled();
  await nurse.page.getByLabel('Type').selectOption('fall');
  await nurse.page.getByLabel('Severity').selectOption('minor');
  await nurse.page.getByLabel('What happened?').fill(`TEST- browser walkthrough: patient slipped in corridor ${Date.now()}`);
  await nurse.page.getByLabel('Immediate action taken (optional)').fill('TEST- checked by nurse, no injury');
  await nurse.page.getByRole('button', { name: 'Submit report' }).click();
  const notice = nurse.page.getByRole('status').filter({ hasText: /INC-/ });
  await expect(notice).toBeVisible();
  const number = (await notice.innerText()).match(/INC-[\w-]+/)[0];
  await expect(nurse.page.getByText(number).first()).toBeVisible();
  expect(await nurse.page.getByRole('button', { name: 'Take on investigation' }).count()).toBe(0);

  // 2. Department head investigates and signs off.
  const head = await session('DEPTHEAD');
  await head.page.goto('/incidents'); await settle(head.page);
  await head.page.getByText(number).first().click();
  const headDetail = head.page.getByRole('complementary', { name: 'Incident details' });
  await headDetail.getByRole('button', { name: 'Take on investigation' }).click();
  await expect(head.page.getByRole('status').filter({ hasText: number })).toBeVisible();
  await headDetail.getByRole('button', { name: 'Record findings' }).click();
  await headDetail.getByLabel('Investigation summary').fill('TEST- wet floor after cleaning');
  await headDetail.getByLabel('Corrective action').fill('TEST- warning signs placed during cleaning');
  await headDetail.getByRole('button', { name: /Confirm: record findings/i }).click();
  await expect(headDetail.getByRole('button', { name: 'Department head sign-off' })).toBeVisible();
  expect(await headDetail.getByRole('button', { name: 'Quality officer sign-off' }).count()).toBe(0);
  await headDetail.getByRole('button', { name: 'Department head sign-off' }).click();
  await headDetail.getByRole('button', { name: /Confirm: department head sign-off/i }).click();
  await expect(head.page.getByRole('status').filter({ hasText: /department head sign-off recorded/i })).toBeVisible();

  // 3. Quality officer signs off and closes.
  const quality = await session('QUALITY');
  await quality.page.goto('/incidents'); await settle(quality.page);
  await quality.page.getByText(number).first().click();
  const qDetail = quality.page.getByRole('complementary', { name: 'Incident details' });
  await qDetail.getByRole('button', { name: 'Quality officer sign-off' }).click();
  await qDetail.getByRole('button', { name: /Confirm: quality officer sign-off/i }).click();
  await expect(quality.page.getByRole('status').filter({ hasText: /quality officer sign-off recorded/i })).toBeVisible();
  await qDetail.getByRole('button', { name: 'Close' }).click();
  await expect(quality.page.getByRole('status').filter({ hasText: /close recorded/i })).toBeVisible();
  const apiQuality = await apiAs('QUALITY');
  const all = await apiQuality('GET', '/incidents?limit=100');
  expect((Array.isArray(all) ? all : all.items ?? []).find((i) => i.incidentNumber === number)?.status).toBe('closed');

  for (const s of [nurse, head, quality]) {
    expect(s.problems, s.problems.join('\n')).toEqual([]);
    expect(await visibleErrors(s.page)).toEqual([]);
    await s.context.close();
  }
});
