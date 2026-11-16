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
import { TRANSFUSION_CHECKS } from '../src/modules/blood-workflow/blood-workflow.rules.mjs';

register('./helpers/dietary-ts-loader.mjs', import.meta.url);

const id = () => randomUUID();
const startPermission = 'blood_transfusions.start';
const signingKeyId = 'blood-transfusion-start-local-key';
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

async function startTransfusion(route, authUserId, facilityId, transfusionId, key, expectedVersion = 1) {
  const token = await signedToken(authUserId);
  const response = await route.POST(new Request(`http://127.0.0.1/api/v1/blood-workflow/transfusions/${transfusionId}/start`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Facility-Id': facilityId,
      'Idempotency-Key': key,
    },
    body: JSON.stringify({ expectedVersion }),
  }), { params: Promise.resolve({ path: ['transfusions', transfusionId, 'start'] }) });
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, organizationId, grants, label) {
  const authUserId = id();
  const appUserId = id();
  const staffId = id();
  const roleId = id();
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `bts-${appUserId.slice(0, 8)}`],
  );
  await client.query(`
    INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
    VALUES($1,$2,$3,$4,'Synthetic',$5,'active')
  `, [staffId, organizationId, appUserId, `BTS-${staffId.slice(0, 8)}`, label]);
  await client.query(`
    INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
    VALUES($1,$2,$3,$4,true,false)
  `, [roleId, organizationId, `bts-role-${roleId.slice(0, 8)}`, `Synthetic ${label} role`]);
  if (grants.length) {
    const grant = await client.query(`
      INSERT INTO hms.role_permissions(role_id,permission_id)
      SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])
    `, [roleId, grants]);
    assert.equal(grant.rowCount, grants.length, 'clean-install replay must register each existing permission');
  }
  await client.query(`
    INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
    VALUES($1,$2,true,NULL,NULL)
  `, [appUserId, roleId]);
  return { authUserId, appUserId, staffId };
}

test('authenticated Blood Bank transfusion start enforces readiness, permission, tenant scope and idempotency', {
  skip: !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL
    && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const seedDiscovery = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  assert.ok(migrations.some((migration) => migration.name === '20261003_blood_bank_transfusion_workflow.sql'),
    'the post-baseline transfusion migration must be discovered for clean-install replay');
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
        'SELECT code,name,module,description FROM hms.permissions WHERE code=$1',
        [startPermission],
      );
      assert.equal(catalog.rowCount, 1, 'clean-install replay must register blood_transfusions.start');
      assert.deepEqual(catalog.rows[0], {
        code: 'blood_transfusions.start',
        name: 'Start Transfusions',
        module: 'Blood Bank',
        description: 'Start administration',
      });

      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const route = await import('../src/app/api/v1/blood-workflow/[...path]/route.ts');
        const blood = await import('../src/modules/blood-workflow/blood-workflow.service.ts');

        const organizationA = id();
        const organizationB = id();
        const facilityA = id();
        const facilityB = id();
        await client.query(`
          INSERT INTO hms.organizations(id,name,timezone)
          VALUES($1,$2,'UTC'),($3,$4,'UTC')
        `, [organizationA, `Synthetic transfusion organization A ${organizationA}`, organizationB, `Synthetic transfusion organization B ${organizationB}`]);
        await client.query(`
          INSERT INTO hms.facilities(id,organization_id,code,name,active)
          VALUES($1,$2,$3,'Synthetic transfusion facility A',true),($4,$5,$6,'Synthetic transfusion facility B',true)
        `, [facilityA, organizationA, `BTS-${facilityA.slice(0, 8)}`, facilityB, organizationB, `BTS-${facilityB.slice(0, 8)}`]);

        const authorizedA = await createIdentity(client, organizationA, [startPermission], 'Authorized A');
        const deniedA = await createIdentity(client, organizationA, [], 'Denied A');
        const authorizedB = await createIdentity(client, organizationB, [startPermission], 'Authorized B');
        const patientId = id();
        const encounterId = id();
        await client.query(`
          INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status,metadata)
          VALUES($1,$2,$3,'Synthetic','Transfusion patient','active','{}'::jsonb)
        `, [patientId, organizationA, `BTS-MRN-${patientId.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata)
          VALUES($1,$2,$3,$4,'inpatient','in_progress','{}'::jsonb)
        `, [encounterId, facilityA, patientId, `BTS-ENC-${encounterId.slice(0, 8)}`]);

        const scopeA = { organizationId: organizationA, userId: authorizedA.authUserId };
        let keyCounter = 0;
        const fixtureKey = (label) => `bts-fixture-${++keyCounter}-${label}`;
        const fixtureMutate = (fn, ...args) => fn(scopeA, facilityA, ...args);
        await fixtureMutate(blood.manageBloodPolicy, fixtureKey('screen-policy'), {
          policyKey: 'donation_screening',
          configuration: { requiredTestCodes: ['synthetic-screen'], qualifyingInterpretations: ['nonreactive'] },
        });
        await fixtureMutate(blood.manageBloodPolicy, fixtureKey('distinct-policy'), {
          policyKey: 'identity_verification',
          configuration: { requireDistinctVerifiers: false },
        });
        const donor = await fixtureMutate(blood.createDonor, fixtureKey('donor'), {
          donorNumber: `BTS-DON-${id().slice(0, 8)}`,
          fullName: 'Synthetic Blood Bank Donor',
        });
        await fixtureMutate(blood.assessDonor, donor.id, fixtureKey('donor-eligibility'), {
          eligibilityStatus: 'eligible',
          effectiveUntil: new Date(Date.now() + 30 * 86_400_000).toISOString(),
          expectedVersion: 1,
        });
        const donation = await fixtureMutate(blood.createDonation, fixtureKey('donation'), {
          donorId: donor.id,
          donationType: 'whole_blood',
          collectedAt: new Date(Date.now() - 60_000).toISOString(),
          volumeMl: 450,
        });
        await fixtureMutate(blood.recordDonationScreening, donation.id, fixtureKey('screening'), {
          testCode: 'synthetic-screen',
          externalResultReference: 'SYNTHETIC-BLOOD-SCREEN',
          result: 'negative',
          interpretation: 'nonreactive',
          status: 'completed',
          performedAt: new Date().toISOString(),
        });
        await fixtureMutate(blood.qualifyDonation, donation.id, fixtureKey('qualification'), {
          decision: 'qualified',
          expectedVersion: 2,
        });

        async function createReadyFixture(label, checksToPass = TRANSFUSION_CHECKS) {
          const unit = await fixtureMutate(blood.createBloodUnit, fixtureKey(`${label}-unit`), {
            donationId: donation.id,
            unitNumber: `BTS-UNIT-${id().slice(0, 8)}`,
            componentType: 'red_cell_product',
            aboGroup: 'A',
            rhD: true,
            collectedAt: new Date(Date.now() - 120_000).toISOString(),
            expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
          });
          const reviewed = await fixtureMutate(blood.recordUnitReview, unit.id, fixtureKey(`${label}-unit-review`), {
            decision: 'qualified',
            expectedVersion: 1,
          });
          const released = await fixtureMutate(blood.changeUnitState, unit.id, 'release', fixtureKey(`${label}-unit-release`), {
            expectedVersion: reviewed.version,
          });
          const request = await fixtureMutate(blood.createBloodRequest, fixtureKey(`${label}-request`), {
            patientId,
            encounterId,
            componentType: 'red_cell_product',
            quantityUnits: 1,
            priority: 'routine',
            reason: `Synthetic ${label} transfusion-start integration fixture`,
          });
          await fixtureMutate(blood.decideRequest, request.id, 'approve', fixtureKey(`${label}-approve`), { expectedVersion: 1 });
          await fixtureMutate(blood.reserveUnit, unit.id, fixtureKey(`${label}-reserve`), {
            bloodRequestId: request.id,
            expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
            expectedVersion: released.version,
          });
          const crossmatch = await fixtureMutate(blood.recordCrossmatch, fixtureKey(`${label}-crossmatch`), {
            bloodRequestId: request.id,
            bloodUnitId: unit.id,
            sampleReference: `SYN-${label}-SAMPLE`,
            externalResultReference: `SYN-${label}-CROSSMATCH`,
            aboGroup: 'A',
            rhD: true,
            methodReference: 'Synthetic fixture method',
            compatibilityInterpretation: 'compatible',
            validUntil: new Date(Date.now() + 24 * 60 * 60_000).toISOString(),
          });
          await fixtureMutate(blood.finalizeCrossmatch, crossmatch.id, fixtureKey(`${label}-finalize-crossmatch`), { expectedVersion: 1 });
          const issue = await fixtureMutate(blood.issueBloodUnit, unit.id, fixtureKey(`${label}-issue`), {
            bloodRequestId: request.id,
            expectedVersion: released.version + 1,
          });
          await fixtureMutate(blood.receiveIssue, issue.id, fixtureKey(`${label}-receive`), {
            condition: 'acceptable',
            receivingArea: 'Synthetic test ward',
          });
          const transfusion = await fixtureMutate(blood.createTransfusion, fixtureKey(`${label}-transfusion`), {
            bloodIssueId: issue.id,
            clinicalLocation: 'Synthetic test location',
          });
          for (const checkCode of checksToPass) {
            await fixtureMutate(blood.recordTransfusionVerification, transfusion.id, fixtureKey(`${label}-check-${checkCode}`), {
              checkCode,
              passed: true,
              evidenceReference: `SYN-${label}-${checkCode}`,
            });
          }
          return { id: transfusion.id, bloodIssueId: issue.id, patientId, encounterId };
        }

        const authorizedFixture = await createReadyFixture('authorized');
        const incompleteFixture = await createReadyFixture('incomplete', TRANSFUSION_CHECKS.slice(0, -1));
        const deniedFixture = await createReadyFixture('denied');
        const crossOrganizationFixture = await createReadyFixture('cross-organization');

        async function snapshot() {
          const transfusions = await client.query(`
              SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.organization_id,t.id),'[]'::jsonb) AS records
              FROM hms.blood_transfusions t WHERE t.organization_id=ANY($1::uuid[])
            `, [[organizationA, organizationB]]);
          const verifications = await client.query(`
              SELECT COALESCE(jsonb_agg(to_jsonb(v) ORDER BY v.transfusion_id,v.check_code,v.id),'[]'::jsonb) AS records
              FROM hms.blood_transfusion_verifications v
              JOIN hms.blood_transfusions t ON t.id=v.transfusion_id
              WHERE t.organization_id=ANY($1::uuid[])
            `, [[organizationA, organizationB]]);
          const actionRequests = await client.query(`
              SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.organization_id,r.actor_user_id,r.id),'[]'::jsonb) AS records
              FROM hms.blood_action_requests r
              WHERE r.organization_id=ANY($1::uuid[]) AND r.operation='blood_transfusion.start'
            `, [[organizationA, organizationB]]);
          const auditHistory = await client.query(`
              SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.organization_id,a.occurred_at,a.id),'[]'::jsonb) AS records
              FROM hms.audit_logs a
              WHERE a.organization_id=ANY($1::uuid[]) AND a.action LIKE 'blood_transfusion.%'
            `, [[organizationA, organizationB]]);
          return {
            transfusions: transfusions.rows[0].records,
            verifications: verifications.rows[0].records,
            actionRequests: actionRequests.rows[0].records,
            auditHistory: auditHistory.rows[0].records,
          };
        }

        const startKey = `bts-start-authorized-${id()}`;
        const authorizedResponse = await startTransfusion(route, authorizedA.authUserId, facilityA, authorizedFixture.id, startKey);
        assert.equal(authorizedResponse.status, 201);
        assert.equal(authorizedResponse.body.success, true);
        assert.deepEqual(authorizedResponse.body.data, {
          id: authorizedFixture.id,
          resourceType: 'blood_transfusion',
          status: 'in_progress',
          version: 2,
        });

        const persisted = await client.query(`
          SELECT id,organization_id,facility_id,blood_issue_id,patient_id,encounter_id,status,
                 started_at,version,administering_staff_id,administering_user_id
          FROM hms.blood_transfusions WHERE id=$1::uuid
        `, [authorizedFixture.id]);
        assert.equal(persisted.rowCount, 1);
        assert.deepEqual(persisted.rows[0], {
          id: authorizedFixture.id,
          organization_id: organizationA,
          facility_id: facilityA,
          blood_issue_id: authorizedFixture.bloodIssueId,
          patient_id: patientId,
          encounter_id: encounterId,
          status: 'in_progress',
          started_at: persisted.rows[0].started_at,
          version: 2,
          administering_staff_id: authorizedA.staffId,
          administering_user_id: authorizedA.appUserId,
        });
        assert.ok(persisted.rows[0].started_at instanceof Date || Number.isFinite(new Date(persisted.rows[0].started_at).getTime()));

        const startAudit = await client.query(`
          SELECT organization_id,user_id,action,entity_type,entity_id,patient_id,encounter_id,
                 new_values->>'status' AS status,new_values->>'actorStaffId' AS actor_staff_id,
                 new_values->>'facilityId' AS facility_id
          FROM hms.audit_logs
          WHERE organization_id=$1::uuid AND entity_id=$2::uuid AND action='blood_transfusion.start'
        `, [organizationA, authorizedFixture.id]);
        assert.equal(startAudit.rowCount, 1);
        assert.deepEqual(startAudit.rows[0], {
          organization_id: organizationA,
          user_id: authorizedA.appUserId,
          action: 'blood_transfusion.start',
          entity_type: 'blood_transfusion',
          entity_id: authorizedFixture.id,
          patient_id: patientId,
          encounter_id: encounterId,
          status: 'in_progress',
          actor_staff_id: authorizedA.staffId,
          facility_id: facilityA,
        });
        const successfulAction = await client.query(`
          SELECT organization_id,facility_id,actor_user_id,operation,idempotency_key,status,
                 resource_type,resource_id,outcome
          FROM hms.blood_action_requests
          WHERE organization_id=$1::uuid AND actor_user_id=$2::uuid AND operation='blood_transfusion.start' AND idempotency_key=$3
        `, [organizationA, authorizedA.appUserId, startKey]);
        assert.equal(successfulAction.rowCount, 1);
        assert.equal(successfulAction.rows[0].status, 'completed');
        assert.equal(successfulAction.rows[0].resource_type, 'blood_transfusion');
        assert.equal(successfulAction.rows[0].resource_id, authorizedFixture.id);
        assert.deepEqual(successfulAction.rows[0].outcome, authorizedResponse.body.data);

        const replayResponse = await startTransfusion(route, authorizedA.authUserId, facilityA, authorizedFixture.id, startKey);
        assert.equal(replayResponse.status, 201, 'an identical idempotent retry returns the stored success');
        assert.deepEqual(replayResponse.body.data, authorizedResponse.body.data);
        assert.equal((await client.query(`
          SELECT count(*)::int AS count FROM hms.audit_logs
          WHERE organization_id=$1::uuid AND entity_id=$2::uuid AND action='blood_transfusion.start'
        `, [organizationA, authorizedFixture.id])).rows[0].count, 1, 'idempotent replay does not duplicate the audit event');

        const incompleteBefore = await snapshot();
        const incompleteResponse = await startTransfusion(route, authorizedA.authUserId, facilityA, incompleteFixture.id, `bts-start-incomplete-${id()}`);
        assert.equal(incompleteResponse.status, 409);
        assert.equal(incompleteResponse.body.success, false);
        assert.match(incompleteResponse.body.error.message, /verification is incomplete/i);
        assert.deepEqual(await snapshot(), incompleteBefore, 'incomplete identity checks must not mutate transfusion, idempotency, or audit state');

        const deniedBefore = await snapshot();
        const deniedResponse = await startTransfusion(route, deniedA.authUserId, facilityA, deniedFixture.id, `bts-start-denied-${id()}`);
        assert.equal(deniedResponse.status, 403);
        assert.equal(deniedResponse.body.success, false);
        assert.deepEqual(await snapshot(), deniedBefore, 'missing permission must not mutate transfusion, idempotency, or audit state');

        const crossOrganizationBefore = await snapshot();
        const crossOrganizationResponse = await startTransfusion(route, authorizedB.authUserId, facilityB, crossOrganizationFixture.id, `bts-start-cross-org-${id()}`);
        assert.equal(crossOrganizationResponse.status, 404);
        assert.equal(crossOrganizationResponse.body.success, false);
        assert.equal(crossOrganizationResponse.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), crossOrganizationBefore, 'Organization B must not mutate Organization A transfusion, idempotency, or audit state');

        return {
          authorizedStatus: authorizedResponse.status,
          incompleteStatus: incompleteResponse.status,
          deniedStatus: deniedResponse.status,
          crossOrganizationStatus: crossOrganizationResponse.status,
          idempotentReplayStatus: replayResponse.status,
          startedAtPersisted: true,
          authenticatedStaffAttribution: persisted.rows[0].administering_staff_id === authorizedA.staffId,
          auditActorAttribution: startAudit.rows[0].user_id === authorizedA.appUserId,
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
    assert.equal(replay.result.authorizedStatus, 201);
    assert.equal(replay.result.incompleteStatus, 409);
    assert.equal(replay.result.deniedStatus, 403);
    assert.equal(replay.result.crossOrganizationStatus, 404);
    assert.equal(replay.result.idempotentReplayStatus, 201);
    assert.equal(replay.result.startedAtPersisted, true);
    assert.equal(replay.result.authenticatedStaffAttribution, true);
    assert.equal(replay.result.auditActorAttribution, true);
  } finally {
    if (globalForDatabase.pgPool === undefined && previousPool !== undefined) globalForDatabase.pgPool = previousPool;
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
  }
});
