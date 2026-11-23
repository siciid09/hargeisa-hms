// 2026-11-23: surgery, transport and payment numbers open their record (TEST- data only).
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle } from './roles-lib.mjs';

test('surgery and transport records open from a link; a payment number opens its receipt', async ({ page }) => {
  test.skip(!hasCredentials('ADMIN'), 'admin login not configured');
  test.setTimeout(240_000);
  const admin = await apiAs('ADMIN');
  await login(page, 'ADMIN');

  // Surgery: a TEST- request on any view of the board opens, scrolled to and highlighted.
  let surgeryId = null;
  for (const view of ['requests', 'active', 'done', 'cancelled']) {
    const board = await admin('GET', `/surgery/board?view=${view}`);
    const r = board.requests.find((x) => String(x.patientName ?? '').startsWith('TEST-')) ?? board.sessions.find((x) => String(x.patientName ?? '').startsWith('TEST-'));
    if (r) { surgeryId = r.id; break; }
  }
  if (surgeryId) {
    await page.goto(`/surgery?open=${surgeryId}`); await settle(page, 10_000);
    const card = page.locator(`[data-record-id="${surgeryId}"], [data-request-id="${surgeryId}"]`).first();
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card).toHaveClass(/ring-4/);
  }

  // Transport: a TEST- request opens on its tab, highlighted.
  const requests = await admin('GET', '/ambulance-requests?limit=50').catch(() => null);
  const transport = (requests?.items ?? requests ?? []).find((r) => /TEST-/.test(`${r.patientName ?? ''} ${r.callerName ?? ''} ${r.reason ?? ''}`));
  if (transport) {
    await page.goto(`/transport?open=${transport.id}`); await settle(page, 10_000);
    const card = page.locator(`[data-record-id="${transport.id}"], [data-request-id="${transport.id}"]`).first();
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card).toHaveClass(/ring-4/);
  }

  // Payment: the payment number in Billing > Payments opens the receipt.
  await page.goto('/payments'); await settle(page, 10_000);
  const link = page.getByRole('link', { name: /^(PAY|RCT|RCP)-/ }).first();
  await expect(link).toBeVisible({ timeout: 30_000 });
  const href = await link.getAttribute('href');
  expect(href).toMatch(/^\/billing\/receipts\//);
  await link.click(); await settle(page, 10_000);
  await expect(page).toHaveURL(/\/billing\/receipts\//);
  await expect(page.getByRole('article', { name: 'Receipt' })).toContainText('Payment receipt');
  expect(surgeryId, 'a TEST- surgery record exists').toBeTruthy();
});
