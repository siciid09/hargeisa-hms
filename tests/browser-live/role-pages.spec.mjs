// Every TEST- role signs in through the real login form and opens every page in its own sidebar.
// A page fails on an uncaught browser error, an API 5xx, a Next.js error screen or an error alert.
import { test, expect } from '@playwright/test';
import { ROLES, hasCredentials, login, settle, visibleErrors, watch } from './roles-lib.mjs';

for (const role of ROLES) {
  test(`${role}: every menu page loads without errors`, async ({ page }, info) => {
    test.skip(!hasCredentials(role), 'TEST- login not configured in .env.local');
    const problems = watch(page);
    await login(page, role);
    const links = await page.getByRole('navigation', { name: 'Main navigation' }).locator('a[href^="/"]').evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute('href')))]);
    expect(links.length).toBeGreaterThan(1);
    const failures = [];
    for (const href of links) {
      const before = problems.length;
      await page.goto(href);
      await settle(page);
      const errors = await visibleErrors(page);
      const fresh = problems.slice(before);
      if (errors.length || fresh.length) failures.push(`${href}: ${[...errors, ...fresh].join(' | ')}`);
    }
    info.annotations.push({ type: 'pages', description: `${links.length} pages: ${links.join(' ')}` });
    expect(failures, failures.join('\n')).toEqual([]);
  });
}
