// Backlog 2026-11-23 item 3: open every sidebar page and fail if
//   (a) any API call answers 5xx, or
//   (b) any text on the coloured header band (.ds-band) has low contrast (WCAG AA: 4.5, large text 3).
// Run after each module:  npm run audit:pages  (all pages), or limit it: HMS_AUDIT_PAGES=/billing,/payments npx playwright test -c playwright.roles.config.mjs tests/browser-live/audit-page-health.spec.mjs --workers=1
import { test, expect } from '@playwright/test';
import { hasCredentials, login, settle } from './roles-lib.mjs';
import { hospitalNavigation } from '../../src/components/shell/navigation-config.ts';

const only = (process.env.HMS_AUDIT_PAGES ?? '').split(',').filter(Boolean);
const pages = [...new Set(hospitalNavigation.flatMap((s) => s.items.map((i) => i.href)))]
  .filter((h) => !only.length || only.some((o) => h === o || h.startsWith(o)));

/** Every visible text on the band whose contrast with what is behind it is too low. */
export async function bandContrastProblems(page) {
  return page.evaluate(() => {
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    const rgba = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
    const over = (top, under) => { const a = top[3]; return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1); };
    const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    // Background behind an element: layer every (semi-)transparent fill down to the first opaque one.
    const bgOf = (el) => { const layers = []; for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0) layers.push(c); if (c[3] >= 0.99) break; }
      let out = [255, 255, 255, 1]; for (const l of layers.reverse()) out = over(l, out); return out; };
    const out = [];
    for (const band of document.querySelectorAll('.ds-band')) {
      const walker = document.createTreeWalker(band, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent.trim(); if (!text) continue;
        const el = node.parentElement; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
        if (r.width <= 2 || r.height <= 2 || cs.visibility === 'hidden' || Number(cs.opacity) === 0 || el.closest('option, [aria-hidden="true"], .sr-only')) continue;
        let opacity = 1; for (let e = el; e && e !== band.parentElement; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
        if (el.closest(':disabled')) continue; // disabled controls are exempt (WCAG 1.4.3)
        const bg = bgOf(el); const fg = over([...rgba(cs.color).slice(0, 3), rgba(cs.color)[3] * opacity], bg);
        const [L1, L2] = [lum(bg), lum(fg)]; const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
        const size = parseFloat(cs.fontSize); const large = size >= 24 || (size >= 18.6 && Number(cs.fontWeight) >= 700);
        if (ratio < (large ? 3 : 4.5)) out.push(`"${text.slice(0, 50)}" ${ratio.toFixed(2)}:1 (${cs.color} on rgb(${bg.slice(0, 3).map(Math.round).join(',')}))`);
      }
    }
    return out;
  });
}

test.describe.configure({ mode: 'default' });
let page;
test.beforeAll(async ({ browser }) => {
  test.skip(!hasCredentials('ADMIN'), 'admin login not configured');
  page = await browser.newPage();
  await login(page, 'ADMIN');
});
test.afterAll(async () => { await page?.close(); });

for (const href of pages) {
  test(`page health ${href}`, async () => {
    test.setTimeout(90_000);
    const failures = [];
    const onResponse = async (r) => {
      if (!r.url().includes('/api/') || r.status() < 500) return;
      let body = ''; try { body = (await r.text()).slice(0, 200); } catch { /* gone */ }
      failures.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname} ${body}`);
    };
    page.on('response', onResponse);
    try {
      await page.goto(href); await settle(page, 8_000);
      await page.waitForTimeout(500);
    } finally { page.off('response', onResponse); }
    const contrast = await bandContrastProblems(page);
    expect.soft(failures, `API 5xx on ${href}`).toEqual([]);
    expect.soft(contrast, `low-contrast band text on ${href}`).toEqual([]);
  });
}
