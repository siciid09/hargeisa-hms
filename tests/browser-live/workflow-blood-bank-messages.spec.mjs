// Backlog 2026-11-21 item 9: blood bank in plain words. The policy banner explains who approves
// the rules and where; an approved TEST-facility rule counts; a TEST- donor gives SMS consent and
// receives an "O− needed" appeal in the outbox (nothing is sent), which is then cancelled.
import { test, expect } from '@playwright/test';
import { FACILITY, apiAs, hasCredentials, login, settle, tag, visibleErrors, watch } from './roles-lib.mjs';

test('plain-language policy status, policy approval, donor consent, appeal outbox', async ({ page }, testInfo) => {
  test.skip(!hasCredentials('ADMIN'), 'admin smoke login not configured');
  const admin = await apiAs('ADMIN');
  const t = tag();
  const wf = (path) => `/blood-workflow/${path}?facilityId=${FACILITY}`;
  const donor = await admin('POST', wf('donors'), { donorNumber: `TEST-D-${t}`, fullName: `TEST-Donor ${t}`, sexAtBirth: 'female', dateOfBirth: '1992-05-10', phone: '+252 63 400 2222', donorType: 'voluntary' });
  await admin('POST', wf(`donors/${donor.id}/eligibility`), { eligibilityStatus: 'eligible', reason: 'TEST- walkthrough', expectedVersion: 1 });
  await admin('POST', wf('grouping-results'), { donorId: donor.id, sourceReference: `TEST-${t}`, aboGroup: 'O', rhD: false, verificationState: 'verified' });

  const problems = watch(page);
  await login(page, 'ADMIN');
  await page.goto('/blood-bank'); await settle(page);
  // Pick the TEST facility.
  const facility = page.locator('select').filter({ has: page.locator(`option[value="${FACILITY}"]`) }).first();
  await facility.selectOption(FACILITY); await settle(page);
  await expect(page.getByRole('note')).toContainText('Blood bank rules are not approved yet');
  await expect(page.getByRole('note')).toContainText('laboratory head');
  await expect(page.getByText('RESEARCH_BASELINE_PENDING_LOCAL_CLINICAL_VALIDATION')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Stock by blood group' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('blood-dashboard.png'), fullPage: true });

  // Configure and approve the expiry rule in the TEST facility.
  await page.getByRole('button', { name: /Review and approve rules/ }).click();
  const existing = (await admin('GET', wf('policies'))).find((p) => p.policyKey === 'expiry');
  if (!existing) await admin('POST', wf('policies'), { policyKey: 'expiry', configuration: { warningWindowHours: 72 } });
  else if (existing.validationStatus === 'LOCALLY_APPROVED') await admin('POST', wf('policies'), { policyKey: 'expiry', configuration: { warningWindowHours: 72 }, expectedVersion: existing.version });
  await page.getByRole('button', { name: 'Refresh' }).click(); await settle(page);
  // The rules in plain words (FIX-LIST 3, 7 Dec 2026): Approve needs a reason.
  await page.getByRole('navigation', { name: 'Blood Bank sections' }).getByRole('button', { name: 'Records', exact: true }).click();
  await page.getByRole('button', { name: 'Facility policy', exact: true }).click(); await settle(page);
  const expiry = page.getByRole('region', { name: 'Expiry warning' });
  await expect(expiry).toContainText('Waiting for approval');
  await expiry.getByRole('button', { name: 'Approve' }).click();
  await expiry.getByLabel('Reason (kept with the approval)').fill('TEST- rules for hand test');
  await expiry.getByRole('button', { name: 'Approve rule' }).click();
  await expect(expiry).toContainText('Approved', { timeout: 30_000 });

  // Donor gives SMS consent.
  await page.getByRole('navigation', { name: 'Blood Bank sections' }).getByRole('button', { name: 'Donors', exact: true }).click(); await settle(page);
  // The donor number is automatic now (note 67): find the row by name.
  const donorRow = page.getByRole('row').filter({ hasText: `TEST-Donor ${t}` });
  await donorRow.getByRole('button', { name: /^Actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Record SMS consent' }).click();
  await expect(donorRow).toContainText('SMS: yes');
  await donorRow.getByRole('button', { name: /^Actions for/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Withdraw SMS consent' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Appeal for O− goes to the outbox; cancel it.
  await page.getByRole('navigation', { name: 'Blood Bank sections' }).getByRole('button', { name: 'Donor messages' }).click(); await settle(page);
  await expect(page.getByText('No SMS service is connected yet.')).toBeVisible();
  const appeal = page.getByRole('form', { name: 'Blood type appeal' });
  await appeal.getByRole('button', { name: 'Count recipients' }).click();
  await expect(appeal.getByRole('status')).toContainText(/[1-9]\d* donor\(s\) would receive this/);
  await appeal.getByRole('button', { name: 'Add to outbox' }).click();
  const outbox = page.getByRole('region', { name: 'Donor message outbox' });
  const item = outbox.locator('li').filter({ hasText: `TEST-Donor ${t}` });
  await expect(item).toContainText('queued');
  await expect(item).toContainText('blood type O−');
  await page.screenshot({ path: testInfo.outputPath('donor-messages.png'), fullPage: true });
  await item.getByRole('button', { name: 'Cancel' }).click();
  await outbox.getByRole('button', { name: /^Cancelled/ }).click(); // the outbox shows waiting messages first (note 95)
  await expect(item).toContainText('cancelled');

  expect(await visibleErrors(page)).toEqual([]);
  expect(problems).toEqual([]);
});

// TEST- appeals must never wait in the outbox for a future SMS provider: cancel them.
test.afterAll(async () => {
  if (!hasCredentials('ADMIN')) return;
  const admin = await apiAs('ADMIN');
  const { messages } = await admin('GET', '/blood-donor-messages?status=queued');
  for (const message of messages.filter((m) => String(m.donorName).startsWith('TEST-'))) await admin('POST', `/blood-donor-messages/${message.id}/cancel`, {});
});
