import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  assertIcuStayTransition,
  canTransitionIcuStay,
  hashIcuRequest,
  isTerminalIcuStay,
  matchesIcuTransferDestination,
} from '../src/modules/icu-workflow/icu-workflow.rules.ts';
import {
  createAssessmentSchema,
  updateAssessmentDraftSchema,
  createMonitoringSchema,
  createFluidSchema,
  createRoundSchema,
  createClinicalEventSchema,
  createHandoverSchema,
  createVentilatorSchema,
  createVentilatorSettingSchema,
  createVentilatorEventSchema,
  idempotencyKeySchema,
  stayActionSchema,
} from '../src/modules/icu-workflow/icu-workflow.validation.ts';
import { searchIcuAdmissionsSchema } from '../src/modules/icu-admissions/icu-admission.validation.ts';
import { searchIcuBedsSchema } from '../src/modules/icu-beds/icu-bed.validation.ts';
import { searchIcuMonitoringSchema } from '../src/modules/icu-monitoring/icu-monitoring.validation.ts';
import { searchIcuCareSchema } from '../src/modules/icu-care/icu-care.validation.ts';
import { mapIcuBedSearchRowToDomain } from '../src/modules/icu-beds/icu-bed.mapper.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('ICU lifecycle accepts only the approved transitions and keeps terminal states closed', () => {
  const allowed = [
    ['planned', 'awaiting_admission'], ['planned', 'cancelled'],
    ['awaiting_admission', 'admitted'], ['awaiting_admission', 'cancelled'],
    ['admitted', 'active'], ['admitted', 'cancelled'],
    ['active', 'discharge_pending'], ['active', 'transferred'], ['active', 'deceased'],
    ['discharge_pending', 'active'], ['discharge_pending', 'transferred'],
    ['discharge_pending', 'discharged'], ['discharge_pending', 'deceased'],
  ];
  for (const [from, to] of allowed) {
    assert.equal(canTransitionIcuStay(from, to), true, `${from} -> ${to}`);
    assert.doesNotThrow(() => assertIcuStayTransition(from, to));
  }
  for (const terminal of ['transferred', 'discharged', 'deceased', 'cancelled']) {
    assert.equal(isTerminalIcuStay(terminal), true);
    for (const target of ['planned', 'awaiting_admission', 'admitted', 'active', 'discharge_pending']) {
      assert.equal(canTransitionIcuStay(terminal, target), false, `${terminal} -> ${target}`);
      assert.throws(() => assertIcuStayTransition(terminal, target), /Invalid ICU stay lifecycle transition/);
    }
  }
  assert.equal(isTerminalIcuStay('active'), false);
});

test('ICU discharge, summary, and linked transfer actions enforce their existing contracts', async () => {
  const [controller, service, validation, api, workspace, migration, integration] = await Promise.all([
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.controller.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.service.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.validation.ts'), 'utf8'),
    readFile(path.join(root, 'src/components/modules/icu/icu-api.ts'), 'utf8'),
    readFile(path.join(root, 'src/components/modules/icu/icu-workspace.tsx'), 'utf8'),
    readFile(path.join(root, 'database/migrations/20261002_icu_critical_care_integrity.sql'), 'utf8'),
    readFile(path.join(root, 'tests/icu-workflow-database.integration.test.mjs'), 'utf8'),
  ]);
  const at = '2026-10-03T12:30:00.000Z';
  assert.deepEqual(stayActionSchema.parse({ action: 'request-discharge', expectedVersion: 2 }), { action: 'request-discharge', expectedVersion: 2 });
  assert.equal(stayActionSchema.safeParse({ action: 'request-discharge' }).success, false);
  assert.equal(stayActionSchema.safeParse({ action: 'discharge', expectedVersion: 2, at, reason: 'stable', destination: 'ward' }).success, true);
  assert.equal(stayActionSchema.safeParse({ action: 'discharge', at, reason: 'stable', destination: 'ward' }).success, false);
  assert.equal(stayActionSchema.safeParse({ action: 'transfer-out', expectedVersion: 2, at, reason: 'transfer', destination: 'facility-id', transferId: 'not-a-uuid' }).success, false);

  const transfer = { toFacilityId: 'facility-id', toDepartmentId: 'department-id', toLocationId: null, toBedId: 'bed-id', externalDestinationName: null };
  assert.equal(matchesIcuTransferDestination(' bed-id ', transfer), true);
  assert.equal(matchesIcuTransferDestination('other-destination', transfer), false);
  assert.equal(matchesIcuTransferDestination('North Clinic', { ...transfer, toFacilityId: null, toDepartmentId: null, toBedId: null, externalDestinationName: 'North Clinic' }), true);

  const actionService = service.match(/export async function actOnIcuStay[\s\S]*?\n}\n\nasync function insertDischargeSummary/)?.[0] ?? '';
  assert.match(actionService, /if \('expectedVersion' in action && action\.expectedVersion !== stay\.version\) throw new ConflictError/);
  assert.match(actionService, /'request-discharge': 'discharge_pending'/);
  assert.match(actionService, /discharge: 'discharged'/);
  assert.match(actionService, /linkedTransfer\.status !== 'completed'[\s\S]*Complete the linked shared patient transfer/);
  assert.match(actionService, /pt\.admission_id IS NOT DISTINCT FROM \$6::uuid/);
  assert.match(actionService, /FOR UPDATE OF pt/);
  assert.match(actionService, /matchesIcuTransferDestination\(action\.destination/);
  assert.match(actionService, /UPDATE hms\.icu_bed_assignments SET released_at=/);
  assert.match(actionService, /UPDATE hms\.ventilator_assignments SET released_at=/);
  assert.match(actionService, /UPDATE hms\.icu_stay_staff_assignments SET ends_at=/);
  assert.match(actionService, /discharge_datetime=\$3::timestamptz,[\s\S]*version=version\+1/);
  assert.doesNotMatch(actionService, /UPDATE hms\.admissions/);
  assert.match(actionService, /icu\.discharge_summary\.created/);
  assert.match(service, /if \(action\.replay\) return action\.replay/);
  assert.match(service, /recordType === 'discharge-summaries'[\s\S]*\['discharge_pending', 'discharged'\]/);
  assert.match(service, /An ICU discharge summary already exists for this stay/);
  assert.match(service, /mutate\(scope, key, `icu\.record\.\$\{recordType\}\.create`/);
  assert.match(validation, /summary: createDischargeSummarySchema\.optional\(\)/);

  const actionHandler = controller.match(/export async function actOnIcuStayHandler[\s\S]*?\n}/)?.[0] ?? '';
  assert.match(actionHandler, /getAuthContext\(req\)[\s\S]*getIcuStayFacilityId\(scope\(auth\), stayId\)[\s\S]*requirePermission\(req, PERMISSIONS\.ICU_ADMISSIONS\.UPDATE, \{ facilityId \}\)/);
  const recordsHandler = controller.match(/export async function icuStayRecordsHandler[\s\S]*?\n}/)?.[0] ?? '';
  assert.match(recordsHandler, /getAuthContext\(req\)[\s\S]*getIcuStayFacilityId\(scope\(actorAuth\), stayId\)/);
  assert.match(recordsHandler, /requirePermission\(req, permission\.READ, \{ facilityId \}\)[\s\S]*listIcuStayRecords/);
  assert.match(recordsHandler, /requirePermission\(req, permission\.CREATE, \{ facilityId \}\)[\s\S]*createIcuStayRecord/);
  assert.match(api, /getIcuStayDischargeSummaries[\s\S]*records\/discharge-summaries/);
  assert.match(api, /createIcuDischargeSummary[\s\S]*clinicalMutation[\s\S]*records\/discharge-summaries/);
  assert.match(api, /normalizeIcuDischargeSummary[\s\S]*preparedBy: text\(field\(row, 'prepared_by', 'preparedBy'\)\)/);
  assert.match(workspace, /id: 'Transfer \/ Discharge' as const/);
  assert.match(workspace, /Request discharge/);
  assert.match(workspace, /Complete ICU discharge/);
  assert.match(workspace, /[Cc]ompleted shared patient transfer/);
  assert.match(workspace, /hospital admission remains separate|hospital admission\./i);
  assert.match(workspace, /getIcuStayDischargeSummaries/);
  assert.match(workspace, /createIcuDischargeSummary/);
  assert.match(workspace, /Death completion is unavailable/);
  assert.match(workspace, /Theatre transfer is unavailable/);
  assert.doesNotMatch(workspace, /action: 'death'/);
  assert.match(migration, /icu_discharge_summaries_append_only_guard/);
  assert.match(integration, /INSERT INTO hms\.icu_discharge_summaries[\s\S]*UPDATE hms\.icu_discharge_summaries SET admission_summary='edited'[\s\S]*rejectsInSavepoint/);
});

test('planned stays can request awaiting admission through the authenticated versioned action', async () => {
  const [controller, service, validation, workspace] = await Promise.all([
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.controller.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.service.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.validation.ts'), 'utf8'),
    readFile(path.join(root, 'src/components/modules/icu/icu-workspace.tsx'), 'utf8'),
  ]);

  assert.deepEqual(stayActionSchema.parse({ action: 'await-admission', expectedVersion: 1 }), {
    action: 'await-admission', expectedVersion: 1,
  });
  assert.equal(stayActionSchema.safeParse({ action: 'await-admission' }).success, false);
  assert.equal(stayActionSchema.safeParse({ action: 'await-admission', expectedVersion: 0 }).success, false);
  assert.match(validation, /action: z\.literal\('await-admission'\), expectedVersion: z\.number\(\)\.int\(\)\.positive\(\)/);
  assert.equal(canTransitionIcuStay('planned', 'awaiting_admission'), true);
  assert.equal(canTransitionIcuStay('awaiting_admission', 'awaiting_admission'), false);

  const handler = controller.match(/export async function actOnIcuStayHandler[\s\S]*?\n}/)?.[0] ?? '';
  assert.match(handler, /getAuthContext\(req\)[\s\S]*getIcuStayFacilityId\(scope\(auth\), stayId\)[\s\S]*requirePermission\(req, PERMISSIONS\.ICU_ADMISSIONS\.UPDATE, \{ facilityId \}\)/);
  assert.ok(handler.indexOf('requirePermission') < handler.indexOf('actOnIcuStay('));
  assert.match(service, /WHERE u\.auth_user_id = \$1::uuid[\s\S]*?\[scope\.authUserId, scope\.organizationId\]/);
  assert.match(service, /'await-admission': 'awaiting_admission'/);
  assert.match(service, /action\.action === 'await-admission' && stay\.status !== 'planned'[\s\S]*?throw new ConflictError/);
  assert.match(service, /if \('expectedVersion' in action && action\.expectedVersion !== stay\.version\) throw new ConflictError/);
  assert.match(service, /if \(target === 'admitted' && !admissionId\) throw new ValidationError/);

  const genericTransition = service.match(/else \{\s*await client\.query\(`UPDATE hms\.icu_stays SET status=\$2,version=version\+1,updated_at=now\(\) WHERE id=\$1::uuid`, \[stay\.id, target\]\);\s*\}/)?.[0] ?? '';
  assert.ok(genericTransition, 'the action uses the common single-version lifecycle update');
  assert.equal((genericTransition.match(/version=version\+1/g) ?? []).length, 1);
  assert.match(service, /return outcome\(current, 'icu_stay', current\.patient_id, current\.encounter_id\)/);

  const mutate = service.match(/async function mutate\([\s\S]*?\n}/)?.[0] ?? '';
  const beginAction = service.match(/async function beginAction\([\s\S]*?\n}/)?.[0] ?? '';
  assert.match(mutate, /return transaction\(async \(client\) =>/);
  assert.match(service, /mutate\(scope, key, `icu\.stay\.\$\{action\.action\}`/);
  assert.ok(mutate.indexOf('beginAction(') < mutate.indexOf('const prepared = await prepare('));
  assert.match(mutate, /if \(action\.replay\) return action\.replay/);
  assert.match(beginAction, /actor_user_id/);
  assert.match(beginAction, /\[scope\.organizationId, actor\.userId, operation, key\]/);
  assert.match(mutate, /await writeAuditEvent\(client,[\s\S]*?authUserId: scope\.authUserId/);
  assert.match(service, /WHERE s\.id = \$1::uuid AND f\.organization_id = \$2::uuid/);
  assert.match(workspace, /action: 'await-admission', label: 'Move to awaiting admission'/);
});

test('ICU idempotency hashes canonical JSON and distinguishes changed requests', () => {
  assert.equal(hashIcuRequest({ stayId: 'a', action: { status: 'active', version: 2 } }), hashIcuRequest({ action: { version: 2, status: 'active' }, stayId: 'a' }));
  assert.notEqual(hashIcuRequest({ stayId: 'a', expectedVersion: 2 }), hashIcuRequest({ stayId: 'a', expectedVersion: 3 }));
  assert.equal(idempotencyKeySchema.safeParse('icu-admit:retry-01').success, true);
  assert.equal(idempotencyKeySchema.safeParse('short').success, false);
});

test('ICU record validation strips client actor fields and requires linked correction reasons', () => {
  const monitoring = createMonitoringSchema.parse({ recordedBy: '00000000-0000-4000-8000-000000000001', heartRate: 90 });
  assert.equal('recordedBy' in monitoring, false);
  const assessment = createAssessmentSchema.parse({ assessedBy: '00000000-0000-4000-8000-000000000001', assessmentSummary: 'stable' });
  assert.equal('assessedBy' in assessment, false);
  assert.equal(createMonitoringSchema.safeParse({ supersedesId: '00000000-0000-4000-8000-000000000002' }).success, false);
  assert.equal(createAssessmentSchema.safeParse({ supersedesId: '00000000-0000-4000-8000-000000000002', correctionReason: 'Corrected value' }).success, true);
  assert.equal(createFluidSchema.safeParse({ recordType: 'output', amount: -1 }).success, false);
});

test('dedicated ICU assessment PATCH updates drafts only with scoped permission, audit, and idempotency', async () => {
  const [controller, service, route] = await Promise.all([
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.controller.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.service.ts'), 'utf8'),
    readFile(path.join(root, 'src/app/api/v1/icu-stays/[icuStayId]/records/assessments/[assessmentId]/route.ts'), 'utf8'),
  ]);
  const handler = controller.match(/export async function updateIcuAssessmentDraftHandler[\s\S]*?\n}/)?.[0] ?? '';
  const updater = service.match(/export async function updateIcuAssessmentDraft[\s\S]*?\n}/)?.[0] ?? '';
  const mutate = service.match(/async function mutate\([\s\S]*?\n}/)?.[0] ?? '';
  const beginAction = service.match(/async function beginAction\([\s\S]*?\n}/)?.[0] ?? '';

  assert.match(route, /export async function PATCH[\s\S]*updateIcuAssessmentDraftHandler/);
  assert.match(handler, /getAuthContext\(req\)/);
  assert.match(handler, /getIcuStayFacilityId\(scope\(auth\), stayId\)/);
  assert.match(handler, /requirePermission\(req, PERMISSIONS\.ICU_CARE\.UPDATE, \{ facilityId \}\)/);
  assert.ok(handler.indexOf('requirePermission') < handler.indexOf('updateIcuAssessmentDraft('));
  assert.match(service, /WHERE s\.id = \$1::uuid AND f\.organization_id = \$2::uuid/);
  assert.match(updater, /getStayInTransaction\(client, scope, stayId, true\)/);
  assert.match(updater, /WHERE id = \$1::uuid AND icu_stay_id = \$2::uuid[\s\S]*FOR UPDATE/);
  assert.match(updater, /if \(assessment\.rows\[0\]\.assessment_status !== 'draft'\)[\s\S]*throw new ConflictError/);
  assert.match(updater, /AND assessment_status = 'draft'/);
  assert.match(updater, /recordColumns\.assessments\.fields\[field\]/);
  assert.match(updater, /field === 'supersedesId' \|\| field === 'correctionReason'/);
  assert.doesNotMatch(updater, /assessed_by|finalized_by|finalized_at|version\s*=|updated_at/);
  assert.match(updater, /'icu\.assessment\.draft\.update', false, \{ icuStayId: stayId, assessmentId \}\)/);
  assert.match(mutate, /return transaction\(async \(client\) =>/);
  assert.ok(mutate.indexOf('beginAction(') < mutate.indexOf('const prepared = await prepare('));
  assert.match(mutate, /if \(action\.replay\) return action\.replay/);
  assert.match(beginAction, /action\.request_hash\.trim\(\) !== hash/);
  assert.match(mutate, /await writeAuditEvent\(client,[\s\S]*?authUserId: scope\.authUserId/);
  assert.match(mutate, /newValues: \{ \.\.\.auditValues,[\s\S]*status: result\.status/);

  const update = updateAssessmentDraftSchema.parse({ assessmentSummary: 'Stable', clinicalPlan: 'Continue support' });
  assert.deepEqual(update, { assessmentSummary: 'Stable', clinicalPlan: 'Continue support' });
  assert.equal(updateAssessmentDraftSchema.safeParse({}).success, false);
  assert.equal(updateAssessmentDraftSchema.safeParse({ assessedBy: '00000000-0000-4000-8000-000000000001', assessmentSummary: 'Stable' }).success, true);
  assert.equal('assessedBy' in updateAssessmentDraftSchema.parse({ assessedBy: '00000000-0000-4000-8000-000000000001', assessmentSummary: 'Stable' }), false);
  assert.equal(updateAssessmentDraftSchema.safeParse({ supersedesId: '00000000-0000-4000-8000-000000000001', correctionReason: 'correction' }).success, false);
  assert.equal(updateAssessmentDraftSchema.safeParse({ assessmentDatetime: null }).success, false);

  assert.match(service, /icu\.assessment\.finalize[\s\S]*?assessment_status='finalized'/);
  assert.match(service, /Only a finalized ICU assessment can be corrected\./);
  assert.match(service, /supersedes_id,correction_reason\)[\s\S]*VALUES[\s\S]*'draft'/);
});

test('ICU monitoring and assessment UI uses dedicated contracts and permission-gated immutable workflows', async () => {
  const [api, workspace] = await Promise.all([
    readFile(path.join(root, 'src/components/modules/icu/icu-api.ts'), 'utf8'),
    readFile(path.join(root, 'src/components/modules/icu/icu-workspace.tsx'), 'utf8'),
  ]);
  assert.match(api, /\/records\/monitoring/);
  assert.match(api, /\/records\/assessments/);
  assert.match(api, /async function clinicalMutation[\s\S]*idempotencyKey = globalThis\.crypto\.randomUUID\(\)/);
  assert.match(api, /headers: \{ 'Idempotency-Key': idempotencyKey \}/);
  assert.match(api, /clinicalMutation\(token,[\s\S]*'POST', body\)/);
  assert.match(api, /clinicalMutation\(token,[\s\S]*'PATCH', body\)/);
  assert.match(api, /\/assessments\/\$\{encodeURIComponent\(assessmentId\)\}\/finalize/);
  assert.match(workspace, /permissions\.has\('icu_monitoring\.read'\)/);
  assert.match(workspace, /permissions\.has\('icu_monitoring\.create'\)/);
  assert.match(workspace, /permissions\.has\('icu_care\.read'\)/);
  assert.match(workspace, /permissions\.has\('icu_care\.create'\)/);
  assert.match(workspace, /permissions\.has\('icu_care\.update'\)/);
  assert.match(workspace, /assessment\.assessmentStatus === 'draft' && canUpdate/);
  assert.match(workspace, /assessment\.assessmentStatus === 'finalized' && canCreate/);
  assert.match(workspace, /supersedesId = correctionSource\.id/);
  assert.match(workspace, /correctionReason = formText\(data, 'correctionReason'\)/);
  assert.match(workspace, /error\.status === 409[\s\S]*setReloadKey/);
  assert.doesNotMatch(`${api}${workspace}`, /\/api\/v1\/icu-care/);
  assert.match(api, /recordedAt: text\(field\(row, 'recorded_at', 'recordedAt'\)\)/);
  assert.match(api, /oxygenUnit: text\(field\(row, 'oxygen_unit', 'oxygenUnit'\)\)/);
  assert.match(api, /assessmentStatus: text\(field\(row, 'assessment_status', 'assessmentStatus'\)\)/);
  assert.match(api, /finalizedAt: text\(field\(row, 'finalized_at', 'finalizedAt'\)\)/);
  assert.match(api, /airwayStatus: text\(field\(row, 'airway_status', 'airwayStatus'\)\)/);
});

test('existing ICU APIs route to the dedicated workflow and do not write generic ICU wrappers', async () => {
  const [admissions, beds, monitoring, care, service] = await Promise.all([
    readFile(path.join(root, 'src/modules/icu-admissions/icu-admission.controller.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-beds/icu-bed.controller.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-monitoring/icu-monitoring.controller.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-care/icu-care.controller.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.service.ts'), 'utf8'),
  ]);
  assert.match(admissions, /createIcuAdmissionCompatibility/);
  assert.match(beds, /createIcuBed\(/);
  assert.match(monitoring, /createLegacyMonitoringRecord/);
  assert.match(care, /createLegacyAssessment/);
  assert.doesNotMatch(`${admissions}${beds}${monitoring}${care}`, /hms\.(observations|care_plans)/);
  for (const table of [
    'icu_units', 'icu_beds', 'icu_stays', 'icu_bed_assignments', 'icu_monitoring_records', 'icu_assessments',
    'icu_fluid_records', 'icu_rounds', 'icu_clinical_events', 'icu_handovers', 'icu_discharge_summaries',
    'ventilators', 'ventilator_assignments', 'ventilator_settings', 'ventilator_events',
    'icu_stay_staff_assignments', 'icu_action_requests',
  ]) assert.match(service, new RegExp(`['\".]${table}`), `${table} is handled by the dedicated ICU service`);
  assert.match(service, /writeAuditEvent/);
  assert.match(service, /authUserId/);
  assert.match(service, /f\.organization_id=\$[0-9]+::uuid/);
});

test('legacy ICU PATCH routes retain permissions and use compatible partial-update services', async () => {
  const [admissions, beds, monitoring, care, service] = await Promise.all([
    readFile(path.join(root, 'src/modules/icu-admissions/icu-admission.controller.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-beds/icu-bed.controller.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-monitoring/icu-monitoring.controller.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-care/icu-care.controller.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.service.ts'), 'utf8'),
  ]);
  const monitoringPatch = monitoring.match(/export async function updateIcuMonitoringHandler[\s\S]*?\n}/)?.[0] ?? '';
  const carePatch = care.match(/export async function updateIcuCareHandler[\s\S]*?\n}/)?.[0] ?? '';
  assert.match(monitoringPatch, /requirePermission\(req, PERMISSIONS\.ICU_MONITORING\.UPDATE\)/);
  assert.ok(monitoringPatch.indexOf('requirePermission') < monitoringPatch.indexOf('updateLegacyMonitoringRecord'));
  assert.match(carePatch, /requirePermission\(req, PERMISSIONS\.ICU_CARE\.UPDATE\)/);
  assert.ok(carePatch.indexOf('requirePermission') < carePatch.indexOf('updateLegacyAssessment'));
  assert.match(admissions, /updateIcuAdmissionCompatibility/);
  assert.match(beds, /updateIcuBed\(/);
  assert.match(monitoringPatch, /updateLegacyMonitoringRecord/);
  assert.match(carePatch, /updateLegacyAssessment/);
  assert.match(beds, /updateBedCompatibilitySchema\.safeParse/);
  assert.match(service, /assessment_status === 'draft'[\s\S]*?UPDATE hms\.icu_assessments/);
});

test('ICU bed assignment checks physical availability and ICU stay mutations enforce versions', async () => {
  const [service, validation] = await Promise.all([
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.service.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.validation.ts'), 'utf8'),
  ]);
  const assignBed = service.match(/async function assignBedInTransaction[\s\S]*?\n}/)?.[0] ?? '';
  assert.match(assignBed, /b\.active AS physical_active/);
  assert.match(assignBed, /b\.operational_status/);
  assert.match(assignBed, /ib\.is_active/);
  assert.match(assignBed, /FOR UPDATE OF ib,b/);
  assert.match(assignBed, /physical_active \|\| bed\.rows\[0\]\.operational_status !== 'available'/);
  assert.match(service, /action\.expectedVersion !== stay\.version/);
  assert.match(validation, /action: z\.literal\('(assign|release)-ventilator'\), expectedVersion: z\.number\(\)\.int\(\)\.positive\(\)/);
  assert.match(validation, /action: z\.literal\('(assign|release)-staff'\), expectedVersion: z\.number\(\)\.int\(\)\.positive\(\)/);
  const staffActions = service.match(/if \(action\.action === 'assign-staff'\)[\s\S]*?if \(action\.action === 'assign-ventilator'\)/)?.[0] ?? '';
  const ventilatorActions = service.match(/if \(action\.action === 'assign-ventilator'\)[\s\S]*?const nextStatus:/)?.[0] ?? '';
  assert.equal((staffActions.match(/UPDATE hms\.icu_stays SET version=version\+1/g) ?? []).length, 2);
  assert.equal((ventilatorActions.match(/UPDATE hms\.icu_stays SET version=version\+1/g) ?? []).length, 2);
});

test('ICU idempotency replays before preparation and rejects conflicting request hashes', async () => {
  const service = await readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.service.ts'), 'utf8');
  const mutate = service.match(/async function mutate\([\s\S]*?\n}/)?.[0] ?? '';
  const beginAction = service.match(/async function beginAction\([\s\S]*?\n}/)?.[0] ?? '';
  assert.ok(mutate.indexOf('beginAction(') < mutate.indexOf('const prepared = await prepare('));
  assert.match(mutate, /if \(action\.replay\) return action\.replay/);
  assert.match(beginAction, /action\.request_hash\.trim\(\) !== hash/);
  assert.match(beginAction, /action\.status !== 'completed'/);
  assert.match(mutate, /key\?\.trim\(\) \|\| !allowMissingIdempotency/);
  assert.match(service, /'icu\.legacy\.monitoring\.create', true/);
  assert.match(service, /'icu\.legacy\.care\.create', true/);
});

test('legacy ICU response mappers, filters, bed fields, and query validation remain wired', async () => {
  const [service, bedController] = await Promise.all([
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.service.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-beds/icu-bed.controller.ts'), 'utf8'),
  ]);
  assert.match(service, /searchLegacyIcuAdmissions[\s\S]*admission_number[\s\S]*admission_type/);
  assert.match(service, /searchLegacyIcuMonitoring[\s\S]*monitoringType[\s\S]*vitalSignType[\s\S]*alertLevel/);
  assert.match(service, /searchLegacyIcuCare[\s\S]*careType[\s\S]*careLevel[\s\S]*bedAssignmentId/);
  assert.match(service, /mapIcuAdmissionRowToDomain/);
  assert.match(service, /mapIcuBedRowToDomain/);
  assert.match(service, /mapIcuMonitoringRowToDomain/);
  assert.match(service, /mapIcuCareRowToDomain/);
  assert.match(service, /operationalStatus/);
  assert.match(service, /metadata/);
  assert.match(service, /ib\.is_active=\$9/);
  assert.match(bedController, /parsed\.data\.active[\s\S]*isActive/);
  assert.match(service, /'icu\.legacy\.monitoring\.update', true/);
  assert.match(service, /'icu\.legacy\.care\.update', true/);

  const uuid = '00000000-0000-4000-8000-000000000001';
  assert.equal(searchIcuAdmissionsSchema.safeParse({ patientId: 'bad-uuid' }).success, false);
  assert.equal(searchIcuBedsSchema.safeParse({ facilityId: 'bad-uuid' }).success, false);
  assert.equal(searchIcuMonitoringSchema.safeParse({ encounterId: 'bad-uuid' }).success, false);
  assert.equal(searchIcuCareSchema.safeParse({ bedAssignmentId: 'bad-uuid' }).success, false);
  assert.equal(searchIcuAdmissionsSchema.safeParse({ admissionNumber: 'ICU-1', admissionType: 'emergency' }).success, true);
  assert.equal(searchIcuMonitoringSchema.safeParse({ monitoringType: 'vital', vitalSignType: 'heart rate', alertLevel: 'high' }).success, true);
  assert.equal(searchIcuCareSchema.safeParse({ icuAdmissionId: uuid, bedAssignmentId: uuid, careType: 'plan', careLevel: 'critical' }).success, true);
});

test('ICU bed GET projects canonical overlay and physical fields while retaining legacy aliases', async () => {
  const [service, controller] = await Promise.all([
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.service.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-beds/icu-bed.controller.ts'), 'utf8'),
  ]);
  const bedSearch = service.match(/export async function searchIcuBedsLegacy[\s\S]*?\n}\n\nexport async function getIcuBed/)?.[0] ?? '';

  assert.match(controller, /requirePermission\(req, PERMISSIONS\.ICU_BEDS\.READ, \{ facilityId \}\)/);
  assert.match(controller, /searchIcuBedsLegacy\(scope\(auth\), filters\)/);
  for (const field of [
    'ib.icu_unit_id', 'ib.bed_id', 'ib.bed_number', 'ib.bed_type', 'ib.monitoring_level', 'ib.status', 'ib.is_active',
    'ib.has_cardiac_monitor', 'ib.has_ventilator', 'ib.has_oxygen', 'ib.has_suction', 'b.operational_status',
    'b.active AS physical_active', 'b.ward_id', 'b.room_id', 'b.location_id',
  ]) assert.ok(bedSearch.includes(field), `GET query selects ${field}`);
  assert.match(bedSearch, /f\.organization_id=\$1::uuid/);
  assert.match(bedSearch, /\$2::uuid IS NULL OR u\.facility_id=\$2::uuid/);
  assert.match(bedSearch, /ORDER BY ib\.bed_number,ib\.id LIMIT \$10 OFFSET \$11/);
  assert.match(bedSearch, /result\.rows\.map\(mapIcuBedSearchRowToDomain\)/);

  const result = mapIcuBedSearchRowToDomain({
    id: 'overlay-id', icu_unit_id: 'unit-id', bed_id: 'physical-id', bed_number: 'ICU-01', bed_type: 'intensive',
    monitoring_level: 'continuous', status: 'occupied', is_active: true, operational_status: 'available', physical_active: true,
    ward_id: 'ward-id', room_id: 'room-id', location_id: 'location-id', has_cardiac_monitor: true, has_ventilator: false,
    has_oxygen: true, has_suction: false, physical_metadata: { source: 'legacy' },
  });
  assert.deepEqual(result, {
    id: 'overlay-id', icuUnitId: 'unit-id', bedId: 'physical-id', bedNumber: 'ICU-01', bedType: 'intensive',
    monitoringLevel: 'continuous', status: 'occupied', isActive: true, operationalStatus: 'available', physicalActive: true,
    wardId: 'ward-id', roomId: 'room-id', locationId: 'location-id', hasCardiacMonitor: true, hasVentilator: false,
    hasOxygen: true, hasSuction: false, active: true, metadata: { source: 'legacy' },
  });
});

test('ICU fluids UI uses the dedicated append-only contract and exact-unit summaries', async () => {
  const [api, workspace, controller, service, validation, route, nursing] = await Promise.all([
    readFile(path.join(root, 'src/components/modules/icu/icu-api.ts'), 'utf8'),
    readFile(path.join(root, 'src/components/modules/icu/icu-workspace.tsx'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.controller.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.service.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.validation.ts'), 'utf8'),
    readFile(path.join(root, 'src/app/api/v1/icu-stays/[icuStayId]/records/[recordType]/route.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/nursing/nursing-ledger.service.ts'), 'utf8'),
  ]);

  assert.match(api, /getIcuStayFluidRecords[\s\S]*\/records\/fluids/);
  assert.match(api, /createIcuFluidRecord[\s\S]*clinicalMutation[\s\S]*\/records\/fluids/);
  assert.match(api, /headers: \{ 'Idempotency-Key': (?:globalThis\.crypto\.randomUUID\(\)|idempotencyKey) \}/);
  assert.match(api, /normalizeIcuFluidRecord[\s\S]*recordDatetime: text\(field\(row, 'record_datetime', 'recordDatetime'\)\)/);
  assert.match(api, /recordType: text\(field\(row, 'record_type', 'recordType'\)\)/);
  assert.match(api, /amount: number\(field\(row, 'amount', 'amount'\)\)/);
  assert.match(api, /unit: text\(field\(row, 'unit', 'unit'\)\)/);
  assert.match(api, /recordedBy: text\(field\(row, 'recorded_by', 'recordedBy'\)\)/);
  assert.match(api, /supersedesId: text\(field\(row, 'supersedes_id', 'supersedesId'\)\)/);
  assert.match(route, /icuStayRecordsHandler\(req, icuStayId, recordType\)/);
  assert.match(controller, /type === 'monitoring'[\s\S]*PERMISSIONS\.ICU_CARE/);
  assert.match(controller, /requirePermission\(req, permission\.READ, \{ facilityId \}\)/);
  assert.match(controller, /requirePermission\(req, permission\.CREATE, \{ facilityId \}\)/);
  assert.match(validation, /recordType: z\.enum\(\['intake', 'output'\]\)/);
  assert.match(validation, /amount: z\.number\(\)\.finite\(\)\.nonnegative\(\)/);
  assert.match(validation, /unit: text\(30\)\.default\('ml'\)/);
  assert.match(service, /fluids: \{ table: 'icu_fluid_records', actorColumn: 'recorded_by'/);
  assert.match(service, /recordDatetime: 'record_datetime',[\s\S]*recordType: 'record_type',[\s\S]*sourceDescription: 'source_description'/);
  assert.match(service, /if \(data\.supersedesId\)[\s\S]*Correction source record was not found in this ICU stay/);
  assert.match(service, /await writeAuditEvent\(client/);
  assert.match(service, /if \(action\.replay\) return action\.replay/);
  assert.match(service, /SELECT u\.id AS user_id, s\.id AS staff_id/);
  assert.match(service, /getStayInTransaction\(client, scope, stayId, true\)/);
  assert.match(service, /WHERE s\.id=\$1::uuid AND f\.organization_id=\$2::uuid/);
  assert.match(nursing, /INSERT INTO hms\.nursing_fluid_entries/);

  assert.match(workspace, /permissions\.has\('icu_care\.read'\)/);
  assert.match(workspace, /permissions\.has\('icu_care\.create'\)/);
  assert.match(workspace, /id: 'Fluids' as const/);
  assert.match(workspace, /getIcuStayFluidRecords\(token, stayId/);
  assert.match(workspace, /createIcuFluidRecord\(token, stayId, body\)/);
  assert.match(workspace, /supersedesId = correctionSource\.id/);
  assert.match(workspace, /correctionReason = correctionReason/);
  assert.match(workspace, /totals\.get\(record\.unit\)/);
  assert.match(workspace, /row\.hasIntake && row\.hasOutput/);
  assert.match(workspace, /error\.status === 409[\s\S]*setReloadKey[\s\S]*onConflict\(stayId\)/);
  assert.match(workspace, /if \(!canCreate \|\| pendingRef\.current\) return/);
  assert.match(workspace, /name="unit"[\s\S]*required/);
  assert.doesNotMatch(`${api}${workspace}`, /\/api\/v1\/nursing\/intake-output/);
  assert.doesNotMatch(workspace, /updateIcuFluidRecord/);
});

test('ICU rounds and clinical events use the dedicated scoped append-only workflow and UI', async () => {
  const [api, workspace, controller, service, route, migration, integration] = await Promise.all([
    readFile(path.join(root, 'src/components/modules/icu/icu-api.ts'), 'utf8'),
    readFile(path.join(root, 'src/components/modules/icu/icu-workspace.tsx'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.controller.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.service.ts'), 'utf8'),
    readFile(path.join(root, 'src/app/api/v1/icu-stays/[icuStayId]/records/[recordType]/route.ts'), 'utf8'),
    readFile(path.join(root, 'database/migrations/20261002_icu_critical_care_integrity.sql'), 'utf8'),
    readFile(path.join(root, 'tests/icu-workflow-database.integration.test.mjs'), 'utf8'),
  ]);

  assert.match(route, /export async function GET[\s\S]*icuStayRecordsHandler\(req, icuStayId, recordType\)/);
  assert.match(route, /export async function POST[\s\S]*icuStayRecordsHandler\(req, icuStayId, recordType\)/);
  assert.match(api, /getIcuStayRounds[\s\S]*\/records\/rounds/);
  assert.match(api, /getIcuStayClinicalEvents[\s\S]*\/records\/clinical-events/);
  assert.match(api, /createIcuRound[\s\S]*clinicalMutation[\s\S]*\/records\/rounds/);
  assert.match(api, /createIcuClinicalEvent[\s\S]*clinicalMutation[\s\S]*\/records\/clinical-events/);
  assert.match(api, /headers: \{ 'Idempotency-Key': (?:globalThis\.crypto\.randomUUID\(\)|idempotencyKey) \}/);
  for (const field of ['roundDatetime', 'roundType', 'participants', 'clinicalSummary', 'assessment', 'plan', 'pendingActions', 'escalationRequired', 'escalationNotes']) {
    const value = field === 'escalationRequired' ? true : field === 'roundDatetime' ? '2026-10-03T12:30:00.000Z' : 'documented';
    assert.ok(createRoundSchema.safeParse({ [field]: value }).success, `round schema accepts ${field}`);
  }
  for (const field of ['eventDatetime', 'severity', 'description', 'intervention', 'outcome']) {
    const value = field === 'eventDatetime' ? '2026-10-03T12:30:00.000Z' : 'documented';
    assert.ok(createClinicalEventSchema.safeParse({ eventType: 'event', [field]: value }).success, `event schema accepts ${field}`);
  }
  assert.equal(createClinicalEventSchema.safeParse({ eventType: '' }).success, false);
  assert.equal('leadStaffId' in createRoundSchema.parse({ leadStaffId: 'client-supplied' }), false);
  assert.equal('staffId' in createClinicalEventSchema.parse({ eventType: 'event', staffId: 'client-supplied' }), false);

  assert.match(controller, /function permissionForRecord[\s\S]*type === 'monitoring'[\s\S]*PERMISSIONS\.ICU_CARE/);
  const recordsHandler = controller.match(/export async function icuStayRecordsHandler[\s\S]*?\n}/)?.[0] ?? '';
  assert.match(recordsHandler, /requirePermission\(req, permission\.READ, \{ facilityId \}\)[\s\S]*listIcuStayRecords/);
  assert.match(recordsHandler, /requirePermission\(req, permission\.CREATE, \{ facilityId \}\)[\s\S]*createIcuStayRecord/);
  assert.match(service, /rounds: \{ table: 'icu_rounds', actorColumn: 'lead_staff_id'/);
  assert.match(service, /'clinical-events': \{ table: 'icu_clinical_events', actorColumn: 'staff_id'/);
  assert.match(service, /roundDatetime: 'round_datetime'[\s\S]*escalationNotes: 'escalation_notes'/);
  assert.match(service, /eventDatetime: 'event_datetime',[\s\S]*eventType: 'event_type'[\s\S]*outcome: 'outcome'/);
  assert.match(service, /SELECT u\.id AS user_id, s\.id AS staff_id[\s\S]*WHERE u\.auth_user_id = \$1::uuid[\s\S]*\[scope\.authUserId, scope\.organizationId\]/);
  assert.match(service, /const columns = \['icu_stay_id', 'patient_id', record\.actorColumn\][\s\S]*\[stay\.id, stay\.patient_id, actor\.staffId\]/);
  assert.match(service, /JOIN hms\.facilities f ON f\.id=s\.facility_id[\s\S]*WHERE s\.id=\$1::uuid AND f\.organization_id=\$2::uuid/);
  assert.match(service, /recordType === 'rounds' \? 'round_datetime'[\s\S]*'event_datetime'} DESC/);
  assert.match(service, /mutate\(scope, key, `icu\.record\.\$\{recordType\}\.create`/);
  assert.match(service, /await writeAuditEvent\(client,[\s\S]*authUserId: scope\.authUserId/);
  assert.match(service, /if \(action\.replay\) return action\.replay/);

  assert.match(workspace, /permissions\.has\('icu_care\.read'\)/);
  assert.match(workspace, /permissions\.has\('icu_care\.create'\)/);
  assert.match(workspace, /id: 'Rounds' as const/);
  assert.match(workspace, /id: 'Clinical Events' as const/);
  assert.match(workspace, /activeStayTab === 'Rounds' && <RoundsSection/);
  assert.match(workspace, /activeStayTab === 'Clinical Events' && <ClinicalEventsSection/);
  assert.match(workspace, /getIcuStayRounds\(token, stayId/);
  assert.match(workspace, /createIcuRound\(token, stayId, body\)/);
  assert.match(workspace, /getIcuStayClinicalEvents\(token, stayId/);
  assert.match(workspace, /createIcuClinicalEvent\(token, stayId, body\)/);
  assert.match(workspace, /if \(!canCreate \|\| pendingRef\.current\) return/);
  assert.match(workspace, /error\.status === 409[\s\S]*setReloadKey\(\(value\) => value \+ 1\)[\s\S]*await onConflict\(stayId\)/);
  assert.match(workspace, /Lead staff ID: \{round\.leadStaffId\}/);
  assert.match(workspace, /Staff ID: \{clinicalEvent\.staffId\}/);
  assert.doesNotMatch(workspace, /updateIcu(Round|ClinicalEvent)|deleteIcu(Round|ClinicalEvent)/);
  assert.doesNotMatch(`${api}${workspace}`, /\/api\/v1\/icu-care/);

  assert.match(migration, /CREATE TRIGGER icu_rounds_append_only_guard[\s\S]*BEFORE UPDATE OR DELETE ON hms\.icu_rounds/);
  assert.match(migration, /CREATE TRIGGER icu_clinical_events_append_only_guard[\s\S]*BEFORE UPDATE OR DELETE ON hms\.icu_clinical_events/);
  assert.match(integration, /UPDATE hms\.icu_rounds SET clinical_summary='edited'[\s\S]*rejectsInSavepoint/);
  assert.match(integration, /UPDATE hms\.icu_clinical_events SET event_type='edited'[\s\S]*rejectsInSavepoint/);
});

test('ICU handovers reuse the scoped create and one-time acknowledgement contracts', async () => {
  const [api, workspace, controller, service, recordsRoute, acknowledgeRoute, migration, integration] = await Promise.all([
    readFile(path.join(root, 'src/components/modules/icu/icu-api.ts'), 'utf8'),
    readFile(path.join(root, 'src/components/modules/icu/icu-workspace.tsx'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.controller.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.service.ts'), 'utf8'),
    readFile(path.join(root, 'src/app/api/v1/icu-stays/[icuStayId]/records/[recordType]/route.ts'), 'utf8'),
    readFile(path.join(root, 'src/app/api/v1/icu-stays/[icuStayId]/handovers/[handoverId]/acknowledge/route.ts'), 'utf8'),
    readFile(path.join(root, 'database/migrations/20261002_icu_critical_care_integrity.sql'), 'utf8'),
    readFile(path.join(root, 'tests/icu-workflow-database.integration.test.mjs'), 'utf8'),
  ]);
  const recipient = '00000000-0000-4000-8000-000000000001';
  const handover = createHandoverSchema.parse({
    toStaffId: recipient, shift: 'night', clinicalSummary: 'Summary', currentCondition: 'Stable', activeProblems: 'Problem',
    medications: 'Medication', devices: 'Device', pendingTasks: 'Task', risks: 'Risk', escalationPlan: 'Plan', notes: 'Note',
    fromStaffId: recipient, acknowledgedAt: '2026-10-03T12:30:00.000Z', patientId: recipient,
  });
  assert.deepEqual(handover, {
    toStaffId: recipient, shift: 'night', clinicalSummary: 'Summary', currentCondition: 'Stable', activeProblems: 'Problem',
    medications: 'Medication', devices: 'Device', pendingTasks: 'Task', risks: 'Risk', escalationPlan: 'Plan', notes: 'Note',
  });
  assert.equal(createHandoverSchema.safeParse({ toStaffId: 'invalid' }).success, false);
  assert.equal(createHandoverSchema.safeParse({}).success, false);

  assert.match(recordsRoute, /export async function GET[\s\S]*icuStayRecordsHandler\(req, icuStayId, recordType\)/);
  assert.match(recordsRoute, /export async function POST[\s\S]*icuStayRecordsHandler\(req, icuStayId, recordType\)/);
  assert.match(api, /getIcuStayHandovers[\s\S]*\/records\/handovers/);
  assert.match(api, /createIcuHandover[\s\S]*clinicalMutation[\s\S]*\/records\/handovers/);
  assert.match(acknowledgeRoute, /export async function POST[\s\S]*acknowledgeHandoverHandler\(req, icuStayId, handoverId\)/);
  assert.match(api, /acknowledgeIcuHandover[\s\S]*clinicalMutation[\s\S]*\/handovers\/\$\{encodeURIComponent\(handoverId\)\}\/acknowledge/);
  assert.match(api, /headers: \{ 'Idempotency-Key': (?:globalThis\.crypto\.randomUUID\(\)|idempotencyKey) \}/);
  for (const field of [
    'handoverDatetime', 'fromStaffId', 'toStaffId', 'shift', 'clinicalSummary', 'currentCondition', 'activeProblems',
    'medications', 'devices', 'pendingTasks', 'risks', 'escalationPlan', 'notes', 'acknowledgedAt', 'acknowledgedByStaffId',
  ]) assert.match(api, new RegExp(`${field}: text\\(field\\(row,`), `handover API maps ${field}`);

  assert.match(controller, /function permissionForRecord[\s\S]*PERMISSIONS\.ICU_CARE/);
  const recordHandler = controller.match(/export async function icuStayRecordsHandler[\s\S]*?\n}/)?.[0] ?? '';
  assert.match(recordHandler, /const actorAuth = await getAuthContext\(req\)/);
  assert.match(recordHandler, /getIcuStayFacilityId\(scope\(actorAuth\), stayId\)/);
  assert.match(recordHandler, /requirePermission\(req, permission\.READ, \{ facilityId \}\)[\s\S]*listIcuStayRecords/);
  assert.match(recordHandler, /requirePermission\(req, permission\.CREATE, \{ facilityId \}\)[\s\S]*createIcuStayRecord/);
  const acknowledgeHandler = controller.match(/export async function acknowledgeHandoverHandler[\s\S]*?\n}/)?.[0] ?? '';
  assert.match(acknowledgeHandler, /getIcuStayFacilityId\(scope\(auth\), stayId\)/);
  assert.match(acknowledgeHandler, /requirePermission\(req, PERMISSIONS\.ICU_CARE\.UPDATE, \{ facilityId \}\)/);
  assert.ok(acknowledgeHandler.indexOf('requirePermission') < acknowledgeHandler.indexOf('acknowledgeIcuHandover('));

  assert.match(service, /handovers: createHandoverSchema/);
  assert.match(service, /handovers: \{ table: 'icu_handovers', actorColumn: 'from_staff_id'/);
  assert.match(service, /if \(recordType === 'handovers'\)[\s\S]*SELECT 1 FROM hms\.staff WHERE id=\$1::uuid AND organization_id=\$2::uuid/);
  assert.match(service, /\[stay\.id, stay\.patient_id, actor\.staffId\]/);
  assert.match(service, /if \(recordType === 'handovers'\)[\s\S]*acknowledged_at', 'acknowledged_by_staff_id'[\s\S]*values\.push\(null, null\)/);
  assert.match(service, /mutate\(scope, key, `icu\.record\.\$\{recordType\}\.create`/);
  assert.match(service, /ORDER BY r\.\$\{recordType === 'monitoring'[\s\S]*recordType === 'handovers' \? 'handover_datetime'/);
  const acknowledge = service.match(/export async function acknowledgeIcuHandover[\s\S]*?\n}/)?.[0] ?? '';
  assert.match(acknowledge, /mutate\(scope, key, 'icu\.handover\.acknowledge'/);
  assert.match(acknowledge, /getStayInTransaction\(client, scope, stayId, true\)/);
  assert.match(acknowledge, /WHERE id=\$1::uuid AND icu_stay_id=\$2::uuid AND acknowledged_at IS NULL RETURNING id/);
  assert.match(acknowledge, /acknowledged_by_staff_id=\$3::uuid/);
  assert.match(acknowledge, /Handover was not found or has already been acknowledged/);
  const mutate = service.match(/async function mutate\([\s\S]*?\n}/)?.[0] ?? '';
  assert.match(mutate, /if \(action\.replay\) return action\.replay/);
  assert.match(mutate, /await writeAuditEvent\(client,[\s\S]*authUserId: scope\.authUserId/);

  assert.match(migration, /CREATE FUNCTION hms\.icu_guard_handover_acknowledgement\(\)[\s\S]*ICU handovers must be acknowledged in a separate authenticated action/);
  assert.match(migration, /IF OLD\.acknowledged_at IS NOT NULL[\s\S]*An ICU handover may only be acknowledged once without editing its content/);
  assert.match(migration, /CREATE TRIGGER icu_handovers_actor_scope_guard[\s\S]*from_staff_id','to_staff_id','acknowledged_by_staff_id/);
  assert.match(migration, /CREATE TRIGGER icu_handovers_acknowledgement_guard[\s\S]*BEFORE INSERT OR UPDATE OR DELETE ON hms\.icu_handovers/);
  assert.match(integration, /UPDATE hms\.icu_handovers SET acknowledged_at=now\(\),acknowledged_by_staff_id=\$2 WHERE id=\$1/);
  assert.match(integration, /UPDATE hms\.icu_handovers SET clinical_summary='edited'[\s\S]*rejectsInSavepoint/);

  assert.match(workspace, /permissions\.has\('icu_care\.read'\)/);
  assert.match(workspace, /permissions\.has\('icu_care\.create'\)/);
  assert.match(workspace, /permissions\.has\('icu_care\.update'\)/);
  assert.match(workspace, /id: 'Handovers' as const/);
  assert.match(workspace, /activeStayTab === 'Handovers' && <HandoversSection/);
  assert.match(workspace, /getIcuStayHandovers\(token, stayId/);
  assert.match(workspace, /createIcuHandover\(token, stayId, body\)/);
  assert.match(workspace, /acknowledgeIcuHandover\(token, stayId, handover\.id\)/);
  assert.match(workspace, /!handover\.acknowledgedAt && canAcknowledge/);
  assert.match(workspace, /if \(!canAcknowledge \|\| handover\.acknowledgedAt \|\| pendingRef\.current\) return/);
  assert.match(workspace, /error\.status === 409[\s\S]*setReloadKey\(\(value\) => value \+ 1\)[\s\S]*await onConflict\(stayId\)/);
  assert.match(workspace, /From staff ID/);
  assert.match(workspace, /To staff ID/);
  assert.match(workspace, /Acknowledged by staff ID/);
  assert.match(workspace, /Acknowledged at/);
  assert.doesNotMatch(`${api}${workspace}`, /\/api\/v1\/(notes|care-plans|observations)/);
  assert.doesNotMatch(workspace, /updateIcuHandover|deleteIcuHandover/);
});

test('ICU ventilator workflow uses dedicated scoped, versioned, audited, idempotent contracts', async () => {
  const [api, workspace, controller, service, inventoryRoute, assignmentRoute, recordRoute, migration, integration] = await Promise.all([
    readFile(path.join(root, 'src/components/modules/icu/icu-api.ts'), 'utf8'),
    readFile(path.join(root, 'src/components/modules/icu/icu-workspace.tsx'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.controller.ts'), 'utf8'),
    readFile(path.join(root, 'src/modules/icu-workflow/icu-workflow.service.ts'), 'utf8'),
    readFile(path.join(root, 'src/app/api/v1/ventilators/route.ts'), 'utf8'),
    readFile(path.join(root, 'src/app/api/v1/icu-stays/[icuStayId]/ventilator-assignments/route.ts'), 'utf8'),
    readFile(path.join(root, 'src/app/api/v1/ventilator-assignments/[assignmentId]/records/[recordType]/route.ts'), 'utf8'),
    readFile(path.join(root, 'database/migrations/20261002_icu_critical_care_integrity.sql'), 'utf8'),
    readFile(path.join(root, 'tests/icu-workflow-database.integration.test.mjs'), 'utf8'),
  ]);

  const facilityId = '00000000-0000-4000-8000-000000000001';
  const assignmentId = '00000000-0000-4000-8000-000000000002';
  const ventilator = createVentilatorSchema.parse({ facilityId, equipmentCode: 'VENT-1', assignedBy: 'client-actor' });
  assert.deepEqual(ventilator, { facilityId, equipmentCode: 'VENT-1' });
  assert.equal(createVentilatorSchema.safeParse({ facilityId: 'invalid' }).success, false);
  const settings = createVentilatorSettingSchema.parse({ ventilatorAssignmentId: assignmentId, mode: 'supported mode', fio2: 0.4, recordedBy: 'client-actor' });
  assert.deepEqual(settings, { ventilatorAssignmentId: assignmentId, mode: 'supported mode', fio2: 0.4 });
  assert.equal(createVentilatorSettingSchema.safeParse({ ventilatorAssignmentId: assignmentId, supersedesId: assignmentId }).success, false);
  assert.equal(createVentilatorSettingSchema.safeParse({ ventilatorAssignmentId: assignmentId, supersedesId: assignmentId, correctionReason: 'correction' }).success, true);
  const event = createVentilatorEventSchema.parse({ ventilatorAssignmentId: assignmentId, eventType: 'documented event', staffId: 'client-actor' });
  assert.deepEqual(event, { ventilatorAssignmentId: assignmentId, eventType: 'documented event' });
  assert.equal(createVentilatorEventSchema.safeParse({ ventilatorAssignmentId: assignmentId, eventType: '' }).success, false);
  assert.deepEqual(stayActionSchema.parse({ action: 'assign-ventilator', expectedVersion: 3, ventilatorId: assignmentId, reason: 'respiratory support' }), {
    action: 'assign-ventilator', expectedVersion: 3, ventilatorId: assignmentId, reason: 'respiratory support',
  });

  assert.match(inventoryRoute, /GET[\s\S]*ventilatorsHandler/);
  assert.match(assignmentRoute, /GET[\s\S]*icuStayVentilatorAssignmentsHandler/);
  assert.match(recordRoute, /GET[\s\S]*ventilatorRecordsHandler/);
  const inventoryHandler = controller.match(/export async function ventilatorsHandler[\s\S]*?\n}/)?.[0] ?? '';
  const assignmentsHandler = controller.match(/export async function icuStayVentilatorAssignmentsHandler[\s\S]*?\n}/)?.[0] ?? '';
  const recordsHandler = controller.match(/export async function ventilatorRecordsHandler[\s\S]*?\n}/)?.[0] ?? '';
  const stayActionHandler = controller.match(/export async function actOnIcuStayHandler[\s\S]*?\n}/)?.[0] ?? '';
  assert.match(inventoryHandler, /PERMISSIONS\.ICU_CARE\.READ[\s\S]*searchVentilators/);
  assert.match(inventoryHandler, /PERMISSIONS\.ICU_CARE\.CREATE[\s\S]*createVentilator/);
  assert.match(assignmentsHandler, /getIcuStayFacilityId\(scope\(auth\), stayId\)/);
  assert.match(assignmentsHandler, /PERMISSIONS\.ICU_CARE\.READ, \{ facilityId \}[\s\S]*listIcuStayVentilatorAssignments/);
  assert.match(recordsHandler, /getVentilatorAssignmentFacilityId\(scope\(auth\), assignmentId\)/);
  assert.match(recordsHandler, /PERMISSIONS\.ICU_CARE\.READ, \{ facilityId \}/);
  assert.match(recordsHandler, /PERMISSIONS\.ICU_CARE\.CREATE, \{ facilityId \}/);
  assert.match(stayActionHandler, /getIcuStayFacilityId\(scope\(auth\), stayId\)[\s\S]*PERMISSIONS\.ICU_ADMISSIONS\.UPDATE, \{ facilityId \}/);

  assert.match(service, /export async function searchVentilators[\s\S]*f\.organization_id=\$1::uuid[\s\S]*v\.facility_id=\$2::uuid/);
  assert.match(service, /export async function listIcuStayVentilatorAssignments[\s\S]*LEFT JOIN hms\.assets a ON a\.id=v\.asset_id AND a\.facility_id=v\.facility_id[\s\S]*WHERE va\.icu_stay_id=\$1::uuid AND f\.organization_id=\$2::uuid/);
  assert.match(service, /export async function createVentilator[\s\S]*ensureFacility\(client, data\.facilityId, scope\.organizationId\)[\s\S]*FROM hms\.assets WHERE id=\$1::uuid AND facility_id=\$2::uuid/);
  assert.match(service, /action\.expectedVersion !== stay\.version/);
  assert.match(service, /\['available','ready'\]\.includes\(ventilator\.rows\[0\]\.status\)/);
  assert.match(service, /UPDATE hms\.icu_stays SET version=version\+1,updated_at=now\(\) WHERE id=\$1::uuid RETURNING version/);
  assert.match(service, /released_by=\$2::uuid, notes=concat_ws\(E'\\\\n',NULLIF\(notes,''\),\$3\)/);
  assert.match(service, /export async function createVentilatorRecord[\s\S]*assignment\.released_at \|\| !\['admitted','active','discharge_pending'\]/);
  assert.match(service, /Correction source was not found in this ventilator assignment/);
  assert.match(service, /const settingMap:[\s\S]*fio2: 'fio2'[\s\S]*otherSettings: 'other_settings'/);
  assert.match(service, /const eventMap:[\s\S]*eventType: 'event_type'[\s\S]*actionTaken: 'action_taken'/);
  assert.match(service, /mutate\(scope, key, 'icu\.ventilator\./);
  assert.match(service, /await writeAuditEvent\(client,[\s\S]*authUserId: scope\.authUserId/);
  assert.match(service, /if \(action\.replay\) return action\.replay/);
  assert.match(service, /lockStayVentilators\(client, stay, additionalVentilatorIds\)/);

  assert.match(api, /getIcuVentilators[\s\S]*\/api\/v1\/ventilators\?facilityId=/);
  assert.match(api, /getIcuStayVentilatorAssignments[\s\S]*ventilator-assignments/);
  assert.match(api, /createIcuVentilatorSetting[\s\S]*clinicalMutation[\s\S]*records\/settings/);
  assert.match(api, /createIcuVentilatorEvent[\s\S]*clinicalMutation[\s\S]*records\/events/);
  assert.match(api, /headers: \{ 'Idempotency-Key': (?:globalThis\.crypto\.randomUUID\(\)|idempotencyKey) \}/);
  assert.match(workspace, /id: 'Ventilators \/ Devices' as const/);
  assert.match(workspace, /activeStayTab === 'Ventilators \/ Devices' && <VentilatorsSection/);
  assert.match(workspace, /permissions\.has\('icu_care\.read'\)/);
  assert.match(workspace, /permissions\.has\('icu_care\.create'\)/);
  assert.match(workspace, /permissions\.has\('icu_admissions\.update'\)/);
  assert.match(workspace, /updateIcuStay\(token, stay\.id, stay\.version, \{ action: 'assign-ventilator'/);
  assert.match(workspace, /updateIcuStay\(token, stay\.id, stay\.version, \{ action: 'release-ventilator'/);
  assert.match(workspace, /error\.status === 409[\s\S]*await refresh\(true\)/);
  assert.match(workspace, /createIcuVentilatorSetting\(token, assignment\.id, body\)/);
  assert.match(workspace, /createIcuVentilatorEvent\(token, assignment\.id, body\)/);
  assert.match(workspace, /Append correction/);
  assert.match(migration, /ventilator_assignments_one_open_per_ventilator_uq/);
  assert.match(migration, /ventilator_settings_append_only_guard/);
  assert.match(migration, /ventilator_events_append_only_guard/);
  assert.match(integration, /ventilator_assignments_one_open_per_ventilator_uq|duplicate active assignment/);
  assert.match(integration, /ventilator_settings SET fio2=0\.5[\s\S]*rejectsInSavepoint/);
  assert.match(integration, /ventilator_events SET event_type='edited'[\s\S]*rejectsInSavepoint/);
});
