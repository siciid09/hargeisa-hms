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
const createPermission = 'clinical_handovers.create';
const acknowledgePermission = 'clinical_handovers.acknowledge';
const signingKeyId = 'nursing-handover-local-key';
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

async function postHandover(route, authUserId, organizationId, body) {
  const token = await signedToken(authUserId);
  return route.POST(new Request('http://127.0.0.1/api/v1/nursing/handovers', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Organization-Id': organizationId,
    },
    body: JSON.stringify(body),
  }));
}

async function postAcknowledgement(route, authUserId, organizationId, handoverId) {
  const token = await signedToken(authUserId);
  return route.POST(new Request(`http://127.0.0.1/api/v1/nursing/handovers/${handoverId}/acknowledgement`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'X-Organization-Id': organizationId },
  }), { params: Promise.resolve({ handoverId }) });
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, organizationId, grants, label) {
  const authUserId = id();
  const appUserId = id();
  const staffId = id();
  const roleId = id();
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `nh-${appUserId.slice(0, 8)}`],
  );
  await client.query(`
    INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
    VALUES($1,$2,$3,$4,'Synthetic',$5,'active')
  `, [staffId, organizationId, appUserId, `NH-${staffId.slice(0, 8)}`, label]);
  await client.query(`
    INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
    VALUES($1,$2,$3,$4,true,false)
  `, [roleId, organizationId, `nh-role-${roleId.slice(0, 8)}`, `Synthetic Nursing handover ${label} role`]);
  if (grants.length) {
    const result = await client.query(`
      INSERT INTO hms.role_permissions(role_id,permission_id)
      SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])
    `, [roleId, grants]);
    assert.equal(result.rowCount, grants.length, 'clean-install replay must register each synthetic handover permission');
  }
  await client.query(`
    INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
    VALUES($1,$2,true,NULL,NULL)
  `, [appUserId, roleId]);
  return { authUserId, appUserId, staffId };
}

test('authenticated Nursing handover creation and recipient acknowledgement persist with permission and tenant boundaries', {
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
    const replay = await withDisposablePostgres({ action: async ({ client, target, targetUrl, runId }) => {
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

      const catalog = await client.query(
        'SELECT code,name,module,description FROM hms.permissions WHERE code=ANY($1::text[]) ORDER BY code',
        [[createPermission, acknowledgePermission]],
      );
      assert.equal(catalog.rowCount, 2, 'clean-install replay must register both existing Nursing handover permissions');
      assert.deepEqual(catalog.rows, [
        {
          code: 'clinical_handovers.acknowledge',
          name: 'Acknowledge Nursing handovers',
          module: 'nursing',
          description: 'Acknowledge a handover assigned to the authenticated staff member.',
        },
        {
          code: 'clinical_handovers.create',
          name: 'Create Clinical Handovers',
          module: 'nursing',
          description: 'Create clinical handovers',
        },
      ]);

      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const createRoute = await import('../src/app/api/v1/nursing/handovers/route.ts');
        const acknowledgeRoute = await import('../src/app/api/v1/nursing/handovers/[handoverId]/acknowledgement/route.ts');

        const organizationA = id();
        const organizationB = id();
        const facilityA = id();
        const facilityB = id();
        const departmentA = id();
        const departmentB = id();
        await client.query(`
          INSERT INTO hms.organizations(id,name,timezone)
          VALUES($1,$2,'UTC'),($3,$4,'UTC')
        `, [organizationA, `Synthetic handover Organization A ${organizationA}`, organizationB, `Synthetic handover Organization B ${organizationB}`]);
        await client.query(`
          INSERT INTO hms.facilities(id,organization_id,code,name,active)
          VALUES($1,$2,$3,'Synthetic handover Facility A',true),($4,$5,$6,'Synthetic handover Facility B',true)
        `, [facilityA, organizationA, `NH-${facilityA.slice(0, 8)}`, facilityB, organizationB, `NH-${facilityB.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.departments(id,facility_id,code,name,department_type,active)
          VALUES($1,$2,$3,'Synthetic Nursing A','inpatient',true),
                ($4,$5,$6,'Synthetic Nursing B','inpatient',true)
        `, [departmentA, facilityA, `NH-D-${departmentA.slice(0, 8)}`,
          departmentB, facilityB, `NH-D-${departmentB.slice(0, 8)}`]);

        const senderA = await createIdentity(client, organizationA, [createPermission], 'Sender A');
        const recipientA = await createIdentity(client, organizationA, [acknowledgePermission], 'Recipient A');
        const deniedCreatorA = await createIdentity(client, organizationA, [], 'Denied creator A');
        const deniedRecipientA = await createIdentity(client, organizationA, [], 'Denied recipient A');
        const otherRecipientA = await createIdentity(client, organizationA, [acknowledgePermission], 'Other recipient A');
        const authorizedB = await createIdentity(client, organizationB, [createPermission, acknowledgePermission], 'Authorized B');

        async function createAdmissionFixture(organizationId, facilityId, departmentId, staffId, label) {
          const patientId = id();
          const encounterId = id();
          const admissionId = id();
          await client.query(`
            INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status,metadata)
            VALUES($1,$2,$3,'Synthetic',$4,'active','{}'::jsonb)
          `, [patientId, organizationId, `NH-MRN-${patientId.slice(0, 8)}`, `Handover ${label}`]);
          await client.query(`
            INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,department_id,status,metadata)
            VALUES($1,$2,$3,$4,'inpatient',$5,'in_progress','{}'::jsonb)
          `, [encounterId, facilityId, patientId, `NH-ENC-${encounterId.slice(0, 8)}`, departmentId]);
          await client.query(`
            INSERT INTO hms.admissions(id,encounter_id,patient_id,admission_number,admitted_by_staff_id,admission_type,admitted_at,status,metadata)
            VALUES($1,$2,$3,$4,$5,'inpatient',now(),'admitted','{}'::jsonb)
          `, [admissionId, encounterId, patientId, `NH-ADM-${admissionId.slice(0, 8)}`, staffId]);
          return { patientId, encounterId, admissionId, organizationId };
        }

        const fixtureA = await createAdmissionFixture(organizationA, facilityA, departmentA, senderA.staffId, 'A');
        const fixtureB = await createAdmissionFixture(organizationB, facilityB, departmentB, authorizedB.staffId, 'B');

        async function snapshot() {
          const handovers = await client.query(`
              SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'organization_id',p.organization_id,'record',to_jsonb(ch)
              ) ORDER BY p.organization_id,ch.id),'[]'::jsonb) AS records
              FROM hms.clinical_handovers ch
              JOIN hms.patients p ON p.id=ch.patient_id
              WHERE p.organization_id=ANY($1::uuid[])
            `, [[organizationA, organizationB]]);
          const audit = await client.query(`
              SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.organization_id,a.occurred_at,a.id),'[]'::jsonb) AS records
              FROM hms.audit_logs a
              WHERE a.organization_id=ANY($1::uuid[])
            `, [[organizationA, organizationB]]);
          return { handovers: handovers.rows[0].records, auditHistory: audit.rows[0].records };
        }

        const validBody = {
          patientId: fixtureA.patientId,
          encounterId: fixtureA.encounterId,
          admissionId: fixtureA.admissionId,
          departmentId: departmentA,
          toStaffId: recipientA.staffId,
          handoverType: 'nursing_shift',
          situation: 'Synthetic handover verification only',
          background: 'Synthetic background',
          assessment: 'Synthetic assessment',
          recommendation: 'Synthetic recommendation',
          pendingItems: 'Synthetic pending item',
        };
        const createdResponse = await readResponse(await postHandover(createRoute, senderA.authUserId, organizationA, validBody));
        assert.equal(createdResponse.status, 201);
        assert.equal(createdResponse.body.success, true);
        const handoverId = createdResponse.body.data.id;
        assert.ok(handoverId);

        const persistedCreated = await client.query(`
          SELECT ch.id,ch.patient_id,ch.encounter_id,ch.admission_id,ch.department_id,ch.from_staff_id,ch.to_staff_id,
                 ch.handover_type,ch.situation,ch.background,ch.assessment,ch.recommendation,ch.pending_items,
                 ch.handed_over_at,ch.acknowledged_at,p.organization_id
          FROM hms.clinical_handovers ch
          JOIN hms.patients p ON p.id=ch.patient_id
          WHERE ch.id=$1
        `, [handoverId]);
        assert.equal(persistedCreated.rowCount, 1);
        assert.deepEqual({
          ...persistedCreated.rows[0],
          handed_over_at: persistedCreated.rows[0].handed_over_at instanceof Date
            ? persistedCreated.rows[0].handed_over_at.toISOString()
            : new Date(persistedCreated.rows[0].handed_over_at).toISOString(),
        }, {
          id: handoverId,
          patient_id: fixtureA.patientId,
          encounter_id: fixtureA.encounterId,
          admission_id: fixtureA.admissionId,
          department_id: departmentA,
          from_staff_id: senderA.staffId,
          to_staff_id: recipientA.staffId,
          handover_type: 'nursing_shift',
          situation: validBody.situation,
          background: validBody.background,
          assessment: validBody.assessment,
          recommendation: validBody.recommendation,
          pending_items: validBody.pendingItems,
          handed_over_at: new Date(persistedCreated.rows[0].handed_over_at).toISOString(),
          acknowledged_at: null,
          organization_id: organizationA,
        });

        const createdAudit = await client.query(`
          SELECT organization_id,user_id,action,entity_type,entity_id,patient_id,encounter_id,
                 new_values->>'acknowledged' AS acknowledged,
                 new_values->>'handoverType' AS handover_type
          FROM hms.audit_logs
          WHERE entity_id=$1 AND action='NURSING_HANDOVER_CREATED'
        `, [handoverId]);
        assert.equal(createdAudit.rowCount, 1);
        assert.deepEqual(createdAudit.rows[0], {
          organization_id: organizationA,
          user_id: senderA.appUserId,
          action: 'NURSING_HANDOVER_CREATED',
          entity_type: 'clinical_handovers',
          entity_id: handoverId,
          patient_id: fixtureA.patientId,
          encounter_id: fixtureA.encounterId,
          acknowledged: 'false',
          handover_type: 'nursing_shift',
        });

        const beforeDeniedCreate = await snapshot();
        const deniedCreate = await readResponse(await postHandover(createRoute, deniedCreatorA.authUserId, organizationA, validBody));
        assert.equal(deniedCreate.status, 403);
        assert.equal(deniedCreate.body.success, false);
        assert.equal(deniedCreate.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), beforeDeniedCreate, 'missing create permission must not change handover rows or audit history');

        const beforeForeignCreate = await snapshot();
        const foreignCreate = await readResponse(await postHandover(createRoute, authorizedB.authUserId, organizationB, validBody));
        assert.equal(foreignCreate.status, 404);
        assert.equal(foreignCreate.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), beforeForeignCreate, 'Organization B cannot create a handover against Organization A records');

        const beforeForeignPatientAssociation = await snapshot();
        const foreignPatientAssociation = await readResponse(await postHandover(createRoute, senderA.authUserId, organizationA, {
          ...validBody,
          patientId: fixtureB.patientId,
          encounterId: fixtureB.encounterId,
          admissionId: fixtureB.admissionId,
        }));
        assert.equal(foreignPatientAssociation.status, 404);
        assert.equal(foreignPatientAssociation.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), beforeForeignPatientAssociation, 'an Organization A sender cannot link an Organization B patient');

        const beforeForeignEncounterAssociation = await snapshot();
        const foreignEncounterAssociation = await readResponse(await postHandover(createRoute, senderA.authUserId, organizationA, {
          ...validBody,
          encounterId: fixtureB.encounterId,
          admissionId: fixtureB.admissionId,
        }));
        assert.equal(foreignEncounterAssociation.status, 404);
        assert.equal(foreignEncounterAssociation.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), beforeForeignEncounterAssociation, 'an Organization A handover cannot link an Organization B encounter');

        const beforeRecipientScope = await snapshot();
        const foreignRecipientCreate = await readResponse(await postHandover(createRoute, senderA.authUserId, organizationA, {
          ...validBody,
          toStaffId: authorizedB.staffId,
        }));
        assert.equal(foreignRecipientCreate.status, 404);
        assert.equal(foreignRecipientCreate.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), beforeRecipientScope, 'a recipient from another organization cannot be linked');

        const beforeAssociationMismatch = await snapshot();
        const mismatchedAdmissionCreate = await readResponse(await postHandover(createRoute, senderA.authUserId, organizationA, {
          ...validBody,
          admissionId: fixtureB.admissionId,
        }));
        assert.equal(mismatchedAdmissionCreate.status, 404);
        assert.equal(mismatchedAdmissionCreate.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), beforeAssociationMismatch, 'a mismatched patient/admission association cannot be persisted');

        const beforeSpoofAttempt = await snapshot();
        const spoofAttempt = await readResponse(await postHandover(createRoute, senderA.authUserId, organizationA, {
          ...validBody,
          fromStaffId: otherRecipientA.staffId,
        }));
        assert.equal(spoofAttempt.status, 400);
        assert.equal(spoofAttempt.body.success, false);
        assert.equal(spoofAttempt.body.error.code, 'ValidationError');
        assert.deepEqual(await snapshot(), beforeSpoofAttempt, 'the strict handover schema rejects caller-supplied sender attribution');

        const beforeDeniedAck = await snapshot();
        const deniedAck = await readResponse(await postAcknowledgement(acknowledgeRoute, deniedRecipientA.authUserId, organizationA, handoverId));
        assert.equal(deniedAck.status, 403);
        assert.equal(deniedAck.body.success, false);
        assert.equal(deniedAck.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), beforeDeniedAck, 'missing acknowledgement permission must not change the handover or audit history');

        const beforeWrongRecipient = await snapshot();
        const wrongRecipient = await readResponse(await postAcknowledgement(acknowledgeRoute, otherRecipientA.authUserId, organizationA, handoverId));
        assert.equal(wrongRecipient.status, 409);
        assert.equal(wrongRecipient.body.error.code, 'ConflictError');
        assert.deepEqual(await snapshot(), beforeWrongRecipient, 'a non-recipient with permission cannot acknowledge the handover');

        const beforeForeignAck = await snapshot();
        const foreignAck = await readResponse(await postAcknowledgement(acknowledgeRoute, authorizedB.authUserId, organizationB, handoverId));
        assert.equal(foreignAck.status, 404);
        assert.equal(foreignAck.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), beforeForeignAck, 'Organization B cannot discover or acknowledge Organization A handovers');

        const acknowledgedResponse = await readResponse(await postAcknowledgement(acknowledgeRoute, recipientA.authUserId, organizationA, handoverId));
        assert.equal(acknowledgedResponse.status, 200);
        assert.equal(acknowledgedResponse.body.success, true);
        assert.equal(acknowledgedResponse.body.data.id, handoverId);
        assert.ok(acknowledgedResponse.body.data.acknowledged_at);

        const persistedAcknowledged = await client.query(`
          SELECT ch.id,ch.patient_id,ch.encounter_id,ch.admission_id,ch.from_staff_id,ch.to_staff_id,
                 ch.acknowledged_at,p.organization_id
          FROM hms.clinical_handovers ch JOIN hms.patients p ON p.id=ch.patient_id
          WHERE ch.id=$1
        `, [handoverId]);
        assert.equal(persistedAcknowledged.rowCount, 1);
        assert.ok(persistedAcknowledged.rows[0].acknowledged_at);
        assert.equal(persistedAcknowledged.rows[0].to_staff_id, recipientA.staffId);
        assert.equal(persistedAcknowledged.rows[0].from_staff_id, senderA.staffId);
        assert.equal(persistedAcknowledged.rows[0].organization_id, organizationA);

        const acknowledgedAudit = await client.query(`
          SELECT organization_id,user_id,action,entity_type,entity_id,patient_id,encounter_id,
                 old_values->>'acknowledged' AS old_acknowledged,
                 new_values->>'acknowledged' AS new_acknowledged
          FROM hms.audit_logs
          WHERE entity_id=$1 AND action='NURSING_HANDOVER_ACKNOWLEDGED'
        `, [handoverId]);
        assert.equal(acknowledgedAudit.rowCount, 1);
        assert.deepEqual(acknowledgedAudit.rows[0], {
          organization_id: organizationA,
          user_id: recipientA.appUserId,
          action: 'NURSING_HANDOVER_ACKNOWLEDGED',
          entity_type: 'clinical_handovers',
          entity_id: handoverId,
          patient_id: fixtureA.patientId,
          encounter_id: fixtureA.encounterId,
          old_acknowledged: 'false',
          new_acknowledged: 'true',
        });

        const auditHistory = await client.query(`
          SELECT action,user_id,organization_id,entity_id
          FROM hms.audit_logs
          WHERE entity_id=$1 AND action IN ('NURSING_HANDOVER_CREATED','NURSING_HANDOVER_ACKNOWLEDGED')
          ORDER BY CASE action
            WHEN 'NURSING_HANDOVER_CREATED' THEN 1
            WHEN 'NURSING_HANDOVER_ACKNOWLEDGED' THEN 2
            ELSE 3 END,id
        `, [handoverId]);
        assert.deepEqual(auditHistory.rows, [
          { action: 'NURSING_HANDOVER_CREATED', user_id: senderA.appUserId, organization_id: organizationA, entity_id: handoverId },
          { action: 'NURSING_HANDOVER_ACKNOWLEDGED', user_id: recipientA.appUserId, organization_id: organizationA, entity_id: handoverId },
        ]);

        const afterAck = await snapshot();
        const repeatedAck = await readResponse(await postAcknowledgement(acknowledgeRoute, recipientA.authUserId, organizationA, handoverId));
        assert.equal(repeatedAck.status, 200);
        assert.equal(repeatedAck.body.data.id, handoverId);
        assert.deepEqual(await snapshot(), afterAck, 'repeated recipient acknowledgement must not add audit or mutate the handover again');

        return {
          createdStatus: createdResponse.status,
          acknowledgedStatus: acknowledgedResponse.status,
          deniedCreateStatus: deniedCreate.status,
          deniedAckStatus: deniedAck.status,
          wrongRecipientStatus: wrongRecipient.status,
          foreignCreateStatus: foreignCreate.status,
          foreignAckStatus: foreignAck.status,
          handoverId,
          senderStaffId: persistedCreated.rows[0].from_staff_id,
          recipientStaffId: persistedAcknowledged.rows[0].to_staff_id,
          creationAuditCount: createdAudit.rowCount,
          acknowledgementAuditCount: acknowledgedAudit.rowCount,
          finalAuditCount: auditHistory.rowCount,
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
    } });

    assert.equal(replay.cleaned, true, 'the run-owned disposable database must be removed');
    assert.equal(replay.host, '127.0.0.1');
    assert.equal(replay.port, 5433);
    assert.equal(replay.result.createdStatus, 201);
    assert.equal(replay.result.acknowledgedStatus, 200);
    assert.equal(replay.result.deniedCreateStatus, 403);
    assert.equal(replay.result.deniedAckStatus, 403);
    assert.equal(replay.result.wrongRecipientStatus, 409);
    assert.equal(replay.result.foreignCreateStatus, 404);
    assert.equal(replay.result.foreignAckStatus, 404);
    assert.ok(replay.result.handoverId);
    assert.ok(replay.result.senderStaffId);
    assert.ok(replay.result.recipientStaffId);
    assert.equal(replay.result.creationAuditCount, 1);
    assert.equal(replay.result.acknowledgementAuditCount, 1);
    assert.equal(replay.result.finalAuditCount, 2);
  } finally {
    if (globalForDatabase.pgPool === undefined && previousPool !== undefined) globalForDatabase.pgPool = previousPool;
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
  }
});
