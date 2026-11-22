// Backlog 2026-11-22 item 10: no button or link may be hidden or cut off by its container.
// Visits every sidebar page (and a patient and staff page) at desktop and laptop widths and fails on
// a visible button whose box sticks out of an overflow-hidden/auto ancestor, or whose own text is
// cut (scrollWidth > clientWidth). A button that only appears after scrolling a table sideways
// counts as hidden too; deliberate "…" truncation of long names is allowed.
import { test, expect } from '@playwright/test';
import { apiAs, hasCredentials, login, settle } from './roles-lib.mjs';
import { hospitalNavigation } from '../../src/components/shell/navigation-config.ts';

// HMS_AUDIT_PAGES=/inventory,/staff limits the run to those pages (quick recheck).
const only = (process.env.HMS_AUDIT_PAGES ?? '').split(',').filter(Boolean);
const pages = hospitalNavigation.flatMap((s) => s.items.map((i) => i.href)).filter((href) => !only.length || only.includes(href));

async function clipped(page) {
  return page.evaluate(() => {
    const out = [];
    const clips = (style) => /(hidden|clip)/.test(style.overflowX) || /(hidden|clip)/.test(style.overflowY);
    for (const el of document.querySelectorAll('main button, main a[href], main [role="button"]')) {
      const r = el.getBoundingClientRect();
      const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ');
      if (!r.width || !r.height || !text || getComputedStyle(el).visibility === 'hidden') continue;
      if (el.closest('[aria-hidden="true"], .sr-only, [role="tablist"]')) continue;
      // Its own text is cut (allowed when the text is truncated on purpose with an ellipsis and a title).
      const s = getComputedStyle(el);
      if (el.scrollWidth > el.clientWidth + 2 && s.textOverflow !== 'ellipsis' && !el.title && s.overflowX !== 'visible') { out.push(`text cut: ${text.slice(0, 40)}`); continue; }
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const st = getComputedStyle(a);
        if (st.textOverflow === 'ellipsis') break; // deliberate "…" truncation of a long name
        const scrollX = /(auto|scroll)/.test(st.overflowX); const scrollY = /(auto|scroll)/.test(st.overflowY);
        if (!clips(st) && !scrollX && !scrollY) continue;
        const ar = a.getBoundingClientRect();
        const cutX = r.left < ar.left - 1 || r.right > ar.right + 1;
        const cutY = r.top < ar.top - 1 || r.bottom > ar.bottom + 1;
        const name = `.${String(a.className).split(' ').slice(0, 3).join('.')}`;
        // A button that only shows after scrolling a table sideways is hidden too (the actions column).
        if (cutX && scrollX && a.scrollLeft === 0) { out.push(`hidden until scrolled in ${name}: ${text.slice(0, 40)}`); break; }
        if ((cutX && !scrollX) || (cutY && !scrollY)) { out.push(`cut by ${name}: ${text.slice(0, 40)}`); break; }
        if (cutX || cutY) break; // reachable by scrolling vertically
      }
    }
    return [...new Set(out)];
  });
}

for (const width of [1366, 1280, 1024]) {
  test(`no clipped buttons at ${width}px`, async ({ page }) => {
    test.skip(!hasCredentials('ADMIN'), 'admin login not configured');
    test.setTimeout(25 * 60_000);
    await page.setViewportSize({ width, height: 800 });
    await login(page, 'ADMIN');
    const admin = await apiAs('ADMIN');
    const patient = (await admin('GET', '/patients?q=TEST-&page=1&limit=1'))?.[0];
    const staff = (await admin('GET', '/staff?q=TEST-&page=1&limit=1'))?.[0];
    const extra = [patient && `/patients/${patient.id}`, patient && `/clinical/${patient.id}`, staff && `/staff/${staff.id}`].filter(Boolean);
    const found = [];
    for (const href of [...pages, ...extra]) {
      // One retry: Windows sometimes reports ERR_NETWORK_IO_SUSPENDED mid-run.
      await page.goto(href).catch(() => page.goto(href)); await settle(page, 4_000);
      for (const c of await clipped(page)) found.push(`${href}: ${c}`);
    }
    console.log(found.join('\n') || 'nothing clipped');
    expect(found).toEqual([]);
  });
}
