import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import path from 'node:path';
import { after, test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import {
  applyMigrations,
  discoverCleanInstallSeeds,
  discoverMigrations,
  readBaseline,
  recordCleanInstallBaseline,
} from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

register('./helpers/dietary-ts-loader.mjs', import.meta.url);

const id = () => randomUUID();
const signingKeyId = 'imaging-critical-findings-local-key';
const { privateKey, publicKey } = await generateKeyPair('ES256');
const publicJwk = { ...await exportJWK(publicKey), kid: signingKeyId, alg: 'ES256', use: 'sig' };
const originalSupabaseUrl = process.env.SUPABASE_URL;
const jwksServer = createServer((request, response) => {
  if (request.url !== '/auth/v1/.well-known/jwks.json') {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify({ keys: [publicJwk] }));
});

await new Promise((resolve, reject) => {
  jwksServer.once('error', reject);
  jwksServer.listen(0, '127.0.0.1', resolve);
});
const jwksBase = `http://127.0.0.1:${jwksServer.address().port}`;
process.env.SUPABASE_URL = jwksBase;

after(async () => {
  await new Promise((resolve, reject) => jwksServer.close((error) => error ? reject(error) : resolve()));
  if (originalSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = originalSupabaseUrl;
});

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) {
    throw new Error('Unsupported psql directive in the approved schema artifact.');
  }
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

async function signedToken(authUserId) {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: signingKeyId })
    .setIssuer(`${jwksBase}/auth/v1`)
    .setAudience('authenticated')
    .setSubject(authUserId)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function invoke(route, reportId, authUserId, body) {
  const token = await signedToken(authUserId);
  return route.POST(new Request(`http://127.0.0.1/api/v1/imaging-reports/${reportId}/critical/action`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ imagingReportId: reportId }) });
}

async function createIdentity(client, { organizationId, grants = [] }) {
  const authUserId = id();
  const appUserId = id();
  const staffId = id();
  const roleId = id();
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `icf-${appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Imaging Staff','active')`,
    [staffId, organizationId, appUserId, `ICF-${staffId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,$4,true,false)`,
    [roleId, organizationId, `imaging-critical-${roleId.slice(0, 8)}`, 'Synthetic Imaging Critical Workflow'],
  );
  if (grants.length) {
    const result = await client.query(
      `INSERT INTO hms.role_permissions(role_id,permission_id)
       SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`,
      [roleId, grants],
    );
    assert.equal(result.rowCount, grants.length, 'clean-install replay must register every granted Imaging permission');
  }
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
     VALUES($1,$2,true,NULL,NULL)`,
    [appUserId, roleId],
  );
  return { authUserId, appUserId, staffId };
}

test('authenticated Imaging critical finding notification, acknowledgement, and follow-up persist with RBAC and tenant isolation', {
  skip: !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL
    && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const seedDiscovery = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const artifact = await readFile(new URL(`../${seedDiscovery.manifest.baseline.schemaArtifact}`, import.meta.url));
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalCaFile = process.env.DATABASE_CA_FILE;
  const globalForDatabase = globalThis;
  const previousPool = globalForDatabase.pgPool;

  try {
    const replay = await withDisposablePostgres({
      provisioningUrl: process.env.HMS_MIGRATION_TEST_PROVISIONING_URL,
      action: async ({ client, target, targetUrl, runId }) => {
        await client.query('BEGIN');
        try {
          await client.query(stripPgDumpClientDirectives(artifact.toString('utf8')));
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK').catch(() => {});
          throw error;
        }
        await recordCleanInstallBaseline({
          client,
          baselineInfo,
          target,
          cleanInstallSeeds: seedDiscovery.seeds,
          provisionerRunId: runId,
        });
        await applyMigrations({
          client,
          baselineInfo,
          migrations,
          cleanInstallSeeds: seedDiscovery.seeds,
          targetProjectRef: 'local-test',
        });

        const permissions = await client.query(`
          SELECT code,name,module,description FROM hms.permissions
          WHERE code=ANY($1::text[]) ORDER BY code
        `, [['imaging_reports.critical_notify', 'imaging_reports.follow_up']]);
        assert.deepEqual(permissions.rows, [
          {
            code: 'imaging_reports.critical_notify',
            name: 'Document critical imaging notification',
            module: 'imaging',
            description: 'Record manual notification and acknowledgement of a critical finding.',
          },
          {
            code: 'imaging_reports.follow_up',
            name: 'Manage critical imaging follow-up',
            module: 'imaging',
            description: 'Assign and complete critical finding follow-up and explicitly document resolution.',
          },
        ], 'clean-install replay and migration provide the exact existing critical-workflow permission catalog entries');

        process.env.DATABASE_URL = targetUrl;
        const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
        if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
        else delete process.env.DATABASE_CA_FILE;
        delete globalForDatabase.pgPool;

        let pool;
        try {
          ({ pool } = await import('../src/lib/database.ts'));
          const [notifyRoute, acknowledgeRoute, assignRoute, completeRoute, resolveRoute] = await Promise.all([
            import('../src/app/api/v1/imaging-reports/[imagingReportId]/critical/notify/route.ts'),
            import('../src/app/api/v1/imaging-reports/[imagingReportId]/critical/acknowledge/route.ts'),
            import('../src/app/api/v1/imaging-reports/[imagingReportId]/critical/follow-up/assign/route.ts'),
            import('../src/app/api/v1/imaging-reports/[imagingReportId]/critical/follow-up/complete/route.ts'),
            import('../src/app/api/v1/imaging-reports/[imagingReportId]/critical/resolve/route.ts'),
          ]);
          const encounters = await import('../src/modules/encounters/encounter.service.ts');
          const serviceRequests = await import('../src/modules/service-requests/service-request.service.ts');
          const imaging = await import('../src/modules/imaging-workflow/imaging-workflow.service.ts');

          const organizationA = id();
          const organizationB = id();
          await client.query('INSERT INTO hms.organizations(id,name,timezone) VALUES($1,$2,$3),($4,$5,$6)', [
            organizationA, `Synthetic Imaging Critical A ${organizationA}`, 'UTC',
            organizationB, `Synthetic Imaging Critical B ${organizationB}`, 'UTC',
          ]);
          const bothPermissions = ['imaging_reports.critical_notify', 'imaging_reports.follow_up'];
          const authorizedA = await createIdentity(client, { organizationId: organizationA, grants: bothPermissions });
          const deniedA = await createIdentity(client, { organizationId: organizationA });
          const authorizedB = await createIdentity(client, { organizationId: organizationB, grants: bothPermissions });

          const facilityId = id();
          const patientId = id();
          await client.query(
            `INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES($1,$2,$3,$4,true)`,
            [facilityId, organizationA, `ICF-F-${facilityId.slice(0, 8)}`, 'Synthetic Imaging Critical Facility'],
          );
          await client.query(`
            INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status,metadata)
            VALUES($1,$2,$3,'Synthetic','Critical Finding Patient','active','{}'::jsonb)
          `, [patientId, organizationA, `ICF-MRN-${patientId.slice(0, 8)}`]);
          const encounter = await encounters.createEncounterService(organizationA, {
            facilityId,
            patientId,
            encounterNumber: `ICF-ENC-${id()}`,
            encounterType: 'outpatient',
            serviceType: 'imaging',
            status: 'planned',
            reasonForVisit: 'Synthetic Imaging critical workflow fixture',
          }, authorizedA.authUserId);

          async function createCriticalReport(label) {
            const request = await serviceRequests.createServiceRequestService(organizationA, {
              facilityId,
              patientId,
              encounterId: encounter.id,
              requestNumber: `ICF-SR-${id()}`,
              requestType: 'imaging',
              category: 'imaging',
              serviceCode: `SYN-ICF-${label}`,
              serviceName: `Synthetic Imaging critical ${label}`,
              status: 'active',
              intent: 'order',
              priority: 'routine',
              requestedByStaffId: authorizedA.staffId,
            });
            const order = await imaging.createImagingOrder(organizationA, authorizedA.authUserId, {
              serviceRequestId: request.id,
              modality: 'synthetic',
              bodySite: 'synthetic test site',
            });
            const scheduledAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
            assert.equal((await imaging.scheduleImagingOrder(organizationA, authorizedA.authUserId, order.id, { scheduledAt })).status, 'scheduled');
            assert.equal((await imaging.startImagingOrder(organizationA, authorizedA.authUserId, order.id)).status, 'in_progress');
            assert.equal((await imaging.performImagingOrder(organizationA, authorizedA.authUserId, order.id)).status, 'performed');
            const study = await imaging.createImagingStudy(organizationA, authorizedA.authUserId, {
              imagingOrderId: order.id,
              accessionNumber: `ICF-ACC-${id()}`,
              modality: 'synthetic',
            });
            const report = await imaging.createImagingReport(organizationA, authorizedA.authUserId, {
              imagingStudyId: study.id,
              findings: `Synthetic non-clinical finding (${label}).`,
              impression: `Synthetic non-clinical impression (${label}).`,
            });
            assert.equal((await imaging.markImagingReportCritical(organizationA, authorizedA.authUserId, report.id)).isCritical, true);
            return { reportId: report.id, orderId: order.id, studyId: study.id };
          }

          const successFixture = await createCriticalReport('authorized');
          const deniedNotificationFixture = await createCriticalReport('missing-notify-permission');
          const deniedFollowUpFixture = await createCriticalReport('missing-follow-up-permission');
          const crossOrganizationFixture = await createCriticalReport('cross-organization');
          const invalidTransitionFixture = await createCriticalReport('invalid-transition');

          const snapshot = async () => {
            const organizations = [organizationA, organizationB];
            const reports = await client.query(`SELECT to_jsonb(r)::text AS row FROM hms.imaging_reports r
                WHERE organization_id=ANY($1::uuid[]) ORDER BY id`, [organizations]);
            const events = await client.query(`SELECT to_jsonb(e)::text AS row FROM hms.imaging_critical_events e
                WHERE organization_id=ANY($1::uuid[]) ORDER BY id`, [organizations]);
            const followups = await client.query(`SELECT to_jsonb(f)::text AS row FROM hms.imaging_critical_followups f
                WHERE organization_id=ANY($1::uuid[]) ORDER BY id`, [organizations]);
            const audits = await client.query(`SELECT to_jsonb(a)::text AS row FROM hms.audit_logs a
                WHERE organization_id=ANY($1::uuid[]) ORDER BY id`, [organizations]);
            return {
              reports: reports.rows,
              events: events.rows,
              followups: followups.rows,
              audits: audits.rows,
            };
          };

          const beforeDeniedNotification = await snapshot();
          const deniedNotification = await readResponse(await invoke(notifyRoute, deniedNotificationFixture.reportId, deniedA.authUserId, {
            recipient: 'Synthetic attending clinician', contactMethod: 'secure_message', note: 'Synthetic notification attempt',
          }));
          assert.equal(deniedNotification.status, 403);
          assert.equal(deniedNotification.body.error.code, 'ForbiddenError');
          assert.deepEqual(await snapshot(), beforeDeniedNotification,
            'missing critical notification permission leaves reports, event/follow-up rows, and audit history unchanged');

          const beforeDeniedFollowUp = await snapshot();
          const deniedFollowUp = await readResponse(await invoke(assignRoute, deniedFollowUpFixture.reportId, deniedA.authUserId, { dueAt: null }));
          assert.equal(deniedFollowUp.status, 403);
          assert.equal(deniedFollowUp.body.error.code, 'ForbiddenError');
          assert.deepEqual(await snapshot(), beforeDeniedFollowUp,
            'missing follow-up permission leaves reports, event/follow-up rows, and audit history unchanged');

          const beforeCrossOrganizationNotification = await snapshot();
          const crossOrganizationNotification = await readResponse(await invoke(notifyRoute, crossOrganizationFixture.reportId, authorizedB.authUserId, {
            recipient: 'Synthetic Organization A recipient', contactMethod: 'phone', note: 'Synthetic cross-org attempt',
          }));
          assert.equal(crossOrganizationNotification.status, 404);
          assert.equal(crossOrganizationNotification.body.error.code, 'NotFoundError');
          assert.deepEqual(await snapshot(), beforeCrossOrganizationNotification,
            'Organization B cannot document notification on Organization A report or alter either organization audit state');

          const beforeCrossOrganizationFollowUp = await snapshot();
          const crossOrganizationFollowUp = await readResponse(await invoke(assignRoute, crossOrganizationFixture.reportId, authorizedB.authUserId, { dueAt: null }));
          assert.equal(crossOrganizationFollowUp.status, 404);
          assert.equal(crossOrganizationFollowUp.body.error.code, 'NotFoundError');
          assert.deepEqual(await snapshot(), beforeCrossOrganizationFollowUp,
            'Organization B cannot assign follow-up to Organization A report or alter either organization state');

          const beforeInvalidTransition = await snapshot();
          const invalidTransition = await readResponse(await invoke(resolveRoute, invalidTransitionFixture.reportId, authorizedA.authUserId, {
            note: 'Synthetic premature resolution attempt',
          }));
          assert.equal(invalidTransition.status, 409);
          assert.equal(invalidTransition.body.error.code, 'ConflictError');
          assert.deepEqual(await snapshot(), beforeInvalidTransition,
            'resolution before follow-up completion is rejected without state or audit changes');

          const notification = await readResponse(await invoke(notifyRoute, successFixture.reportId, authorizedA.authUserId, {
            recipient: 'Synthetic attending clinician',
            contactMethod: 'secure_message',
            note: 'Synthetic critical notification documentation',
          }));
          assert.equal(notification.status, 200);
          assert.equal(notification.body.success, true);
          assert.equal(notification.body.data.eventType, 'notification_documented');
          assert.equal(notification.body.data.recipient, 'Synthetic attending clinician');
          assert.equal(notification.body.data.contactMethod, 'secure_message');
          assert.equal(notification.body.data.delivery, 'manually documented; no external message was sent by the application');
          assert.ok(notification.body.data.id);
          assert.ok(notification.body.data.occurredAt);

          const beforeDeniedAcknowledgement = await snapshot();
          const deniedAcknowledgement = await readResponse(await invoke(acknowledgeRoute, successFixture.reportId, deniedA.authUserId, {
            notificationEventId: notification.body.data.id,
            recipient: 'Synthetic attending clinician',
            note: 'Synthetic acknowledgement denied without permission',
          }));
          assert.equal(deniedAcknowledgement.status, 403);
          assert.equal(deniedAcknowledgement.body.error.code, 'ForbiddenError');
          assert.deepEqual(await snapshot(), beforeDeniedAcknowledgement,
            'missing critical notification permission leaves acknowledgement event and both organizations’ state/audit unchanged');

          const beforeCrossOrganizationAcknowledgement = await snapshot();
          const crossOrganizationAcknowledgement = await readResponse(await invoke(acknowledgeRoute, successFixture.reportId, authorizedB.authUserId, {
            notificationEventId: notification.body.data.id,
            recipient: 'Synthetic attending clinician',
            note: 'Synthetic cross-organization acknowledgement attempt',
          }));
          assert.equal(crossOrganizationAcknowledgement.status, 404);
          assert.equal(crossOrganizationAcknowledgement.body.error.code, 'NotFoundError');
          assert.deepEqual(await snapshot(), beforeCrossOrganizationAcknowledgement,
            'Organization B cannot acknowledge an Organization A report notification or alter either organization’s state/audit');

          const acknowledgement = await readResponse(await invoke(acknowledgeRoute, successFixture.reportId, authorizedA.authUserId, {
            notificationEventId: notification.body.data.id,
            recipient: 'Synthetic attending clinician',
            note: 'Synthetic acknowledgement received',
          }));
          assert.equal(acknowledgement.status, 200);
          assert.equal(acknowledgement.body.success, true);
          assert.equal(acknowledgement.body.data.eventType, 'acknowledgement_recorded');
          assert.equal(acknowledgement.body.data.notificationEventId, notification.body.data.id);
          assert.equal(acknowledgement.body.data.duplicate, false);
          assert.ok(acknowledgement.body.data.id);

          const assignment = await readResponse(await invoke(assignRoute, successFixture.reportId, authorizedA.authUserId, { dueAt: null }));
          assert.equal(assignment.status, 200);
          assert.equal(assignment.body.success, true);
          assert.equal(assignment.body.data.status, 'assigned');
          assert.equal(assignment.body.data.assignedToStaffId, authorizedA.staffId);
          assert.equal(assignment.body.data.dueAt, null);
          assert.equal(assignment.body.data.completedAt, null);
          assert.equal(assignment.body.data.resolvedAt, null);

          const beforeDeniedCompletion = await snapshot();
          const deniedCompletion = await readResponse(await invoke(completeRoute, successFixture.reportId, deniedA.authUserId, {
            note: 'Synthetic follow-up completion denied without permission',
          }));
          assert.equal(deniedCompletion.status, 403);
          assert.equal(deniedCompletion.body.error.code, 'ForbiddenError');
          assert.deepEqual(await snapshot(), beforeDeniedCompletion,
            'missing follow-up permission leaves assigned follow-up and both organizations’ state/audit unchanged');

          const beforeCrossOrganizationCompletion = await snapshot();
          const crossOrganizationCompletion = await readResponse(await invoke(completeRoute, successFixture.reportId, authorizedB.authUserId, {
            note: 'Synthetic cross-organization follow-up completion attempt',
          }));
          assert.equal(crossOrganizationCompletion.status, 404);
          assert.equal(crossOrganizationCompletion.body.error.code, 'NotFoundError');
          assert.deepEqual(await snapshot(), beforeCrossOrganizationCompletion,
            'Organization B cannot complete an Organization A follow-up or alter either organization’s state/audit');

          const completion = await readResponse(await invoke(completeRoute, successFixture.reportId, authorizedA.authUserId, {
            note: 'Synthetic follow-up completed after review',
          }));
          assert.equal(completion.status, 200);
          assert.equal(completion.body.success, true);
          assert.equal(completion.body.data.status, 'completed');
          assert.ok(completion.body.data.completedAt);
          assert.equal(completion.body.data.resolvedAt, null);

          const beforeDeniedResolution = await snapshot();
          const deniedResolution = await readResponse(await invoke(resolveRoute, successFixture.reportId, deniedA.authUserId, {
            note: 'Synthetic finding resolution denied without permission',
          }));
          assert.equal(deniedResolution.status, 403);
          assert.equal(deniedResolution.body.error.code, 'ForbiddenError');
          assert.deepEqual(await snapshot(), beforeDeniedResolution,
            'missing follow-up permission leaves completed unresolved follow-up and both organizations’ state/audit unchanged');

          const beforeCrossOrganizationResolution = await snapshot();
          const crossOrganizationResolution = await readResponse(await invoke(resolveRoute, successFixture.reportId, authorizedB.authUserId, {
            note: 'Synthetic cross-organization finding resolution attempt',
          }));
          assert.equal(crossOrganizationResolution.status, 404);
          assert.equal(crossOrganizationResolution.body.error.code, 'NotFoundError');
          assert.deepEqual(await snapshot(), beforeCrossOrganizationResolution,
            'Organization B cannot resolve an Organization A follow-up or alter either organization’s state/audit');

          const resolution = await readResponse(await invoke(resolveRoute, successFixture.reportId, authorizedA.authUserId, {
            note: 'Synthetic finding resolution documented',
          }));
          assert.equal(resolution.status, 200);
          assert.equal(resolution.body.success, true);
          assert.equal(resolution.body.data.status, 'completed');
          assert.ok(resolution.body.data.resolvedAt);

          const persisted = await client.query(`
            SELECT ir.organization_id,ir.patient_id,ir.encounter_id,ir.status AS report_status,ir.is_critical,
                   ce.event_type,ce.notification_event_id,ce.recipient,ce.contact_method,ce.event_note,
                   ce.recorded_by_user_id AS event_actor,cf.follow_up_status,cf.assigned_to_staff_id,
                   cf.due_at::text AS due_at,cf.completed_at IS NOT NULL AS completed_at_set,
                   cf.completed_by_user_id,cf.completion_note,cf.resolved_at IS NOT NULL AS resolved_at_set,
                   cf.resolved_by_user_id,cf.resolution_note
            FROM hms.imaging_reports ir
            JOIN hms.imaging_critical_events ce ON ce.organization_id=ir.organization_id AND ce.imaging_report_id=ir.id
            JOIN hms.imaging_critical_followups cf ON cf.organization_id=ir.organization_id AND cf.imaging_report_id=ir.id
            WHERE ir.id=$1 AND ir.organization_id=$2
            ORDER BY ce.event_type
          `, [successFixture.reportId, organizationA]);
          assert.equal(persisted.rowCount, 2);
          assert.ok(persisted.rows.every((row) => row.organization_id === organizationA
            && row.patient_id === patientId
            && row.encounter_id === encounter.id
            && row.report_status === 'draft'
            && row.is_critical
            && row.assigned_to_staff_id === authorizedA.staffId
            && row.follow_up_status === 'completed'
            && row.completed_at_set
            && row.completed_by_user_id === authorizedA.appUserId
            && row.completion_note === 'Synthetic follow-up completed after review'
            && row.resolved_at_set
            && row.resolved_by_user_id === authorizedA.appUserId
            && row.resolution_note === 'Synthetic finding resolution documented'));
          const persistedNotification = persisted.rows.find((row) => row.event_type === 'notification_documented');
          const persistedAcknowledgement = persisted.rows.find((row) => row.event_type === 'acknowledgement_recorded');
          assert.equal(persistedNotification.event_actor, authorizedA.appUserId);
          assert.equal(persistedNotification.recipient, 'Synthetic attending clinician');
          assert.equal(persistedNotification.contact_method, 'secure_message');
          assert.equal(persistedNotification.event_note, 'Synthetic critical notification documentation');
          assert.equal(persistedAcknowledgement.event_actor, authorizedA.appUserId);
          assert.equal(persistedAcknowledgement.notification_event_id, notification.body.data.id);
          assert.equal(persistedAcknowledgement.recipient, 'Synthetic attending clinician');
          assert.equal(persistedAcknowledgement.event_note, 'Synthetic acknowledgement received');

          const workflowAudits = await client.query(`
            SELECT organization_id,user_id,action,entity_type,entity_id,old_values,new_values
            FROM hms.audit_logs WHERE organization_id=$1 AND entity_type='imaging_reports' AND entity_id=$2
              AND action=ANY($3::text[]) ORDER BY action
          `, [organizationA, successFixture.reportId, [
            'RADIOLOGY_CRITICAL_NOTIFICATION_DOCUMENTED',
            'RADIOLOGY_CRITICAL_ACKNOWLEDGEMENT_RECORDED',
            'RADIOLOGY_CRITICAL_FOLLOW_UP_ASSIGNED',
            'RADIOLOGY_CRITICAL_FOLLOW_UP_COMPLETED',
            'RADIOLOGY_CRITICAL_FINDING_RESOLVED',
          ]]);
          assert.equal(workflowAudits.rowCount, 5);
          assert.ok(workflowAudits.rows.every((event) => event.organization_id === organizationA
            && event.user_id === authorizedA.appUserId
            && event.entity_type === 'imaging_reports'
            && event.entity_id === successFixture.reportId));
          assert.deepEqual(workflowAudits.rows.map((event) => event.action), [
            'RADIOLOGY_CRITICAL_ACKNOWLEDGEMENT_RECORDED',
            'RADIOLOGY_CRITICAL_FINDING_RESOLVED',
            'RADIOLOGY_CRITICAL_FOLLOW_UP_ASSIGNED',
            'RADIOLOGY_CRITICAL_FOLLOW_UP_COMPLETED',
            'RADIOLOGY_CRITICAL_NOTIFICATION_DOCUMENTED',
          ]);

          return {
            authorizedStatuses: [notification.status, acknowledgement.status, assignment.status, completion.status, resolution.status],
            missingPermissionStatuses: [
              deniedNotification.status,
              deniedAcknowledgement.status,
              deniedFollowUp.status,
              deniedCompletion.status,
              deniedResolution.status,
            ],
            crossOrganizationStatuses: [
              crossOrganizationNotification.status,
              crossOrganizationAcknowledgement.status,
              crossOrganizationFollowUp.status,
              crossOrganizationCompletion.status,
              crossOrganizationResolution.status,
            ],
            invalidTransitionStatus: invalidTransition.status,
            reportId: successFixture.reportId,
            eventCount: persisted.rowCount,
            auditCount: workflowAudits.rowCount,
          };
        } finally {
          if (pool) await pool.end().catch(() => {});
          if (previousPool === undefined) delete globalForDatabase.pgPool;
          else globalForDatabase.pgPool = previousPool;
          if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
          else process.env.DATABASE_URL = originalDatabaseUrl;
          if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
          else process.env.DATABASE_CA_FILE = originalCaFile;
        }
      },
    });

    assert.equal(replay.cleaned, true, 'the helper removed the exact run-owned disposable database');
    assert.equal(replay.host, '127.0.0.1');
    assert.equal(replay.port, 5433);
    assert.deepEqual(replay.result.authorizedStatuses, [200, 200, 200, 200, 200]);
    assert.deepEqual(replay.result.missingPermissionStatuses, [403, 403, 403, 403, 403]);
    assert.deepEqual(replay.result.crossOrganizationStatuses, [404, 404, 404, 404, 404]);
    assert.equal(replay.result.invalidTransitionStatus, 409);
    assert.equal(replay.result.eventCount, 2);
    assert.equal(replay.result.auditCount, 5);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
