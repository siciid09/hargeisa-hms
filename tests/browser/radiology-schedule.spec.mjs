import assert from 'node:assert/strict';
import { test, expect } from '@playwright/test';

const baseURL = 'http://localhost:3000';
const organizationId = 'a0000000-0000-4000-8000-000000000301';
const orderId = 'a1000000-0000-4000-8000-000000000301';

function envelope(data) {
  return { success: true, data, error: null };
}

function makeOrder(status = 'ordered', scheduledAt = null) {
  return {
    id: orderId,
    serviceRequestId: 'a2000000-0000-4000-8000-000000000301',
    patientId: 'a3000000-0000-4000-8000-000000000301',
    patientName: 'Synthetic Radiology Patient',
    medicalRecordNumber: 'SYN-RAD-0001',
    requestNumber: 'SYN-REQ-0001',
    serviceName: 'AUTOMATED RADIOLOGY FIXTURE ONLY',
    encounterId: null,
    modality: 'SYNTHETIC TEST MODALITY',
    bodySite: 'AUTOMATED TEST DATA',
    status,
    scheduledAt,
    performedAt: null,
  };
}

async function configureSyntheticRadiologyPage(page, scheduleHandler) {
  const scheduleRequests = [];
  const unknownApiRequests = [];
  const externalRequests = [];
  let currentOrder = makeOrder();

  await page.addInitScript(() => {
    sessionStorage.setItem('hms-session', JSON.stringify({ accessToken: 'synthetic-radiology-ui-token' }));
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

    const method = request.method();
    if (url.pathname === '/api/v1/auth/context' && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        user: { username: 'synthetic-radiology-tester', email: null, displayName: 'Synthetic Radiology Tester' },
        role: { code: 'synthetic-radiology', name: 'Synthetic Radiology Tester' },
        organizationId,
        organizationName: 'Synthetic Radiology Organization',
        permissions: ['imaging_orders.read', 'imaging_orders.schedule'],
        organizationWidePermissions: [],
      })) });
      return;
    }
    if (url.pathname === '/api/v1/imaging-overview' && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        orders: { total: 1, ordered: currentOrder.status === 'ordered' ? 1 : 0, scheduled: currentOrder.status === 'scheduled' ? 1 : 0, inProgress: 0, performed: 0, completed: 0 },
        studies: { awaitingReporting: 0, inReporting: 0 },
        reports: { draft: 0, preliminary: 0, amended: 0, verified: 0 },
        criticalFindingsRequiringAction: 0,
      })) });
      return;
    }
    if (url.pathname === '/api/v1/imaging-orders' && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ items: [currentOrder], total: 1, limit: 25, offset: 0 })) });
      return;
    }
    if (url.pathname === `/api/v1/imaging-orders/${orderId}/schedule` && method === 'POST') {
      const payload = request.postDataJSON();
      scheduleRequests.push({ method, pathname: url.pathname, payload });
      await scheduleHandler(route, payload, (updated) => { currentOrder = updated; });
      return;
    }

    unknownApiRequests.push(`${method} ${url.pathname}${url.search}`);
    await route.fulfill({ status: 501, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'Unexpected synthetic Radiology API request.' } }) });
  });

  return { scheduleRequests, unknownApiRequests, externalRequests };
}

async function openScheduleForm(page) {
  await page.goto('/radiology');
  await page.getByRole('tab', { name: 'Orders' }).click();
  await expect(page.getByRole('button', { name: 'Schedule', exact: true })).toBeVisible();
  await page.getByLabel('Schedule time').fill('2040-05-06T10:30');
}

test('Schedule posts the future timestamp and refreshes the order after success', async ({ page }) => {
  const monitored = await configureSyntheticRadiologyPage(page, async (route, payload, updateOrder) => {
    const scheduled = makeOrder('scheduled', payload.scheduledAt);
    updateOrder(scheduled);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(scheduled)) });
  });
  await openScheduleForm(page);
  const expectedScheduledAt = await page.evaluate(() => new Date('2040-05-06T10:30').toISOString());
  await page.getByRole('button', { name: 'Schedule', exact: true }).click();

  await expect(page.getByRole('status').filter({ hasText: 'Order scheduled.' })).toBeVisible();
  await expect(page.getByRole('table').getByText('Scheduled', { exact: true })).toBeVisible();
  assert.deepEqual(monitored.scheduleRequests, [{
    method: 'POST',
    pathname: `/api/v1/imaging-orders/${orderId}/schedule`,
    payload: { scheduledAt: expectedScheduledAt },
  }]);
  expect(monitored.unknownApiRequests).toEqual([]);
  expect(monitored.externalRequests).toEqual([]);
});

test('a missing synthetic order shows the API 404 message without changing its status', async ({ page }) => {
  const monitored = await configureSyntheticRadiologyPage(page, async (route) => {
    await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ success: false, data: null, error: { message: 'Imaging order was not found in this organization.', code: 'NotFoundError' } }) });
  });
  await openScheduleForm(page);
  await page.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Imaging order was not found in this organization.');
  await expect(page.getByRole('table').getByText('Ordered', { exact: true })).toBeVisible();
  expect(monitored.scheduleRequests).toHaveLength(1);
  expect(monitored.unknownApiRequests).toEqual([]);
  expect(monitored.externalRequests).toEqual([]);
});

test('a scheduling permission denial is displayed clearly', async ({ page }) => {
  const monitored = await configureSyntheticRadiologyPage(page, async (route) => {
    await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ success: false, data: null, error: { message: "You do not have permission to perform this action. Required permission: 'imaging_orders.schedule'.", code: 'ForbiddenError' } }) });
  });
  await openScheduleForm(page);
  await page.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Your role does not have permission for this action.');
  expect(monitored.scheduleRequests).toHaveLength(1);
  expect(monitored.unknownApiRequests).toEqual([]);
  expect(monitored.externalRequests).toEqual([]);
});

test('an HTML 404 from the schedule endpoint produces a useful error instead of a JSON parse exception', async ({ page }) => {
  const monitored = await configureSyntheticRadiologyPage(page, async (route) => {
    await route.fulfill({ status: 404, contentType: 'text/html', body: '<!DOCTYPE html><html><body>Not Found</body></html>' });
  });
  await openScheduleForm(page);
  await page.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('The Radiology endpoint or order was not found (HTTP 404).');
  await expect(page.getByRole('main').getByRole('alert')).not.toContainText('Unexpected token');
  expect(monitored.scheduleRequests).toHaveLength(1);
  expect(monitored.unknownApiRequests).toEqual([]);
  expect(monitored.externalRequests).toEqual([]);
});

const criticalReportId = 'a4000000-0000-4000-8000-000000000301';
const criticalNotificationId = 'a5000000-0000-4000-8000-000000000301';

function makeCriticalReport() {
  return {
    id: criticalReportId,
    imagingOrderId: orderId,
    imagingStudyId: 'a6000000-0000-4000-8000-000000000301',
    patientId: 'a3000000-0000-4000-8000-000000000301',
    patientName: 'Synthetic Radiology Patient',
    medicalRecordNumber: 'SYN-RAD-0001',
    modality: 'Synthetic modality',
    accessionNumber: 'SYN-ACC-001',
    orderStatus: 'performed',
    encounterId: null,
    radiologistStaffId: null,
    findings: 'Synthetic test finding only.',
    impression: 'Synthetic test impression only.',
    status: 'preliminary',
    issuedAt: '2040-05-06T10:30:00.000Z',
    verifiedAt: null,
    isCritical: true,
    currentVersion: 1,
    criticalNotificationDocumented: true,
    criticalFollowUpStatus: 'required',
    criticalFollowUpAssignedToStaffId: null,
    criticalFollowUpAssigneeName: null,
    criticalFollowUpDueAt: null,
    criticalFollowUpCompletedAt: null,
    criticalFindingResolvedAt: null,
    metadata: {},
  };
}

function makeCriticalHistory(acknowledgements = []) {
  return {
    versions: [],
    criticalEvents: [
      { id: criticalNotificationId, eventType: 'notification_documented', notificationEventId: null, recipient: 'Synthetic duty clinician', contactMethod: 'phone', note: null, occurredAt: '2040-05-06T10:31:00.000Z', recordedBy: 'Synthetic recorder' },
      ...acknowledgements,
    ],
  };
}

async function configureCriticalReportPage(page, { acknowledgements = [], ackHandler, permissions, organizationWidePermissions } = {}) {
  const acknowledgementRequests = [];
  const followUpRequests = [];
  const externalRequests = [];
  const unknownApiRequests = [];
  const history = makeCriticalHistory(acknowledgements);
  const criticalReport = makeCriticalReport();
  let reportListRequests = 0;
  const activePermissions = permissions ?? ['imaging_orders.read', 'imaging_reports.read', 'imaging_reports.critical_notify', 'imaging_reports.follow_up', 'imaging_reports.verify'];
  const activeOrganizationWidePermissions = organizationWidePermissions ?? activePermissions;
  await page.addInitScript(() => {
    sessionStorage.setItem('hms-session', JSON.stringify({ accessToken: 'synthetic-radiology-ui-token' }));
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
    const method = request.method();
    if (url.pathname === '/api/v1/auth/context' && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        user: { username: 'synthetic-radiology-tester', email: null, displayName: 'Synthetic Radiology Tester' },
        role: { code: 'synthetic-radiology', name: 'Synthetic Radiology Tester' },
        organizationId,
        organizationName: 'Synthetic Radiology Organization',
        permissions: activePermissions,
        organizationWidePermissions: activeOrganizationWidePermissions,
      })) });
      return;
    }
    if (url.pathname === '/api/v1/imaging-overview' && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({
        orders: { total: 0, ordered: 0, scheduled: 0, inProgress: 0, performed: 0, completed: 0 },
        studies: { awaitingReporting: 0, inReporting: 0 },
        reports: { draft: 0, preliminary: 1, amended: 0, verified: 0 },
        criticalFindingsRequiringAction: 1,
      })) });
      return;
    }
    if (url.pathname === '/api/v1/imaging-orders' && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ items: [], total: 0, limit: 25, offset: 0 })) });
      return;
    }
    if (url.pathname === '/api/v1/imaging-reports' && method === 'GET') {
      reportListRequests += 1;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ items: [{ ...criticalReport }], total: 1, limit: 25, offset: 0 })) });
      return;
    }
    if (url.pathname === `/api/v1/imaging-reports/${criticalReportId}/history` && method === 'GET') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(history)) });
      return;
    }
    if (url.pathname === `/api/v1/imaging-reports/${criticalReportId}/critical/acknowledge` && method === 'POST') {
      const payload = request.postDataJSON();
      acknowledgementRequests.push(payload);
      if (ackHandler) {
        await ackHandler(route, payload, history);
      } else {
        const event = { id: 'a7000000-0000-4000-8000-000000000301', eventType: 'acknowledgement_recorded', notificationEventId: payload.notificationEventId, recipient: payload.recipient, contactMethod: null, note: null, occurredAt: '2040-05-06T10:32:00.000Z', recordedBy: 'Synthetic recorder' };
        history.criticalEvents.push(event);
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ ...event, duplicate: false })) });
      }
      return;
    }
    const followUpActions = new Map([
      [`/api/v1/imaging-reports/${criticalReportId}/critical/follow-up/assign`, 'assign'],
      [`/api/v1/imaging-reports/${criticalReportId}/critical/follow-up/complete`, 'complete'],
      [`/api/v1/imaging-reports/${criticalReportId}/critical/resolve`, 'resolve'],
    ]);
    const followUpAction = followUpActions.get(url.pathname);
    if (followUpAction && method === 'POST') {
      const payload = request.postDataJSON();
      followUpRequests.push({ action: followUpAction, method, pathname: url.pathname, payload });
      if (followUpAction === 'assign') {
        criticalReport.criticalFollowUpStatus = 'assigned';
        criticalReport.criticalFollowUpAssignedToStaffId = 'ab000000-0000-4000-8000-000000000301';
        criticalReport.criticalFollowUpAssigneeName = 'Synthetic follow-up owner';
        criticalReport.criticalFollowUpDueAt = payload.dueAt;
      } else if (followUpAction === 'complete') {
        criticalReport.criticalFollowUpStatus = 'completed';
        criticalReport.criticalFollowUpCompletedAt = '2040-05-06T10:35:00.000Z';
      } else {
        criticalReport.criticalFindingResolvedAt = '2040-05-06T10:36:00.000Z';
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ ...criticalReport })) });
      return;
    }
    unknownApiRequests.push(`${method} ${url.pathname}${url.search}`);
    await route.fulfill({ status: 501, contentType: 'application/json', body: JSON.stringify({ success: false, error: { message: 'Unexpected synthetic Radiology API request.' } }) });
  });
  await page.goto('/radiology');
  await page.getByRole('tab', { name: 'Reports' }).click();
  await expect(page.getByText('Synthetic Radiology Patient')).toBeVisible();
  if (activePermissions.includes('imaging_reports.critical_notify')) {
    await expect(page.locator(`select#${criticalReportId}-ackNotificationId`)).toHaveValue(criticalNotificationId);
  }
  return { acknowledgementRequests, followUpRequests, externalRequests, unknownApiRequests, history, get reportListRequests() { return reportListRequests; } };
}

test('critical follow-up can be assigned, completed, and resolved through the UI with refreshed report state', async ({ page }) => {
  const monitored = await configureCriticalReportPage(page);
  const initialReportListRequests = monitored.reportListRequests;

  await page.getByRole('button', { name: 'Assign follow-up to me' }).click();
  await expect(page.getByText('Follow-up: assigned. Finding resolution: not documented.')).toBeVisible();
  await expect(page.getByText('Assigned to Synthetic follow-up owner')).toBeVisible();
  await expect.poll(() => monitored.reportListRequests).toBeGreaterThan(initialReportListRequests);

  const completionNote = 'Synthetic follow-up completion for browser test.';
  await page.getByLabel('Follow-up completed note').fill(completionNote);
  const beforeCompletionRefresh = monitored.reportListRequests;
  await page.getByRole('button', { name: 'Record follow-up complete' }).click();
  await expect(page.getByText('Follow-up: completed. Finding resolution: not documented.')).toBeVisible();
  await expect(page.getByLabel('Resolution note')).toBeVisible();
  await expect.poll(() => monitored.reportListRequests).toBeGreaterThan(beforeCompletionRefresh);

  const resolutionNote = 'Synthetic finding resolution for browser test.';
  await page.getByLabel('Resolution note').fill(resolutionNote);
  const beforeResolutionRefresh = monitored.reportListRequests;
  await page.getByRole('button', { name: 'Document finding resolved' }).click();
  await expect(page.getByText(/Follow-up: Completed\. Finding resolution: documented/i)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Document finding resolved' })).toHaveCount(0);
  await expect.poll(() => monitored.reportListRequests).toBeGreaterThan(beforeResolutionRefresh);

  expect(monitored.followUpRequests).toEqual([
    {
      action: 'assign',
      method: 'POST',
      pathname: `/api/v1/imaging-reports/${criticalReportId}/critical/follow-up/assign`,
      payload: { dueAt: null },
    },
    {
      action: 'complete',
      method: 'POST',
      pathname: `/api/v1/imaging-reports/${criticalReportId}/critical/follow-up/complete`,
      payload: { note: completionNote },
    },
    {
      action: 'resolve',
      method: 'POST',
      pathname: `/api/v1/imaging-reports/${criticalReportId}/critical/resolve`,
      payload: { note: resolutionNote },
    },
  ]);
  expect(monitored.unknownApiRequests).toEqual([]);
  expect(monitored.externalRequests).toEqual([]);
});

test('organization-wide follow-up permission displays the critical follow-up section', async ({ page }) => {
  const monitored = await configureCriticalReportPage(page, {
    permissions: ['imaging_orders.read', 'imaging_reports.read', 'imaging_reports.follow_up'],
    organizationWidePermissions: ['imaging_orders.read', 'imaging_reports.read', 'imaging_reports.follow_up'],
  });

  await expect(page.locator('section[aria-label="Critical finding follow-up"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Assign follow-up to me' })).toBeVisible();
  expect(monitored.followUpRequests).toEqual([]);
  expect(monitored.unknownApiRequests).toEqual([]);
  expect(monitored.externalRequests).toEqual([]);
});

test('scoped-only follow-up permission keeps the legacy grant but hides organization-wide follow-up controls', async ({ page }) => {
  const monitored = await configureCriticalReportPage(page, {
    permissions: ['imaging_orders.read', 'imaging_reports.read', 'imaging_reports.follow_up'],
    organizationWidePermissions: ['imaging_orders.read', 'imaging_reports.read'],
  });

  await expect(page.locator('section[aria-label="Critical finding follow-up"]')).toHaveCount(0);
  await expect(page.getByText('Assigning/completing critical follow-up or documenting finding resolution requires the Imaging critical follow-up permission.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Assign follow-up to me' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Record follow-up complete' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Document finding resolved' })).toHaveCount(0);
  expect(monitored.followUpRequests).toEqual([]);
  expect(monitored.unknownApiRequests).toEqual([]);
  expect(monitored.externalRequests).toEqual([]);
});

test('critical acknowledgement requires a person and reports the missing field accessibly', async ({ page }) => {
  const monitored = await configureCriticalReportPage(page);
  const person = page.getByLabel('Acknowledging person');
  await page.getByRole('button', { name: 'Record acknowledgement' }).click();
  await expect(page.getByText('Enter the name or role of the person acknowledging.')).toBeVisible();
  await expect(person).toBeFocused();
  await expect(person).toHaveAttribute('aria-invalid', 'true');
  expect(monitored.acknowledgementRequests).toEqual([]);
  expect(monitored.unknownApiRequests).toEqual([]);
  expect(monitored.externalRequests).toEqual([]);
});

test('server acknowledgement field errors map to the input and preserve its value', async ({ page }) => {
  const monitored = await configureCriticalReportPage(page, {
    ackHandler: async (route) => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ success: false, data: null, error: { message: 'Invalid acknowledgement.', details: { fieldErrors: { recipient: ['Use a named person or role.'] } } } }) }),
  });
  const person = page.getByLabel('Acknowledging person');
  await person.fill('Synthetic clinician');
  await page.getByRole('button', { name: 'Record acknowledgement' }).click();
  await expect(page.getByText('Use a named person or role.')).toBeVisible();
  await expect(person).toHaveAttribute('aria-invalid', 'true');
  await expect(person).toHaveValue('Synthetic clinician');
  expect(monitored.acknowledgementRequests).toEqual([{ notificationEventId: criticalNotificationId, recipient: 'Synthetic clinician' }]);
  expect(monitored.unknownApiRequests).toEqual([]);
  expect(monitored.externalRequests).toEqual([]);
});

test('an existing acknowledgement is blocked locally while distinct recipients remain recordable', async ({ page }) => {
  const existingAck = { id: 'a8000000-0000-4000-8000-000000000301', eventType: 'acknowledgement_recorded', notificationEventId: criticalNotificationId, recipient: 'Synthetic clinician', contactMethod: null, note: null, occurredAt: '2040-05-06T10:32:00.000Z', recordedBy: 'Synthetic recorder' };
  const monitored = await configureCriticalReportPage(page, { acknowledgements: [existingAck] });
  const person = page.getByLabel('Acknowledging person');
  await person.fill('  synthetic CLINICIAN  ');
  await page.getByRole('button', { name: 'Record acknowledgement' }).click();
  await expect(page.getByText('This acknowledgement is already recorded for that notification.').first()).toBeVisible();
  await expect(person).toHaveValue('  synthetic CLINICIAN  ');
  expect(monitored.acknowledgementRequests).toEqual([]);

  await person.fill('Different synthetic clinician');
  await page.getByRole('button', { name: 'Record acknowledgement' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Critical finding acknowledgement recorded.' })).toBeVisible();
  expect(monitored.acknowledgementRequests).toEqual([{ notificationEventId: criticalNotificationId, recipient: 'Different synthetic clinician' }]);
  await page.getByRole('button', { name: 'Version / critical history' }).click();
  await expect(page.getByText(/Different synthetic clinician.*recorded by Synthetic recorder/)).toBeVisible();
  expect(monitored.unknownApiRequests).toEqual([]);
  expect(monitored.externalRequests).toEqual([]);
});

test('a pending acknowledgement action cannot be submitted again before its request finishes', async ({ page }) => {
  let releaseRequest;
  const requestGate = new Promise((resolve) => { releaseRequest = resolve; });
  const monitored = await configureCriticalReportPage(page, {
    ackHandler: async (route, payload, history) => {
      await requestGate;
      const event = { id: 'a9000000-0000-4000-8000-000000000301', eventType: 'acknowledgement_recorded', notificationEventId: payload.notificationEventId, recipient: payload.recipient, contactMethod: null, note: null, occurredAt: '2040-05-06T10:32:00.000Z', recordedBy: 'Synthetic recorder' };
      history.criticalEvents.push(event);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ ...event, duplicate: false })) });
    },
  });
  await page.getByLabel('Acknowledging person').fill('Synthetic clinician');
  const button = page.getByRole('button', { name: 'Record acknowledgement' });
  await button.click();
  await expect(button).toBeDisabled();
  await button.evaluate((element) => element.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(monitored.acknowledgementRequests).toHaveLength(1);
  releaseRequest();
  await expect(page.getByRole('status').filter({ hasText: 'Critical finding acknowledgement recorded.' })).toBeVisible();
  expect(monitored.externalRequests).toEqual([]);
});

test('missing critical permissions are explained beside unavailable Radiology actions', async ({ page }) => {
  const monitored = await configureCriticalReportPage(page, { permissions: ['imaging_orders.read', 'imaging_reports.read'] });
  await expect(page.getByText('Recording critical notification and acknowledgement requires Imaging critical notification permission.')).toBeVisible();
  await expect(page.getByText('Assigning/completing critical follow-up or documenting finding resolution requires the Imaging critical follow-up permission.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Verify and finalize' })).toHaveCount(0);
  await expect(page.getByText('Verification requires Imaging report verify permission.')).toBeVisible();
  expect(monitored.unknownApiRequests).toEqual([]);
  expect(monitored.externalRequests).toEqual([]);
});

test('a server-idempotent duplicate response has accurate feedback and refreshes critical history', async ({ page }) => {
  const monitored = await configureCriticalReportPage(page, {
    ackHandler: async (route, payload, history) => {
      const event = { id: 'aa000000-0000-4000-8000-000000000301', eventType: 'acknowledgement_recorded', notificationEventId: payload.notificationEventId, recipient: payload.recipient, contactMethod: null, note: null, occurredAt: '2040-05-06T10:32:00.000Z', recordedBy: 'Synthetic prior recorder' };
      history.criticalEvents.push(event);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ ...event, duplicate: true })) });
    },
  });
  await page.getByLabel('Acknowledging person').fill('Synthetic clinician');
  await page.getByRole('button', { name: 'Record acknowledgement' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'This acknowledgement was already recorded for that notification and person.' })).toBeVisible();
  await page.getByRole('button', { name: 'Version / critical history' }).click();
  await expect(page.getByText(/Synthetic clinician.*recorded by Synthetic prior recorder/)).toBeVisible();
  expect(monitored.acknowledgementRequests).toHaveLength(1);
  expect(monitored.unknownApiRequests).toEqual([]);
  expect(monitored.externalRequests).toEqual([]);
});

