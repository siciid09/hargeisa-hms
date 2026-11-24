import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  canAmendReport,
  canCancelOrder,
  canTransitionOrder,
  canTransitionReport,
  canTransitionStudy,
  canVerifyReport,
  eligibleImagingServiceRequests,
} from '../src/modules/imaging-workflow/workflow-rules.ts';
import {
  cancelOrderSchema,
  createOrderSchema,
  createReportSchema,
  createStudySchema,
  updateReportSchema,
  updateStudySchema,
  scheduleOrderSchema,
} from '../src/modules/imaging-workflow/imaging-workflow.validation.ts';
import { createServiceRequestSchema } from '../src/modules/service-requests/service-request.validation.ts';

const uuid = 'a4130f5e-52c4-4874-b14a-dfd885e6356a';

test('Radiology request creation accepts patient, encounter, facility, and clinical request data but no organization override', () => {
  const input = {
    facilityId: uuid, patientId: uuid, encounterId: uuid, requestType: 'imaging', category: 'imaging',
    serviceName: 'CT head', status: 'active', intent: 'order', priority: 'urgent', reason: 'Acute headache.',
  };
  const parsed = createServiceRequestSchema.safeParse(input);
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.requestType, 'imaging');
  assert.equal(createServiceRequestSchema.safeParse({ ...input, patientId: 'not-a-uuid' }).success, false);
  assert.equal(createServiceRequestSchema.safeParse({ ...input, serviceName: ' ' }).success, false);
  assert.equal(createServiceRequestSchema.safeParse({ ...input, encounterId: 'not-a-uuid' }).success, false);
  assert.equal('organizationId' in createServiceRequestSchema.parse({ ...input, organizationId: uuid }), false,
    'organization is derived from authenticated context and the selected facility');
});

test('Radiology request eligibility excludes requests already ordered, cancelled, or completed', () => {
  const requests = [
    { id: 'open', status: 'active' }, { id: 'ordered', status: 'active' },
    { id: 'cancelled', status: 'cancelled' }, { id: 'completed', status: 'completed' },
  ];
  assert.deepEqual(eligibleImagingServiceRequests(requests, new Set(['ordered'])), [requests[0]]);
});

test('Radiology workspace creates Imaging requests through the existing permission-protected service request API', async () => {
  const workspace = await readFile(new URL('../src/components/modules/radiology/radiology-workspace.tsx', import.meta.url), 'utf8')
    + await readFile(new URL('../src/components/modules/radiology/radiology-new-order.tsx', import.meta.url), 'utf8');
  const controller = await readFile(new URL('../src/modules/service-requests/service-request.controller.ts', import.meta.url), 'utf8');
  const service = await readFile(new URL('../src/modules/service-requests/service-request.service.ts', import.meta.url), 'utf8');
  const repository = await readFile(new URL('../src/modules/service-requests/service-request.repository.ts', import.meta.url), 'utf8');
  assert.match(workspace, /requestType:\s*'imaging'/);
  assert.match(workspace, /p\.first_name/);
  assert.match(workspace, /medical_record_number/);
  assert.match(workspace, /service_requests\.create/);
  // 2026-11-24: the request and the order are created together (one step).
  assert.match(workspace, /'\/api\/v1\/service-requests'[\s\S]+'\/api\/v1\/imaging-orders'/);
  assert.match(controller, /SERVICE_REQUEST_PERMISSIONS\.CREATE[\s\S]+auth\.organizationId/);
  assert.match(service, /facilityBelongsToOrganization\([\s\S]+organizationId/);
  assert.match(service, /patientBelongsToOrganization\([\s\S]+organizationId/);
  assert.match(service, /encounterMatchesPatient\([\s\S]+organizationId/);
  assert.match(repository, /WHERE f\.organization_id = \$1/);
});

test('imaging orders follow the explicit schedule, performance, completion, and cancellation lifecycle', () => {
  assert.equal(canTransitionOrder('ordered', 'scheduled'), true);
  assert.equal(canTransitionOrder('scheduled', 'in_progress'), true);
  assert.equal(canTransitionOrder('in_progress', 'performed'), true);
  assert.equal(canTransitionOrder('performed', 'completed'), true);
  assert.equal(canTransitionOrder('ordered', 'performed'), false);
  assert.equal(canTransitionOrder('cancelled', 'scheduled'), false);
  assert.equal(canTransitionOrder('completed', 'in_progress'), false);
});

test('Imaging order scheduling requires an offset-bearing timestamp and uses the registered organization-scoped route', async () => {
  assert.equal(scheduleOrderSchema.safeParse({ scheduledAt: '2040-05-06T10:30:00.000Z' }).success, true);
  assert.equal(scheduleOrderSchema.safeParse({ scheduledAt: '2040-05-06T10:30:00' }).success, false);
  assert.equal(scheduleOrderSchema.safeParse({}).success, false);

  const route = await readFile(new URL('../src/app/api/v1/imaging-orders/[imagingOrderId]/schedule/route.ts', import.meta.url), 'utf8');
  const controller = await readFile(new URL('../src/modules/imaging-workflow/imaging-workflow.controller.ts', import.meta.url), 'utf8');
  const service = await readFile(new URL('../src/modules/imaging-workflow/imaging-workflow.service.ts', import.meta.url), 'utf8');
  assert.match(route, /export async function POST[\s\S]+scheduleImagingOrderHandler\(req, \(await context\.params\)\.imagingOrderId\)/);
  assert.match(controller, /run\(req, PERMISSIONS\.IMAGING_ORDERS\.SCHEDULE,[\s\S]+scheduleImagingOrder\(organizationId, userId, id, await body\(req\)\)/);
  assert.match(service, /SELECT \* FROM hms\.imaging_orders WHERE id=\$1 AND organization_id=\$2 FOR UPDATE/);
  assert.match(service, /Imaging order was not found in this organization\./);
  assert.match(service, /new Date\(data\.scheduledAt\)\.getTime\(\) <= Date\.now\(\)/);
});

test('orders can only be cancelled before a study exists', () => {
  assert.equal(canCancelOrder('ordered', false), true);
  assert.equal(canCancelOrder('scheduled', false), true);
  assert.equal(canCancelOrder('in_progress', false), false);
  assert.equal(canCancelOrder('ordered', true), false);
});

test('study lifecycle includes only explicit legacy classification and reporting transitions', () => {
  assert.equal(canTransitionStudy('legacy_unclassified', 'received'), true);
  assert.equal(canTransitionStudy('received', 'in_reporting'), true);
  assert.equal(canTransitionStudy('in_reporting', 'reported'), true);
  assert.equal(canTransitionStudy('reported', 'in_reporting'), true);
  assert.equal(canTransitionStudy('cancelled', 'received'), false);
  assert.equal(canTransitionStudy('reported', 'cancelled'), false);
});

test('reports require preliminary status before verify and use amendment versions after finalization', () => {
  assert.equal(canTransitionReport('draft', 'preliminary'), true);
  assert.equal(canTransitionReport('preliminary', 'verified'), true);
  assert.equal(canTransitionReport('verified', 'amended'), true);
  assert.equal(canTransitionReport('draft', 'verified'), false);
  assert.equal(canAmendReport('verified'), true);
  assert.equal(canAmendReport('amended'), true);
  assert.equal(canAmendReport('preliminary'), false);
});

test('report verification requires a performed order, complete report text, and documented critical notification', () => {
  const ready = { status: 'preliminary', orderStatus: 'performed', findings: 'Finding', impression: 'Impression', isCritical: false, notificationDocumented: false };
  assert.equal(canVerifyReport(ready), true);
  assert.equal(canVerifyReport({ ...ready, status: 'draft' }), false);
  assert.equal(canVerifyReport({ ...ready, orderStatus: 'scheduled' }), false);
  assert.equal(canVerifyReport({ ...ready, findings: '  ' }), false);
  assert.equal(canVerifyReport({ ...ready, isCritical: true }), false);
  assert.equal(canVerifyReport({ ...ready, isCritical: true, notificationDocumented: true }), true);
});

test('order creation validates the service request relationship and rejects spoofed actor or organization fields', () => {
  const valid = { serviceRequestId: uuid, modality: 'CT', bodySite: 'Head' };
  assert.equal(createOrderSchema.safeParse(valid).success, true);
  assert.equal(createOrderSchema.safeParse({ ...valid, organizationId: uuid }).success, false);
  assert.equal(createOrderSchema.safeParse({ ...valid, userId: uuid }).success, false);
  assert.equal(createOrderSchema.safeParse({ ...valid, patientId: uuid }).success, false);
});

test('study creation/update rejects client-controlled order, patient, status, and organization links', () => {
  const valid = { imagingOrderId: uuid, accessionNumber: 'ACC-1' };
  assert.equal(createStudySchema.safeParse(valid).success, true);
  assert.equal(createStudySchema.safeParse({ ...valid, patientId: uuid }).success, false);
  assert.equal(createStudySchema.safeParse({ ...valid, organizationId: uuid }).success, false);
  assert.equal(createStudySchema.safeParse({ ...valid, status: 'reported' }).success, false);
  assert.equal(updateStudySchema.safeParse({ accessionNumber: 'ACC-2' }).success, true);
  assert.equal(updateStudySchema.safeParse({ status: 'reported' }).success, false);
});

test('report creation and update cannot spoof order, study, patient, status, actor, or organization', () => {
  const valid = { imagingStudyId: uuid, findings: 'Finding', impression: 'Impression' };
  assert.equal(createReportSchema.safeParse(valid).success, true);
  for (const field of ['imagingOrderId', 'patientId', 'organizationId', 'userId', 'status', 'verifiedAt']) {
    assert.equal(createReportSchema.safeParse({ ...valid, [field]: uuid }).success, false, `${field} should be rejected`);
  }
  assert.equal(updateReportSchema.safeParse({ findings: 'Finding' }).success, true);
  assert.equal(updateReportSchema.safeParse({ findings: 'Finding', status: 'verified' }).success, false);
  assert.equal(updateReportSchema.safeParse({ findings: 'Finding', changedByUserId: uuid }).success, false);
});

test('order cancellation permits only a reason and rejects spoofed actor/organization fields', () => {
  assert.equal(cancelOrderSchema.safeParse({ reason: 'Duplicate request' }).success, true);
  assert.equal(cancelOrderSchema.safeParse({ organizationId: uuid }).success, false);
  assert.equal(cancelOrderSchema.safeParse({ actorUserId: uuid }).success, false);
});

test('API actions use dedicated permissions and organization derived from authenticated context', async () => {
  const controller = await readFile(new URL('../src/modules/imaging-workflow/imaging-workflow.controller.ts', import.meta.url), 'utf8');
  const service = await readFile(new URL('../src/modules/imaging-workflow/imaging-workflow.service.ts', import.meta.url), 'utf8');
  assert.match(controller, /run\(req, PERMISSIONS\.IMAGING_ORDERS\.SCHEDULE/);
  assert.match(controller, /run\(req, PERMISSIONS\.IMAGING_ORDERS\.PERFORM/);
  assert.match(controller, /run\(req, PERMISSIONS\.IMAGING_REPORTS\.VERIFY/);
  assert.match(controller, /run\(req, PERMISSIONS\.IMAGING_REPORTS\.CORRECT/);
  assert.match(controller, /run\(req, PERMISSIONS\.IMAGING_REPORTS\.CRITICAL_NOTIFY/);
  assert.match(service, /WHERE u\.auth_user_id=\$1 AND u\.status='active'[\s\S]+s\.organization_id=\$2/);
  assert.match(service, /writeAuditEvent\(client,\s*\{\s*organizationId,\s*authUserId/);
});

test('production migration preserves legacy records and enforces organization, accession, UID, and multi-study integrity', async () => {
  const sql = await readFile(new URL('../database/migrations/20260928_radiology_workflow.sql', import.meta.url), 'utf8');
  assert.match(sql, /\bBEGIN;\s*SET LOCAL lock_timeout/);
  assert.match(sql, /UPDATE hms\.imaging_orders io[\s\S]+SET organization_id = p\.organization_id/);
  assert.match(sql, /SET status = 'legacy_unclassified'/);
  assert.match(sql, /imaging_studies_organization_accession_key/);
  assert.match(sql, /imaging_studies_study_instance_uid_key/);
  assert.match(sql, /imaging_reports_study_key/);
  assert.match(sql, /every study/);
  assert.match(sql, /imaging_report_versions_immutable_guard/);
  assert.match(sql, /imaging_critical_events_immutable_guard/);
  assert.doesNotMatch(sql, /\bDROP\s+(?:TABLE|COLUMN|TRIGGER|FUNCTION)\b/i);
  assert.doesNotMatch(sql, /\bDELETE\s+FROM\s+hms\.imaging_/i);
});

test('RBAC migration assigns only the exact Imaging catalog set to Hargeisa admin and never edits user roles', async () => {
  const sql = await readFile(new URL('../database/migrations/20260928_radiology_admin_rbac.sql', import.meta.url), 'utf8');
  assert.match(sql, /organization_id=target_org AND code='admin'/);
  assert.match(sql, /INSERT INTO hms\.role_permissions/);
  assert.match(sql, /ON CONFLICT \(role_id, permission_id\) DO NOTHING/);
  assert.doesNotMatch(sql, /INSERT\s+INTO\s+hms\.user_roles|UPDATE\s+hms\.user_roles|DELETE\s+FROM\s+hms\.user_roles/i);
  assert.doesNotMatch(sql, /Test Hospital B[\s\S]{0,200}role_permissions/i);
  for (const code of ['imaging_orders.schedule', 'imaging_orders.perform', 'imaging_reports.verify', 'imaging_reports.correct', 'imaging_reports.critical_notify']) assert.ok(sql.includes(code));
});
