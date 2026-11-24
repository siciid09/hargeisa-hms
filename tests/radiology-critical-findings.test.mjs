import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  criticalAcknowledgementSchema,
  criticalFindingResolutionSchema,
  criticalFollowUpAssignmentSchema,
  criticalFollowUpCompletionSchema,
} from '../src/modules/imaging-workflow/imaging-workflow.validation.ts';
import { canVerifyReport } from '../src/modules/imaging-workflow/workflow-rules.ts';
import { RadiologyApiError, readRadiologyApiResponse } from '../src/components/modules/radiology/radiology-api-response.ts';

const read = (file) => readFile(new URL(file, import.meta.url), 'utf8');
const uuid = 'a4130f5e-52c4-4874-b14a-dfd885e6356a';

test('acknowledgement requires one specific notification and an identified acknowledging person', () => {
  assert.equal(criticalAcknowledgementSchema.safeParse({ notificationEventId: uuid, recipient: 'Synthetic clinician' }).success, true);
  assert.equal(criticalAcknowledgementSchema.safeParse({ recipient: 'Synthetic clinician' }).success, false);
  assert.equal(criticalAcknowledgementSchema.safeParse({ notificationEventId: uuid, recipient: ' ' }).success, false);
});

test('follow-up assignment, completion, and resolution validate only their persisted form fields', () => {
  assert.equal(criticalFollowUpAssignmentSchema.safeParse({ dueAt: null }).success, true);
  assert.equal(criticalFollowUpAssignmentSchema.safeParse({ dueAt: 'not-a-date' }).success, false);
  assert.equal(criticalFollowUpCompletionSchema.safeParse({ note: 'Follow-up documented.' }).success, true);
  assert.equal(criticalFollowUpCompletionSchema.safeParse({ note: ' ' }).success, false);
  assert.equal(criticalFindingResolutionSchema.safeParse({ note: 'Resolution explicitly documented.' }).success, true);
  assert.equal(criticalFindingResolutionSchema.safeParse({ note: '' }).success, false);
});

test('verification remains separate from acknowledgement, follow-up completion, and resolution', () => {
  const ready = { status: 'preliminary', orderStatus: 'completed', findings: 'Synthetic finding', impression: 'Synthetic impression', isCritical: true, notificationDocumented: true };
  assert.equal(canVerifyReport(ready), true, 'the established server rule requires notification, not acknowledgement or resolution');
  assert.equal(canVerifyReport({ ...ready, notificationDocumented: false }), false);
});

test('critical acknowledgement is tied to its notification, idempotent for one recipient, and preserves recorder identity', async () => {
  const service = await read('../src/modules/imaging-workflow/imaging-workflow.service.ts');
  const migration = await read('../database/migrations/20261016_imaging_critical_follow_up.sql');
  assert.match(service, /event_type='notification_documented'/);
  assert.match(service, /data\.notificationEventId/);
  assert.match(service, /ON CONFLICT DO NOTHING RETURNING \*/);
  assert.match(service, /if\(prior\) return[\s\S]+duplicate:true/);
  assert.match(service, /recorded_by_user_id\)\s*VALUES/);
  assert.match(service, /recordedByUserId:appUserId/);
  assert.match(service, /notificationEventId:row\.notification_event_id/);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS imaging_critical_events_ack_recipient_uidx[\s\S]+lower\(btrim\(recipient\)\)/);
  assert.match(migration, /notification_event_id, organization_id, imaging_report_id/);
  assert.doesNotMatch(migration, /DELETE\s+FROM\s+hms\.imaging_critical_events/i);
});

test('critical follow-up has independent persisted states and report correction reopens it', async () => {
  const service = await read('../src/modules/imaging-workflow/imaging-workflow.service.ts');
  const migration = await read('../database/migrations/20261016_imaging_critical_follow_up.sql');
  const controller = await read('../src/modules/imaging-workflow/imaging-workflow.controller.ts');
  assert.match(migration, /follow_up_status IN \('required','assigned','completed'\)/);
  assert.match(migration, /resolved_at timestamptz/);
  assert.match(migration, /WHERE is_critical=true AND status <> 'cancelled'/);
  assert.match(service, /RADIOLOGY_CRITICAL_FOLLOW_UP_COMPLETED/);
  assert.match(service, /RADIOLOGY_CRITICAL_FINDING_RESOLVED/);
  assert.match(service, /RADIOLOGY_CRITICAL_FOLLOW_UP_REOPENED/);
  const verify = service.slice(service.indexOf('export async function verifyImagingReport'), service.indexOf('export async function correctImagingReport'));
  assert.doesNotMatch(verify, /imaging_critical_followups|resolved_at/);
  assert.match(controller, /PERMISSIONS\.IMAGING_REPORTS\.FOLLOW_UP[\s\S]+assignCriticalFollowUpToSelf/);
  assert.match(controller, /PERMISSIONS\.IMAGING_REPORTS\.FOLLOW_UP[\s\S]+completeCriticalFollowUp/);
  assert.match(controller, /PERMISSIONS\.IMAGING_REPORTS\.FOLLOW_UP[\s\S]+documentCriticalFindingResolution/);
  assert.doesNotMatch(migration, /INSERT\s+INTO\s+hms\.(?:role_permissions|user_roles)|UPDATE\s+hms\.user_roles/i);
});

test('database constraints reject NULL or whitespace-only completion and resolution notes', async () => {
  const migration = await read('../database/migrations/20261016_imaging_critical_follow_up.sql');
  assert.match(migration, /CONSTRAINT imaging_critical_followups_completion_check CHECK \([\s\S]*?completion_note IS NOT NULL AND length\(btrim\(completion_note\)\) >= 2/);
  assert.match(migration, /CONSTRAINT imaging_critical_followups_resolution_check CHECK \([\s\S]*?resolution_note IS NOT NULL AND length\(btrim\(resolution_note\)\) >= 2/);
});

test('Radiology API validation details are safe, field-addressable, and non-JSON errors stay useful', async () => {
  const response = new Response(JSON.stringify({ success: false, error: { message: 'Invalid critical acknowledgement.', details: { fieldErrors: { recipient: ['Enter a recipient.'] } } } }), { status: 400, headers: { 'content-type': 'application/json' } });
  await assert.rejects(readRadiologyApiResponse(response), (error) => error instanceof RadiologyApiError && error.fieldErrors.recipient[0] === 'Enter a recipient.');
  await assert.rejects(readRadiologyApiResponse(new Response('<html>failed</html>', { status: 404, headers: { 'content-type': 'text/html' } })), /Radiology endpoint or order was not found/);
});

test('Radiology forms explain blockers, retain controlled values, focus fields, and suppress duplicate clicks while busy', async () => {
  const workspace = await read('../src/components/modules/radiology/radiology-workspace.tsx');
  // 2026-11-24: one-step order form; each missing field says what to do, next to the field.
  const newOrder = await read('../src/components/modules/radiology/radiology-new-order.tsx');
  assert.match(newOrder, /Type at least 3 letters of the name, phone or MRN/);
  assert.match(newOrder, /aria-invalid=/);
  assert.match(newOrder, /Choose the study\./);
  assert.match(workspace, /document\.getElementById\([^)]*\)\?\.focus\(\)/);
  assert.match(workspace, /aria-invalid=/);
  assert.match(workspace, /A study can be registered after an order is performed/);
  assert.match(workspace, /verificationBlockers/);
  assert.match(workspace, /disabled=\{busy/);
  assert.match(workspace, /The system does not send messages for you/);
});
