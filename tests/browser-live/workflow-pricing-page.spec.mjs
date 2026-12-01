// Hand test 2026-11-30, notes 35 and 36: Billing → Pricing as BILLING. Nothing is cut off at common
// screen sizes, the price list keeps its header in view, and dates come from a calendar.
// Read-only: the save is answered by the test itself, so no price is created or ended.
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle, watch } from './roles-lib.mjs';

test('pricing page fits the screen and uses date pickers', async ({ page }) => {
  test.skip(!hasCredentials('BILLING'), 'TEST- login not configured');
  test.setTimeout(180_000);
  const problems = watch(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await login(page, 'BILLING');
  await page.goto('/billing'); await settle(page);
  await page.getByRole('button', { name: 'Pricing', exact: true }).or(page.getByRole('tab', { name: 'Pricing', exact: true })).first().click();
  const form = page.getByRole('region', { name: 'Set a price' });
  await expect(form).toBeVisible({ timeout: 30_000 });
  await settle(page);

  for (const [width, height] of [[1280, 720], [1366, 768], [1536, 864], [1920, 1080], [390, 844]]) {
    await page.setViewportSize({ width, height });
    const cutOff = () => form.evaluate((section) => {
      const edge = section.getBoundingClientRect().right;
      return [...section.querySelectorAll('input:not([type="hidden"]), select, button, p')].filter((e) => e.getBoundingClientRect().right > edge).map((e) => e.id || e.textContent);
    });
    // Polled: right after the screen size changes the page is still laying itself out.
    await expect.poll(cutOff, { message: `cut off at ${width}px` }).toEqual([]);
    const squashed = await page.locator('[data-price-list] tbody button').evaluateAll((all) => all.filter((b) => { const r = document.createRange(); r.selectNodeContents(b); return r.getClientRects().length > 1; }).length);
    expect(squashed, `End price on two lines at ${width}px`).toBe(0);
  }
  await page.setViewportSize({ width: 1366, height: 768 });

  // The header stays visible while the list scrolls.
  const list = page.getByRole('region', { name: 'Price list' });
  await list.scrollIntoViewIfNeeded();
  await list.evaluate((e) => { e.scrollTop = 400; });
  const gap = await list.evaluate((e) => e.querySelector('th').getBoundingClientRect().top - e.getBoundingClientRect().top);
  expect(Math.abs(gap)).toBeLessThan(3);

  // Effective from is today; clicking a date box opens the calendar and a click picks the day.
  const today = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Mogadishu', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
  const from = form.getByRole('textbox', { name: 'Effective from', exact: true });
  await expect(from).toHaveValue(today);
  const to = form.getByRole('textbox', { name: 'Effective to (optional)' });
  await to.click();
  const calendar = page.getByRole('dialog', { name: 'Choose a date' });
  await expect(calendar).toBeVisible();
  await calendar.getByRole('button', { name: 'Next month' }).click();
  await calendar.getByRole('button', { name: /^15\// }).click();
  await expect(to).toHaveValue(/^15\/\d\d\/\d{4}$/);

  // The server's reason shows in the form; what is sent is a real date.
  let sent;
  await page.route('**/api/v1/billing/pricing', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    sent = route.request().postDataJSON();
    return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'This service already has a price for these dates.' } }) });
  });
  await form.getByLabel('Service', { exact: true }).selectOption({ index: 1 });
  await form.getByLabel('Price', { exact: true }).fill('5.00');
  await form.getByRole('button', { name: 'Save price' }).click();
  await expect(form.getByRole('alert')).toHaveText('This service already has a price for these dates.');
  expect(sent.effectiveFrom).toBe(today.split('/').reverse().join('-'));
  expect(sent.effectiveTo).toMatch(/^\d{4}-\d\d-15$/);

  // Ending a price: a popup with a calendar, not a typed date.
  await page.locator('[data-price-list] tbody button').first().click();
  const dialog = page.getByRole('dialog', { name: 'End price', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Last day of this price' }).click();
  await expect(page.getByRole('dialog', { name: 'Choose a date' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(problems).toEqual([]);
});
