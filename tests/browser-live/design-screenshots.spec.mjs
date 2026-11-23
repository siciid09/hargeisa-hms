// Backlog 2026-11-22c item 4a: screenshots of the design system pages for the owner's review.
// HMS_SHOT_DIR=<folder> npx playwright test -c playwright.roles.config.mjs tests/browser-live/design-screenshots.spec.mjs
// HMS_SHOT_PAGES=/design-preview,/patients limits the pages.
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle, visibleErrors } from './roles-lib.mjs';

const PAGES = [['design-preview', '/design-preview', 'ADMIN'], ['patients', '/patients', 'RECEPTION'], ['my-schedule', '/my-schedule', 'DOCTOR'], ['expenses', '/expenses', 'ADMIN']];
const only = (process.env.HMS_SHOT_PAGES ?? '').split(',').filter(Boolean);

// Step 4b: any other page passed in HMS_SHOT_PAGES is opened as ADMIN (sees every module).
for (const h of only) if (!PAGES.some(([, p]) => p === h)) PAGES.push([h.replace(/^\//, '').replaceAll('/', '-').replaceAll('?', '-').replaceAll('=', '-'), h, 'ADMIN']);
for (const [name, href, role] of PAGES.filter(([, h]) => !only.length || only.includes(h))) {
  for (const [label, width] of [['desktop', 1366], ['phone', 390]]) {
    test(`${name} at ${label}`, async ({ page }) => {
      test.skip(!hasCredentials(role) || !process.env.HMS_SHOT_DIR, 'needs TEST- login and HMS_SHOT_DIR');
      await login(page, role);
      // Desktop: a tall normal window (full-page capture squashes the fixed sidebar).
      await page.setViewportSize({ width, height: label === 'phone' ? 844 : 1500 });
      await page.goto(href); await settle(page, 6_000);
      await expect(page.locator('main.ds:not([aria-busy="true"])')).toBeVisible({ timeout: 30_000 });
      await page.screenshot({ path: `${process.env.HMS_SHOT_DIR}/${name}-${label}.png`, fullPage: label === 'phone' });
      // Fix 4: nothing wider than the screen.
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      expect(await visibleErrors(page)).toEqual([]);
    });
  }
}
