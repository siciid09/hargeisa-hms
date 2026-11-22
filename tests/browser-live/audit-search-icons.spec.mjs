// Backlog 2026-11-22 item 6: every search box shows a search icon. Visits every sidebar page as the
// administrator and fails on a visible search box with neither a background icon nor an icon
// drawn inside its box.
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle } from './roles-lib.mjs';
import { hospitalNavigation } from '../../src/components/shell/navigation-config.ts';

const pages = hospitalNavigation.flatMap((s) => s.items.map((i) => i.href));

test('every search box has a search icon', async ({ page }) => {
  test.skip(!hasCredentials('ADMIN'), 'admin login not configured');
  test.setTimeout(20 * 60_000);
  await login(page, 'ADMIN');
  const found = [];
  for (const href of pages) {
    await page.goto(href); await settle(page, 4_000);
    const missing = await page.evaluate(() => {
      const isSearch = (el) => el.type === 'search' || el.getAttribute('role') === 'searchbox'
        || /search|MRN|medical record|phone digits/i.test(`${el.placeholder ?? ''} ${el.getAttribute('aria-label') ?? ''}`);
      const out = [];
      for (const el of document.querySelectorAll('main input')) {
        if (['checkbox', 'radio', 'date', 'hidden'].includes(el.type) || !isSearch(el)) continue;
        const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
        if (getComputedStyle(el).backgroundImage !== 'none') continue;
        const icon = [...document.querySelectorAll('main svg')].some((svg) => { const s = svg.getBoundingClientRect(); const cx = s.left + s.width / 2, cy = s.top + s.height / 2; return s.width > 0 && cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom; });
        // Or the wrapper draws the box with the icon beside the input (e.g. <label class="staff-search">).
        const box = el.parentElement; const br = box?.getBoundingClientRect();
        const sibling = box && br.height <= r.height * 1.8 && [...box.querySelectorAll('svg')].some((svg) => svg.getBoundingClientRect().width > 0);
        if (!icon && !sibling) out.push(el.placeholder || el.getAttribute('aria-label') || el.name);
      }
      return out;
    });
    for (const m of missing) found.push(`${href}: ${m}`);
  }
  console.log(found.join('\n') || 'all search boxes have an icon');
  expect(found).toEqual([]);
});
