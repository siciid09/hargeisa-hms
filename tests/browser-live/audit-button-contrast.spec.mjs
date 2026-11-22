// Backlog 2026-11-22 item 5: every dark or coloured button/link must have light (white) text.
// Visits every sidebar page as the administrator and fails on any visible button whose background
// is dark but whose text is dark too. Run on demand; prints the offenders.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle } from './roles-lib.mjs';
import { hospitalNavigation } from '../../src/components/shell/navigation-config.ts';

const pages = hospitalNavigation.flatMap((s) => s.items.map((i) => i.href));

async function offenders(page) {
  return page.evaluate(() => {
    // Tailwind v4 reports oklch()/oklab(); a 1px canvas converts any CSS colour to RGBA.
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    const rgb = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
    const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length >= 3 && (c[3] ?? 1) > 0.5) return c; } return [255, 255, 255]; };
    const out = [];
    for (const el of document.querySelectorAll('button, a, [role="button"], [role="tab"], input[type="submit"], label[class*="bg-"]')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || !el.textContent?.trim()) continue;
      const own = rgb(getComputedStyle(el).backgroundColor);
      if (own.length < 3 || (own[3] ?? 1) < 0.5) continue; // only buttons with their own fill
      // Check the colour of every piece of text inside the button, not just the button itself.
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent.trim()) continue;
        const holder = node.parentElement; const hr = holder.getBoundingClientRect(); if (!hr.width) continue;
        const bg = lum(bgOf(holder)); const fg = lum(rgb(getComputedStyle(holder).color));
        const ratio = (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
        if (bg < 0.3 && fg < 0.75 && ratio < 4.5) { out.push(`${el.textContent.trim().slice(0, 40)} [${getComputedStyle(holder).backgroundColor} / ${getComputedStyle(holder).color}] .${String(el.className).slice(0, 120)}`); break; }
      }
    }
    return out;
  });
}

test('dark buttons have white text on every page', async ({ page }) => {
  test.skip(!hasCredentials('ADMIN'), 'admin login not configured');
  test.setTimeout(20 * 60_000);
  await login(page, 'ADMIN');
  // Also some detail pages.
  const admin = await apiAs('ADMIN');
  const patient = (await admin('GET', '/patients?q=TEST-&page=1&limit=1'))?.[0];
  const staff = (await admin('GET', '/staff?q=TEST-&page=1&limit=1'))?.[0];
  const extra = [patient && `/patients/${patient.id}`, staff && `/staff/${staff.id}`].filter(Boolean);
  const found = [];
  for (const href of [...pages, ...extra]) {
    await page.goto(href); await settle(page, 4_000);
    for (const o of await offenders(page)) found.push(`${href}: ${o}`);
  }
  console.log(found.join('\n') || 'no offenders');
  expect(found).toEqual([]);
});
