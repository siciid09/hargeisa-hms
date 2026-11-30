import { test, expect } from '@playwright/test';

const baseURL = process.env.HMS_BASE_URL ?? 'http://localhost:3000';
const organizationId = 'a0000000-0000-4000-8000-000000000901';
const facilityId = 'a0000000-0000-4000-8000-000000000902';
const departmentId = 'a0000000-0000-4000-8000-000000000903';
const ticketId = 'a0000000-0000-4000-8000-000000000904';
const forbiddenMessage = 'You do not have permission to perform this Support action in the requested scope.';

function envelope(data) {
  return { success: true, data, error: null };
}

async function stubSupportApi(page, { includeAssignableTicket = false } = {}) {
  const assigneeRequests = [];
  const unexpectedRequests = [];
  const externalRequests = [];

  await page.addInitScript(() => {
    sessionStorage.setItem('hms-session', JSON.stringify({ accessToken: 'synthetic-support-ui-token' }));
  });

  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== baseURL) {
      externalRequests.push(request.url());
      await route.abort();
      return;
    }
    if (!url.pathname.startsWith('/api/')) {
      await route.continue();
      return;
    }

    if (url.pathname === '/api/v1/auth/context' && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        user: { username: 'synthetic-support-tester', email: null, displayName: 'Synthetic Support Tester' },
        role: { code: 'synthetic-support', name: 'Synthetic Support Tester' },
        organizationId,
        organizationName: 'Synthetic Support Test Organization',
        permissions: ['support.read', 'support.assign'],
      })) });
      return;
    }
    if (url.pathname === '/api/v1/support/options' && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        facilities: [{ id: facilityId, name: 'Synthetic Support Facility' }], departments: [], categories: ['it_support'], priorities: ['normal'],
        statuses: ['open', 'triaged'], canCreateWithoutScope: false,
      })) });
      return;
    }
    if (url.pathname === '/api/v1/support/tickets' && request.method() === 'GET') {
      const items = includeAssignableTicket ? [{
        id: ticketId, title: 'Synthetic assignable ticket', description: 'Synthetic UI fixture only.',
        category: 'it_support', priority: 'normal', status: 'triaged', version: 1,
        facilityId, facilityName: 'Synthetic Support Facility', departmentId,
        departmentName: 'Synthetic Support Department', requesterName: 'Synthetic requester',
        assigneeName: null, resolutionSummary: null, createdAt: '2026-10-14T09:00:00Z',
        updatedAt: '2026-10-14T09:00:00Z',
      }] : [];
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ items, total: items.length, limit: 50, offset: 0 })) });
      return;
    }
    if (url.pathname === `/api/v1/support/tickets/${ticketId}` && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        id: ticketId, title: 'Synthetic assignable ticket', description: 'Synthetic UI fixture only.',
        category: 'it_support', priority: 'normal', status: 'triaged', version: 1,
        facilityId, facilityName: 'Synthetic Support Facility', departmentId,
        departmentName: 'Synthetic Support Department', requesterName: 'Synthetic requester',
        assigneeName: null, resolutionSummary: null, createdAt: '2026-10-14T09:00:00Z',
        updatedAt: '2026-10-14T09:00:00Z', capabilities: { assign: true },
      })) });
      return;
    }
    if (url.pathname === `/api/v1/support/tickets/${ticketId}/history` && request.method() === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope([])) });
      return;
    }
    if (url.pathname === '/api/v1/support/assignees' && request.method() === 'GET') {
      assigneeRequests.push(url.search);
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, data: null, error: { message: forbiddenMessage } }),
      });
      return;
    }

    unexpectedRequests.push(`${request.method()} ${url.pathname}${url.search}`);
    await route.fulfill({ status: 501, contentType: 'application/json', body: JSON.stringify({ success: false, data: null, error: { message: 'Unexpected synthetic Support API request.' } }) });
  });

  return { assigneeRequests, unexpectedRequests, externalRequests };
}

test('Support does not request unscoped assignees just to populate the initial filter', async ({ page }) => {
  const { assigneeRequests, unexpectedRequests, externalRequests } = await stubSupportApi(page);
  await page.goto('/support');
  await expect(page.getByRole('heading', { name: 'Support / Helpdesk' })).toBeVisible();
  await expect(page.getByText('No support tickets found')).toBeVisible();
  expect(assigneeRequests).toEqual([]);
  expect(unexpectedRequests).toEqual([]);
  expect(externalRequests).toEqual([]);
});

test('Support displays an authorization error for an explicitly scoped assignee request', async ({ page }) => {
  const { assigneeRequests, unexpectedRequests, externalRequests } = await stubSupportApi(page);
  await page.goto('/support');
  await page.getByLabel('Filter by facility').selectOption(facilityId);
  await expect(page.locator('main [role="alert"]')).toContainText(forbiddenMessage);
  expect(assigneeRequests).toEqual([`?facilityId=${facilityId}`]);
  expect(unexpectedRequests).toEqual([]);
  expect(externalRequests).toEqual([]);
});

test('ticket detail requests assignees in the ticket scope and displays a denied response', async ({ page }) => {
  const { assigneeRequests, unexpectedRequests, externalRequests } = await stubSupportApi(page, { includeAssignableTicket: true });
  await page.goto('/support');
  await page.getByRole('button', { name: /Synthetic assignable ticket/ }).click();
  await expect(page.locator('main [role="alert"]')).toContainText(forbiddenMessage);
  expect(assigneeRequests).toEqual([`?facilityId=${facilityId}&departmentId=${departmentId}`]);
  expect(unexpectedRequests).toEqual([]);
  expect(externalRequests).toEqual([]);
});
