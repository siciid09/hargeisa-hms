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
const signingKeyId = 'imaging-report-correction-local-key';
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

async function invokeCorrection(route, reportId, authUserId, body) {
  const token = await signedToken(authUserId);
  return route.POST(new Request(`http://127.0.0.1/api/v1/imaging-reports/${reportId}/correct`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ imagingReportId: reportId }) });
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, { organizationId, grant }) {
  const authUserId = id();
  const appUserId = id();
  const staffId = id();
  const roleId = id();
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `irc-${appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Imaging Correction Staff','active')`,
    [staffId, organizationId, appUserId, `IRC-${staffId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,$4,true,false)`,
    [roleId, organizationId, `imaging-correction-${roleId.slice(0, 8)}`, 'Synthetic Imaging Correction'],
  );
  if (grant) {
    const result = await client.query(
      `INSERT INTO hms.role_permissions(role_id,permission_id)
       SELECT $1,p.id FROM hms.permissions p WHERE p.code='imaging_reports.correct'`,
      [roleId],
    );
    assert.equal(result.rowCount, 1, 'clean-install replay must register imaging_reports.correct');
  }
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
     VALUES($1,$2,true,NULL,NULL)`,
    [appUserId, roleId],
  );
  return { authUserId, appUserId, staffId };
}

test('authenticated Imaging report correction persists version history, audit, and organization boundaries', {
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

        const permission = await client.query(`
            SELECT code,name,module,description FROM hms.permissions WHERE code='imaging_reports.correct'
        `);
        assert.deepEqual(permission.rows, [{
          code: 'imaging_reports.correct',
          name: 'Correct imaging reports',
          module: 'imaging',
          description: 'Create a versioned correction or amendment to a finalized report.',
        }], 'clean-install replay provides the authoritative Imaging correction permission');

        process.env.DATABASE_URL = targetUrl;
        const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
        if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
        else delete process.env.DATABASE_CA_FILE;
        delete globalForDatabase.pgPool;

        let pool;
        try {
          ({ pool } = await import('../src/lib/database.ts'));
          const route = await import('../src/app/api/v1/imaging-reports/[imagingReportId]/correct/route.ts');
          const encounters = await import('../src/modules/encounters/encounter.service.ts');
          const serviceRequests = await import('../src/modules/service-requests/service-request.service.ts');
          const imaging = await import('../src/modules/imaging-workflow/imaging-workflow.service.ts');

          const organizationA = id();
          const organizationB = id();
          await client.query('INSERT INTO hms.organizations(id,name,timezone) VALUES($1,$2,$3),($4,$5,$6)', [
            organizationA, `Synthetic Imaging Correction A ${organizationA}`, 'UTC',
            organizationB, `Synthetic Imaging Correction B ${organizationB}`, 'UTC',
          ]);
          const correctionActor = await createIdentity(client, { organizationId: organizationA, grant: true });
          const deniedActor = await createIdentity(client, { organizationId: organizationA, grant: false });
          const organizationBActor = await createIdentity(client, { organizationId: organizationB, grant: true });

          async function createVerifiedReport(organizationId, actor, label, finalize = true) {
            const facilityId = id();
            const patientId = id();
            await client.query(`
              INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES($1,$2,$3,$4,true)
            `, [facilityId, organizationId, `IRC-F-${facilityId.slice(0, 8)}`, 'Synthetic Imaging Correction Facility']);
            await client.query(`
              INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status,metadata)
              VALUES($1,$2,$3,'Synthetic','Imaging Correction Patient','active','{}'::jsonb)
            `, [patientId, organizationId, `IRC-MRN-${patientId.slice(0, 8)}`]);
            const encounter = await encounters.createEncounterService(organizationId, {
              facilityId,
              patientId,
              encounterNumber: `IRC-ENC-${id()}`,
              encounterType: 'outpatient',
              serviceType: 'imaging',
              status: 'planned',
              reasonForVisit: 'Synthetic Imaging correction fixture',
            }, actor.authUserId);
            const request = await serviceRequests.createServiceRequestService(organizationId, {
              facilityId,
              patientId,
              encounterId: encounter.id,
              requestNumber: `IRC-SR-${id()}`,
              requestType: 'imaging',
              category: 'imaging',
              serviceCode: `SYN-IRC-${label}`,
              serviceName: `Synthetic Imaging correction ${label}`,
              status: 'active',
              intent: 'order',
              priority: 'routine',
              requestedByStaffId: actor.staffId,
            });
            const order = await imaging.createImagingOrder(organizationId, actor.authUserId, {
              serviceRequestId: request.id,
              modality: 'synthetic',
              bodySite: 'synthetic test site',
            });
            const scheduledAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
            assert.equal((await imaging.scheduleImagingOrder(organizationId, actor.authUserId, order.id, { scheduledAt })).status, 'scheduled');
            assert.equal((await imaging.startImagingOrder(organizationId, actor.authUserId, order.id)).status, 'in_progress');
            assert.equal((await imaging.performImagingOrder(organizationId, actor.authUserId, order.id)).status, 'performed');
            const study = await imaging.createImagingStudy(organizationId, actor.authUserId, {
              imagingOrderId: order.id,
              accessionNumber: `IRC-ACC-${id()}`,
              modality: 'synthetic',
            });
            const report = await imaging.createImagingReport(organizationId, actor.authUserId, {
              imagingStudyId: study.id,
              findings: `Synthetic non-clinical findings (${label}).`,
              impression: `Synthetic non-clinical impression (${label}).`,
            });
            assert.equal(report.status, 'draft');
            assert.equal((await imaging.markReportPreliminary(organizationId, actor.authUserId, report.id)).status, 'preliminary');
            if (finalize) assert.equal((await imaging.verifyImagingReport(organizationId, actor.authUserId, report.id)).status, 'verified');
            return { orderId: order.id, studyId: study.id, reportId: report.id, patientId, encounterId: encounter.id, organizationId };
          }

          const successFixture = await createVerifiedReport(organizationA, correctionActor, 'authorized');
          const deniedFixture = await createVerifiedReport(organizationA, correctionActor, 'missing-permission');
          const invalidStateFixture = await createVerifiedReport(organizationA, correctionActor, 'invalid-state', false);
          const crossOrganizationFixture = await createVerifiedReport(organizationB, organizationBActor, 'cross-organization');
          const snapshot = async () => {
            const organizations = [organizationA, organizationB];
            const orders = await client.query(`
                SELECT id,organization_id,service_request_id,patient_id,encounter_id,modality,body_site,status,
                       scheduled_at::text AS scheduled_at,performed_at::text AS performed_at
                FROM hms.imaging_orders WHERE organization_id=ANY($1::uuid[]) ORDER BY organization_id,id
              `, [organizations]);
            const studies = await client.query(`
                SELECT id,organization_id,imaging_order_id,patient_id,status,accession_number,study_instance_uid,
                       modality,study_date::text AS study_date,external_pacs_url,storage_reference,metadata::text AS metadata
                FROM hms.imaging_studies WHERE organization_id=ANY($1::uuid[]) ORDER BY organization_id,id
              `, [organizations]);
            const reports = await client.query(`
                SELECT id,organization_id,imaging_order_id,imaging_study_id,patient_id,encounter_id,
                       radiologist_staff_id,findings,impression,status,issued_at::text AS issued_at,
                       verified_at::text AS verified_at,is_critical,current_version,metadata::text AS metadata
                FROM hms.imaging_reports WHERE organization_id=ANY($1::uuid[]) ORDER BY organization_id,id
              `, [organizations]);
            const versions = await client.query(`
                SELECT organization_id,imaging_report_id,version_number,status,imaging_order_id,imaging_study_id,
                       patient_id,encounter_id,radiologist_staff_id,findings,impression,issued_at::text AS issued_at,
                       verified_at::text AS verified_at,is_critical,metadata::text AS metadata,changed_by_user_id,
                       correction_reason,changed_at::text AS changed_at
                FROM hms.imaging_report_versions WHERE organization_id=ANY($1::uuid[])
                ORDER BY organization_id,imaging_report_id,version_number
              `, [organizations]);
            const audits = await client.query(`
                SELECT id,organization_id,user_id,patient_id,encounter_id,action,entity_type,entity_id,
                       old_values,new_values,reason,ip_address::text AS ip_address,user_agent,request_id,
                       occurred_at::text AS occurred_at
                FROM hms.audit_logs WHERE organization_id=ANY($1::uuid[]) ORDER BY organization_id,id
              `, [organizations]);
            return { orders: orders.rows, studies: studies.rows, reports: reports.rows, versions: versions.rows, audits: audits.rows };
          };

          const beforeDenied = await snapshot();
          const correctionBody = {
            reason: 'Corrected synthetic imaging finding after final review',
            findings: 'Synthetic corrected findings; not clinical data.',
            impression: 'Synthetic corrected impression; not clinical data.',
          };
          const denied = await readResponse(await invokeCorrection(route, deniedFixture.reportId, deniedActor.authUserId, correctionBody));
          assert.equal(denied.status, 403, 'authenticated user without imaging_reports.correct receives Forbidden');
          assert.equal(denied.body.success, false);
          assert.equal(denied.body.error.code, 'ForbiddenError');
          assert.deepEqual(await snapshot(), beforeDenied,
            'missing permission leaves reports, versions, studies, orders, and both organizations audit history unchanged');

          const beforeCrossOrganization = await snapshot();
          const crossOrganization = await readResponse(await invokeCorrection(
            route, crossOrganizationFixture.reportId, correctionActor.authUserId, correctionBody,
          ));
          assert.equal(crossOrganization.status, 404, 'foreign report lookup is organization-scoped');
          assert.equal(crossOrganization.body.success, false);
          assert.equal(crossOrganization.body.error.code, 'NotFoundError');
          assert.deepEqual(await snapshot(), beforeCrossOrganization,
            'Organization A cannot change Organization B report, versions, studies, orders, or audit history');

          const beforeInvalidState = await snapshot();
          const invalidState = await readResponse(await invokeCorrection(route, invalidStateFixture.reportId, correctionActor.authUserId, correctionBody));
          assert.equal(invalidState.status, 409, 'a preliminary report cannot be corrected');
          assert.equal(invalidState.body.success, false);
          assert.equal(invalidState.body.error.code, 'ConflictError');
          assert.deepEqual(await snapshot(), beforeInvalidState,
            'invalid state leaves reports, versions, studies, orders, and audit history unchanged');

          const corrected = await readResponse(await invokeCorrection(route, successFixture.reportId, correctionActor.authUserId, correctionBody));
          assert.equal(corrected.status, 200);
          assert.equal(corrected.body.success, true);
          assert.equal(corrected.body.data.id, successFixture.reportId);
          assert.equal(corrected.body.data.imagingOrderId, successFixture.orderId);
          assert.equal(corrected.body.data.imagingStudyId, successFixture.studyId);
          assert.equal(corrected.body.data.patientId, successFixture.patientId);
          assert.equal(corrected.body.data.encounterId, successFixture.encounterId);
          assert.equal(corrected.body.data.status, 'amended');
          assert.equal(corrected.body.data.currentVersion, 2);
          assert.equal(corrected.body.data.verifiedAt, null);
          assert.equal(corrected.body.data.findings, correctionBody.findings);
          assert.equal(corrected.body.data.impression, correctionBody.impression);

          const persisted = await client.query(`
            SELECT ir.id AS report_id,ir.organization_id AS report_organization_id,ir.imaging_order_id,
                   ir.imaging_study_id,ir.patient_id AS report_patient_id,ir.encounter_id AS report_encounter_id,
                   ir.status AS report_status,ir.current_version,ir.verified_at IS NOT NULL AS report_verified_at_set,
                   ir.findings,ir.impression,ims.organization_id AS study_organization_id,
                   ims.status AS study_status,io.organization_id AS order_organization_id,io.status AS order_status
            FROM hms.imaging_reports ir
            JOIN hms.imaging_studies ims ON ims.id=ir.imaging_study_id AND ims.organization_id=ir.organization_id
            JOIN hms.imaging_orders io ON io.id=ir.imaging_order_id AND io.organization_id=ir.organization_id
            WHERE ir.id=$1 AND ir.organization_id=$2
          `, [successFixture.reportId, organizationA]);
          assert.deepEqual(persisted.rows[0], {
            report_id: successFixture.reportId,
            report_organization_id: organizationA,
            imaging_order_id: successFixture.orderId,
            imaging_study_id: successFixture.studyId,
            report_patient_id: successFixture.patientId,
            report_encounter_id: successFixture.encounterId,
            report_status: 'amended',
            current_version: 2,
            report_verified_at_set: false,
            findings: correctionBody.findings,
            impression: correctionBody.impression,
            study_organization_id: organizationA,
            study_status: 'in_reporting',
            order_organization_id: organizationA,
            order_status: 'completed',
          });

          const archived = await client.query(`
            SELECT organization_id,imaging_report_id,version_number,status,imaging_order_id,imaging_study_id,
                   patient_id,encounter_id,radiologist_staff_id,findings,impression,is_critical,metadata::text AS metadata,
                   changed_by_user_id,correction_reason
            FROM hms.imaging_report_versions
            WHERE organization_id=$1 AND imaging_report_id=$2 ORDER BY version_number
          `, [organizationA, successFixture.reportId]);
          assert.equal(archived.rowCount, 1);
          assert.deepEqual(archived.rows[0], {
            organization_id: organizationA,
            imaging_report_id: successFixture.reportId,
            version_number: 1,
            status: 'verified',
            imaging_order_id: successFixture.orderId,
            imaging_study_id: successFixture.studyId,
            patient_id: successFixture.patientId,
            encounter_id: successFixture.encounterId,
            radiologist_staff_id: null,
            findings: 'Synthetic non-clinical findings (authorized).',
            impression: 'Synthetic non-clinical impression (authorized).',
            is_critical: false,
            metadata: '{}',
            changed_by_user_id: correctionActor.appUserId,
            correction_reason: correctionBody.reason,
          });

          const correctionAudit = await client.query(`
            SELECT organization_id,user_id,action,entity_type,entity_id,patient_id,encounter_id,old_values,new_values,reason
            FROM hms.audit_logs
            WHERE organization_id=$1 AND action='RADIOLOGY_REPORT_AMENDED'
              AND entity_type='imaging_reports' AND entity_id=$2
          `, [organizationA, successFixture.reportId]);
          assert.equal(correctionAudit.rowCount, 1);
          assert.deepEqual(correctionAudit.rows[0], {
            organization_id: organizationA,
            user_id: correctionActor.appUserId,
            action: 'RADIOLOGY_REPORT_AMENDED',
            entity_type: 'imaging_reports',
            entity_id: successFixture.reportId,
            patient_id: successFixture.patientId,
            encounter_id: successFixture.encounterId,
            old_values: { status: 'verified', currentVersion: 1 },
            new_values: { status: 'amended', currentVersion: 2 },
            reason: correctionBody.reason,
          });

          return {
            authorizedStatus: corrected.status,
            missingPermissionStatus: denied.status,
            crossOrganizationStatus: crossOrganization.status,
            invalidStateStatus: invalidState.status,
            archivedVersionCount: archived.rowCount,
            auditCount: correctionAudit.rowCount,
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
    assert.equal(replay.result.authorizedStatus, 200);
    assert.equal(replay.result.missingPermissionStatus, 403);
    assert.equal(replay.result.crossOrganizationStatus, 404);
    assert.equal(replay.result.invalidStateStatus, 409);
    assert.equal(replay.result.archivedVersionCount, 1);
    assert.equal(replay.result.auditCount, 1);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
