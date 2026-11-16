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
const signingKeyId = 'imaging-report-verification-local-key';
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

async function invokeVerify(route, reportId, authUserId) {
  const token = await signedToken(authUserId);
  return route.POST(new Request(`http://127.0.0.1/api/v1/imaging-reports/${reportId}/verify`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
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
    [appUserId, authUserId, `irv-${appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Imaging Verifier','active')`,
    [staffId, organizationId, appUserId, `IRV-${staffId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,$4,true,false)`,
    [roleId, organizationId, `imaging-verifier-${roleId.slice(0, 8)}`, 'Synthetic Imaging Verifier'],
  );
  if (grant) {
    const result = await client.query(
      `INSERT INTO hms.role_permissions(role_id,permission_id)
       SELECT $1,p.id FROM hms.permissions p WHERE p.code='imaging_reports.verify'`,
      [roleId],
    );
    assert.equal(result.rowCount, 1, 'clean-install replay must register imaging_reports.verify');
  }
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
     VALUES($1,$2,true,NULL,NULL)`,
    [appUserId, roleId],
  );
  return { authUserId, appUserId, staffId };
}

test('authenticated Imaging report verification persists lifecycle, audit, and organization boundaries', {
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
          SELECT code,name,module,description FROM hms.permissions WHERE code='imaging_reports.verify'
        `);
        assert.deepEqual(permission.rows, [{
          code: 'imaging_reports.verify',
          name: 'Verify imaging reports',
          module: 'imaging',
          description: 'Verify and finalize a preliminary imaging report.',
        }], 'clean-install replay provides the exact existing Imaging verification permission');

        process.env.DATABASE_URL = targetUrl;
        const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
        if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
        else delete process.env.DATABASE_CA_FILE;
        delete globalForDatabase.pgPool;

        let pool;
        try {
          ({ pool } = await import('../src/lib/database.ts'));
          const route = await import('../src/app/api/v1/imaging-reports/[imagingReportId]/verify/route.ts');
          const encounters = await import('../src/modules/encounters/encounter.service.ts');
          const serviceRequests = await import('../src/modules/service-requests/service-request.service.ts');
          const imaging = await import('../src/modules/imaging-workflow/imaging-workflow.service.ts');

          const organizationA = id();
          const organizationB = id();
          await client.query('INSERT INTO hms.organizations(id,name,timezone) VALUES($1,$2,$3),($4,$5,$6)', [
            organizationA, `Synthetic Imaging Verify A ${organizationA}`, 'UTC',
            organizationB, `Synthetic Imaging Verify B ${organizationB}`, 'UTC',
          ]);
          const authorizedA = await createIdentity(client, { organizationId: organizationA, grant: true });
          const deniedA = await createIdentity(client, { organizationId: organizationA, grant: false });
          const authorizedB = await createIdentity(client, { organizationId: organizationB, grant: true });

          const facilityId = id();
          const patientId = id();
          await client.query(`
            INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES($1,$2,$3,$4,true)
          `, [facilityId, organizationA, `IRV-F-${facilityId.slice(0, 8)}`, 'Synthetic Imaging Verification Facility']);
          await client.query(`
            INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status,metadata)
            VALUES($1,$2,$3,'Synthetic','Imaging Verification Patient','active','{}'::jsonb)
          `, [patientId, organizationA, `IRV-MRN-${patientId.slice(0, 8)}`]);
          const encounter = await encounters.createEncounterService(organizationA, {
            facilityId,
            patientId,
            encounterNumber: `IRV-ENC-${id()}`,
            encounterType: 'outpatient',
            serviceType: 'imaging',
            status: 'planned',
            reasonForVisit: 'Synthetic Imaging verification integration fixture',
          }, authorizedA.authUserId);

          async function createPreliminaryReport(label) {
            const request = await serviceRequests.createServiceRequestService(organizationA, {
              facilityId,
              patientId,
              encounterId: encounter.id,
              requestNumber: `IRV-SR-${id()}`,
              requestType: 'imaging',
              category: 'imaging',
              serviceCode: `SYN-IRV-${label}`,
              serviceName: `Synthetic Imaging verification ${label}`,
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
              accessionNumber: `IRV-ACC-${id()}`,
              modality: 'synthetic',
            });
            const report = await imaging.createImagingReport(organizationA, authorizedA.authUserId, {
              imagingStudyId: study.id,
              findings: `Synthetic non-clinical findings (${label}).`,
              impression: `Synthetic non-clinical impression (${label}).`,
            });
            assert.equal(report.status, 'draft');
            assert.equal((await imaging.markReportPreliminary(organizationA, authorizedA.authUserId, report.id)).status, 'preliminary');
            return { orderId: order.id, studyId: study.id, reportId: report.id };
          }

          const successFixture = await createPreliminaryReport('authorized');
          const deniedFixture = await createPreliminaryReport('missing-permission');
          const crossOrganizationFixture = await createPreliminaryReport('cross-organization');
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
            const audits = await client.query(`
                SELECT id,organization_id,user_id,patient_id,encounter_id,action,entity_type,entity_id,
                       old_values,new_values,reason,ip_address::text AS ip_address,user_agent,request_id,
                       occurred_at::text AS occurred_at
                FROM hms.audit_logs WHERE organization_id=ANY($1::uuid[]) ORDER BY organization_id,id
              `, [organizations]);
            return { orders: orders.rows, studies: studies.rows, reports: reports.rows, audits: audits.rows };
          };

          const beforeDenied = await snapshot();
          const denied = await readResponse(await invokeVerify(route, deniedFixture.reportId, deniedA.authUserId));
          assert.equal(denied.status, 403, 'authenticated user without imaging_reports.verify receives Forbidden');
          assert.equal(denied.body.success, false);
          assert.equal(denied.body.error.code, 'ForbiddenError');
          assert.deepEqual(await snapshot(), beforeDenied,
            'missing permission leaves Imaging reports, studies, orders, and both organizations’ audit history unchanged');

          const beforeCrossOrganization = await snapshot();
          const crossOrganization = await readResponse(await invokeVerify(
            route, crossOrganizationFixture.reportId, authorizedB.authUserId,
          ));
          assert.equal(crossOrganization.status, 404, 'foreign report lookup is organization-scoped');
          assert.equal(crossOrganization.body.success, false);
          assert.equal(crossOrganization.body.error.code, 'NotFoundError');
          assert.deepEqual(await snapshot(), beforeCrossOrganization,
            'Organization B cannot change Organization A report, study, order, or audit state');

          const verified = await readResponse(await invokeVerify(route, successFixture.reportId, authorizedA.authUserId));
          assert.equal(verified.status, 200);
          assert.equal(verified.body.success, true);
          assert.equal(verified.body.data.id, successFixture.reportId);
          assert.equal(verified.body.data.imagingOrderId, successFixture.orderId);
          assert.equal(verified.body.data.imagingStudyId, successFixture.studyId);
          assert.equal(verified.body.data.patientId, patientId);
          assert.equal(verified.body.data.status, 'verified');
          assert.equal(verified.body.data.orderCompleted, true);
          assert.ok(verified.body.data.verifiedAt);

          const persisted = await client.query(`
            SELECT ir.id AS report_id,ir.organization_id AS report_organization_id,ir.imaging_order_id,
                   ir.imaging_study_id,ir.patient_id AS report_patient_id,ir.encounter_id AS report_encounter_id,
                   ir.status AS report_status,ir.verified_at IS NOT NULL AS report_verified_at_set,
                   ir.findings,ir.impression,ims.organization_id AS study_organization_id,
                   ims.status AS study_status,io.organization_id AS order_organization_id,
                   io.status AS order_status,io.performed_at IS NOT NULL AS order_performed_at_set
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
            report_patient_id: patientId,
            report_encounter_id: encounter.id,
            report_status: 'verified',
            report_verified_at_set: true,
            findings: 'Synthetic non-clinical findings (authorized).',
            impression: 'Synthetic non-clinical impression (authorized).',
            study_organization_id: organizationA,
            study_status: 'reported',
            order_organization_id: organizationA,
            order_status: 'completed',
            order_performed_at_set: true,
          });

          const verificationAudit = await client.query(`
            SELECT organization_id,user_id,action,entity_type,entity_id,old_values,new_values
            FROM hms.audit_logs
            WHERE organization_id=$1 AND (
              (action='RADIOLOGY_REPORT_VERIFIED' AND entity_type='imaging_reports' AND entity_id=$2)
              OR (action='RADIOLOGY_ORDER_COMPLETED' AND entity_type='imaging_orders' AND entity_id=$3)
            ) ORDER BY action
          `, [organizationA, successFixture.reportId, successFixture.orderId]);
          assert.equal(verificationAudit.rowCount, 2, 'report verification and completion of its fully reported order are audited');
          assert.ok(verificationAudit.rows.every((event) => event.user_id === authorizedA.appUserId));
          assert.deepEqual(verificationAudit.rows.map((event) => ({
            action: event.action,
            entity_type: event.entity_type,
            entity_id: event.entity_id,
            old_values: event.old_values,
            new_values: event.new_values,
          })), [
            {
              action: 'RADIOLOGY_ORDER_COMPLETED',
              entity_type: 'imaging_orders',
              entity_id: successFixture.orderId,
              old_values: { status: 'performed' },
              new_values: { status: 'completed' },
            },
            {
              action: 'RADIOLOGY_REPORT_VERIFIED',
              entity_type: 'imaging_reports',
              entity_id: successFixture.reportId,
              old_values: { status: 'preliminary', currentVersion: 1 },
              new_values: {
                status: 'verified',
                verifiedAt: verified.body.data.verifiedAt,
                currentVersion: 1,
              },
            },
          ]);

          return {
            authorizedStatus: verified.status,
            missingPermissionStatus: denied.status,
            crossOrganizationStatus: crossOrganization.status,
            reportId: successFixture.reportId,
            studyId: successFixture.studyId,
            orderId: successFixture.orderId,
            auditCount: verificationAudit.rowCount,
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
    assert.equal(replay.result.auditCount, 2);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
