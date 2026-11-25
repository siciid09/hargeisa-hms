// Backlog 2026-11-23 item 3: open every sidebar page and fail if
//   (a) any API call answers 5xx, or
//   (b) any text on the coloured header band (.ds-band) or in a section tab row (also with the pointer on the
//       selected tab) has low contrast (WCAG AA: 4.5, large text 3).
// Run after each module:  npm run audit:pages  (all pages), or limit it: HMS_AUDIT_PAGES=/billing,/payments npx playwright test -c playwright.roles.config.mjs tests/browser-live/audit-page-health.spec.mjs --workers=1
import { test, expect } from '@playwright/test';
import { contrastProblems, hasCredentials, login, settle } from './roles-lib.mjs';
import { hospitalNavigation } from '../../src/components/shell/navigation-config.ts';

const only = (process.env.HMS_AUDIT_PAGES ?? '').split(',').filter(Boolean);
const pages = [...new Set(hospitalNavigation.flatMap((s) => s.items.map((i) => i.href)))]
  .filter((h) => !only.length || only.some((o) => h === o || h.startsWith(o)));


/** Developer wording that must not reach staff screens. */
const TECHNICAL_PHRASES = [
  /\b[a-z_]+\.(read|create|update|delete|manage|cancel|verify|schedule|perform)\b permission/i, /requires? (the )?[A-Z][a-z]+ [a-z ]*permission/,
  /\bpermission code\b/i, /organization-scoped/i, /\bidempoten/i, /\bUUID\b/, /\bendpoint\b/i, /\bapplication user\b/i,
  /owner acknowledgement/i, /versioned lifecycle/i, /authenticated audit/i, /\bshadow record\b/i, /\bserver derives\b/i,
  /\bencounter-bound\b/i, /\bJSON\b/, /\bHTTP \d{3}\b/, /\bnull\b/, /\bundefined\b/, /\bNaN\b/, /\[object Object\]/,
  /\b[a-z]{2,}_[a-z]{2,}\b/, /\b[A-Z][a-z]+\.[a-z]+[A-Z ]/, // raw codes such as first_visit or "Lab Order.in Progress"
];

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
    const contrast = await contrastProblems(page, '.ds-band');
    // Section tab rows: measured at rest and with the pointer on the selected tab (hover must not wash it out).
    const tabRows = 'main [role="tablist"], main nav[aria-label$=" sections"], main nav.lab-tabs';
    const tabs = [...await contrastProblems(page, tabRows)];
    const selected = page.locator(`:is(${tabRows}) > :is([aria-selected="true"], [aria-current="page"], [aria-pressed="true"], .selected, .is-on, .text-white)`).first();
    if (await selected.isVisible().catch(() => false)) {
      await selected.hover().catch(() => {}); await page.waitForTimeout(400);
      tabs.push(...(await contrastProblems(page, tabRows)).map((p) => `hovered: ${p}`));
      await page.mouse.move(0, 0);
    }
    // Fix notes 2026-11-24 E18: staff never see record IDs or developer wording.
    const text = await page.locator('main').innerText().catch(() => '');
    const rawIds = [...new Set(text.match(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi) ?? [])];
    // The admin Roles page lists permission descriptions from the database; technical detail is expected there.
    const jargon = href === '/roles' ? [] : TECHNICAL_PHRASES.filter((p) => p.test(text)).map(String);
    expect.soft(rawIds, `record IDs shown on ${href}`).toEqual([]);
    expect.soft(jargon, `technical wording on ${href}`).toEqual([]);
    expect.soft(failures, `API 5xx on ${href}`).toEqual([]);
    expect.soft(contrast, `low-contrast band text on ${href}`).toEqual([]);
    expect.soft(tabs, `low-contrast tab text on ${href}`).toEqual([]);
  });
}
