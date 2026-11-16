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
const permissions = {
  receive: 'blood_issues.receive',
  create: 'blood_transfusions.create',
  verify: 'blood_transfusions.update',
  start: 'blood_transfusions.start',
};
const signingKeyId = 'blood-transfusion-prestart-local-key';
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

async function postBloodAction(route, authUserId, facilityId, routePath, pathParts, key, body) {
  const token = await signedToken(authUserId);
  const response = await route.POST(new Request(`http://127.0.0.1/api/v1/blood-workflow/${routePath}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Facility-Id': facilityId,
      'Idempotency-Key': key,
    },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ path: pathParts }) });
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, organizationId, grants, label) {
  const authUserId = id();
  const appUserId = id();
  const staffId = id();
  const roleId = id();
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `btp-${appUserId.slice(0, 8)}`],
  );
  await client.query(`
    INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
    VALUES($1,$2,$3,$4,'Synthetic',$5,'active')
  `, [staffId, organizationId, appUserId, `BTP-${staffId.slice(0, 8)}`, label]);
  await client.query(`
    INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
    VALUES($1,$2,$3,$4,true,false)
  `, [roleId, organizationId, `btp-role-${roleId.slice(0, 8)}`, `Synthetic ${label} role`]);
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

test('authenticated Blood Bank receipt, pre-start verification and start use the real API routes', {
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
        'SELECT code,name,module,description FROM hms.permissions WHERE code=ANY($1::text[]) ORDER BY code',
        [Object.values(permissions)],
      );
      assert.deepEqual(catalog.rows, [
        { code: 'blood_issues.receive', name: 'Receive Blood Units', module: 'Blood Bank', description: 'Record clinical receipt' },
        { code: 'blood_transfusions.create', name: 'Create Transfusions', module: 'Blood Bank', description: 'Create transfusion records' },
        { code: 'blood_transfusions.start', name: 'Start Transfusions', module: 'Blood Bank', description: 'Start administration' },
        { code: 'blood_transfusions.update', name: 'Update Transfusions', module: 'Blood Bank', description: 'Record verification and observations' },
      ]);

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
        `, [organizationA, `Synthetic pre-start organization A ${organizationA}`, organizationB, `Synthetic pre-start organization B ${organizationB}`]);
        await client.query(`
          INSERT INTO hms.facilities(id,organization_id,code,name,active)
          VALUES($1,$2,$3,'Synthetic pre-start facility A',true),($4,$5,$6,'Synthetic pre-start facility B',true)
        `, [facilityA, organizationA, `BTP-${facilityA.slice(0, 8)}`, facilityB, organizationB, `BTP-${facilityB.slice(0, 8)}`]);

        const grantsA = Object.values(permissions);
        const authorizedA = await createIdentity(client, organizationA, grantsA, 'Authorized A');
        const deniedA = await createIdentity(client, organizationA, [], 'Denied A');
        const authorizedB = await createIdentity(client, organizationB, grantsA, 'Authorized B');
        const patientId = id();
        const encounterId = id();
        await client.query(`
          INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status,metadata)
          VALUES($1,$2,$3,'Synthetic','Pre-start patient','active','{}'::jsonb)
        `, [patientId, organizationA, `BTP-MRN-${patientId.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata)
          VALUES($1,$2,$3,$4,'inpatient','in_progress','{}'::jsonb)
        `, [encounterId, facilityA, patientId, `BTP-ENC-${encounterId.slice(0, 8)}`]);

        const scopeA = { organizationId: organizationA, userId: authorizedA.authUserId };
        let fixtureCounter = 0;
        const fixtureKey = (label) => `btp-fixture-${++fixtureCounter}-${label}`;
        const fixtureMutate = (fn, ...args) => fn(scopeA, facilityA, ...args);
        await fixtureMutate(blood.manageBloodPolicy, fixtureKey('screen-policy'), {
          policyKey: 'donation_screening',
          configuration: { requiredTestCodes: ['synthetic-screen'], qualifyingInterpretations: ['nonreactive'] },
        });
        const donor = await fixtureMutate(blood.createDonor, fixtureKey('donor'), {
          donorNumber: `BTP-DON-${id().slice(0, 8)}`,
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

        async function createIssuedFixture(label) {
          const unit = await fixtureMutate(blood.createBloodUnit, fixtureKey(`${label}-unit`), {
            donationId: donation.id,
            unitNumber: `BTP-UNIT-${id().slice(0, 8)}`,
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
            reason: `Synthetic ${label} transfusion pre-start fixture`,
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
          return { issueId: issue.id, unitId: unit.id, requestId: request.id };
        }

        const issue = await createIssuedFixture('authorized');
        const failedCheckIssue = await createIssuedFixture('failed-check');
        const scopedOrganizations = [organizationA, organizationB];

        async function snapshot() {
          const issues = await client.query(`
            SELECT COALESCE(jsonb_agg(to_jsonb(i) ORDER BY i.id),'[]'::jsonb) AS records
            FROM hms.blood_issues i WHERE i.id=ANY($1::uuid[])
          `, [[issue.issueId, failedCheckIssue.issueId]]);
          const receipts = await client.query(`
            SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.blood_issue_id),'[]'::jsonb) AS records
            FROM hms.blood_issue_receipts r WHERE r.blood_issue_id=ANY($1::uuid[])
          `, [[issue.issueId, failedCheckIssue.issueId]]);
          const movements = await client.query(`
            SELECT COALESCE(jsonb_agg(to_jsonb(m) ORDER BY m.blood_issue_id,m.id),'[]'::jsonb) AS records
            FROM hms.blood_unit_movements m WHERE m.blood_issue_id=ANY($1::uuid[])
          `, [[issue.issueId, failedCheckIssue.issueId]]);
          const transfusions = await client.query(`
            SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.blood_issue_id),'[]'::jsonb) AS records
            FROM hms.blood_transfusions t WHERE t.blood_issue_id=ANY($1::uuid[])
          `, [[issue.issueId, failedCheckIssue.issueId]]);
          const verifications = await client.query(`
            SELECT COALESCE(jsonb_agg(to_jsonb(v) ORDER BY v.transfusion_id,v.verified_at,v.id),'[]'::jsonb) AS records
            FROM hms.blood_transfusion_verifications v
            JOIN hms.blood_transfusions t ON t.id=v.transfusion_id
            WHERE t.blood_issue_id=ANY($1::uuid[])
          `, [[issue.issueId, failedCheckIssue.issueId]]);
          const actions = await client.query(`
            SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.organization_id,a.operation,a.idempotency_key),'[]'::jsonb) AS records
            FROM hms.blood_action_requests a
            WHERE a.organization_id=ANY($1::uuid[])
              AND a.operation=ANY($2::text[])
          `, [scopedOrganizations, ['blood_issue.receive', 'blood_transfusion.create', 'blood_transfusion.verify', 'blood_transfusion.start']]);
          const audits = await client.query(`
            SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.organization_id,a.action,a.entity_id),'[]'::jsonb) AS records
            FROM hms.audit_logs a
            WHERE a.organization_id=ANY($1::uuid[])
              AND a.action=ANY($2::text[])
          `, [scopedOrganizations, ['blood_issue.receive', 'blood_transfusion.create', 'blood_transfusion.verify', 'blood_transfusion.start']]);
          return {
            issues: issues.rows[0].records,
            receipts: receipts.rows[0].records,
            movements: movements.rows[0].records,
            transfusions: transfusions.rows[0].records,
            verifications: verifications.rows[0].records,
            actions: actions.rows[0].records,
            audits: audits.rows[0].records,
          };
        }

        const receiveBody = { receivingArea: 'Synthetic test ward', condition: 'acceptable' };
        const beforeDeniedReceive = await snapshot();
        const deniedReceive = await postBloodAction(route, deniedA.authUserId, facilityA,
          `issues/${issue.issueId}/receive`, ['issues', issue.issueId, 'receive'], `btp-denied-receive-${id()}`, receiveBody);
        assert.equal(deniedReceive.status, 403);
        assert.equal(deniedReceive.body.success, false);
        assert.deepEqual(await snapshot(), beforeDeniedReceive, 'missing blood_issues.receive leaves issue and audit state unchanged');

        const beforeCrossReceive = await snapshot();
        const crossReceive = await postBloodAction(route, authorizedB.authUserId, facilityB,
          `issues/${issue.issueId}/receive`, ['issues', issue.issueId, 'receive'], `btp-cross-receive-${id()}`, receiveBody);
        assert.equal(crossReceive.status, 404);
        assert.equal(crossReceive.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), beforeCrossReceive, 'Organization B cannot receive Organization A issue');

        const receiveResponse = await postBloodAction(route, authorizedA.authUserId, facilityA,
          `issues/${issue.issueId}/receive`, ['issues', issue.issueId, 'receive'], `btp-receive-${id()}`, receiveBody);
        assert.equal(receiveResponse.status, 201);
        assert.equal(receiveResponse.body.success, true);
        assert.equal(receiveResponse.body.data.id, issue.issueId);
        assert.equal(receiveResponse.body.data.status, 'received');
        assert.ok(receiveResponse.body.data.receiptId);

        const createBody = { bloodIssueId: issue.issueId, clinicalLocation: 'Synthetic test location' };
        const beforeDeniedCreate = await snapshot();
        const deniedCreate = await postBloodAction(route, deniedA.authUserId, facilityA,
          'transfusions', ['transfusions'], `btp-denied-create-${id()}`, createBody);
        assert.equal(deniedCreate.status, 403);
        assert.deepEqual(await snapshot(), beforeDeniedCreate, 'missing blood_transfusions.create leaves state unchanged');

        const beforeCrossCreate = await snapshot();
        const crossCreate = await postBloodAction(route, authorizedB.authUserId, facilityB,
          'transfusions', ['transfusions'], `btp-cross-create-${id()}`, createBody);
        assert.equal(crossCreate.status, 404);
        assert.deepEqual(await snapshot(), beforeCrossCreate, 'Organization B cannot create a transfusion from Organization A issue');

        const createResponse = await postBloodAction(route, authorizedA.authUserId, facilityA,
          'transfusions', ['transfusions'], `btp-create-${id()}`, createBody);
        assert.equal(createResponse.status, 201);
        assert.equal(createResponse.body.success, true);
        assert.deepEqual(createResponse.body.data, {
          id: createResponse.body.data.id,
          resourceType: 'blood_transfusion',
          status: 'ready',
          version: 1,
        });
        const transfusionId = createResponse.body.data.id;

        const verifyBody = {
          checkCode: TRANSFUSION_CHECKS[0],
          passed: true,
          evidenceReference: 'SYN-authorized-verification',
        };
        const beforeDeniedVerify = await snapshot();
        const deniedVerify = await postBloodAction(route, deniedA.authUserId, facilityA,
          `transfusions/${transfusionId}/verify`, ['transfusions', transfusionId, 'verify'], `btp-denied-verify-${id()}`, verifyBody);
        assert.equal(deniedVerify.status, 403);
        assert.deepEqual(await snapshot(), beforeDeniedVerify, 'missing blood_transfusions.update leaves verification and audit state unchanged');

        const beforeCrossVerify = await snapshot();
        const crossVerify = await postBloodAction(route, authorizedB.authUserId, facilityB,
          `transfusions/${transfusionId}/verify`, ['transfusions', transfusionId, 'verify'], `btp-cross-verify-${id()}`, verifyBody);
        assert.equal(crossVerify.status, 404);
        assert.equal(crossVerify.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), beforeCrossVerify, 'Organization B cannot add checks to Organization A transfusion');

        const verificationResponses = [];
        for (const checkCode of TRANSFUSION_CHECKS) {
          const response = await postBloodAction(route, authorizedA.authUserId, facilityA,
            `transfusions/${transfusionId}/verify`, ['transfusions', transfusionId, 'verify'],
            `btp-verify-${checkCode}-${id()}`, {
              checkCode,
              passed: true,
              evidenceReference: `SYN-authorized-${checkCode}`,
            });
          assert.equal(response.status, 201);
          assert.equal(response.body.success, true);
          assert.equal(response.body.data.transfusionId, transfusionId);
          assert.equal(response.body.data.checkCode, checkCode);
          assert.equal(response.body.data.passed, true);
          verificationResponses.push(response.body.data);
        }

        const failedCheckCode = TRANSFUSION_CHECKS.at(-1);
        const failedCheckResponse = await postBloodAction(route, authorizedA.authUserId, facilityA,
          `transfusions/${failedCheckIssue.issueId}/receive`, ['issues', failedCheckIssue.issueId, 'receive'],
          `btp-receive-failed-check-${id()}`, receiveBody);
        assert.equal(failedCheckResponse.status, 201);
        const failedCheckCreate = await postBloodAction(route, authorizedA.authUserId, facilityA,
          'transfusions', ['transfusions'], `btp-create-failed-check-${id()}`, {
            bloodIssueId: failedCheckIssue.issueId,
            clinicalLocation: 'Synthetic test location',
          });
        assert.equal(failedCheckCreate.status, 201);
        const failedCheckTransfusionId = failedCheckCreate.body.data.id;
        for (const checkCode of TRANSFUSION_CHECKS) {
          const response = await postBloodAction(route, authorizedA.authUserId, facilityA,
            `transfusions/${failedCheckTransfusionId}/verify`, ['transfusions', failedCheckTransfusionId, 'verify'],
            `btp-failed-check-${checkCode}-${id()}`, {
              checkCode,
              passed: checkCode !== failedCheckCode,
              evidenceReference: `SYN-failed-check-${checkCode}`,
            });
          assert.equal(response.status, 201);
        }
        const beforeFailedStart = await snapshot();
        const failedStart = await postBloodAction(route, authorizedA.authUserId, facilityA,
          `transfusions/${failedCheckTransfusionId}/start`, ['transfusions', failedCheckTransfusionId, 'start'],
          `btp-failed-start-${id()}`, { expectedVersion: 1 });
        assert.equal(failedStart.status, 409);
        assert.equal(failedStart.body.success, false);
        assert.match(failedStart.body.error.message, /verification is incomplete/i);
        assert.deepEqual(await snapshot(), beforeFailedStart, 'a failed latest check prevents start without state, action, or audit mutation');

        const startResponse = await postBloodAction(route, authorizedA.authUserId, facilityA,
          `transfusions/${transfusionId}/start`, ['transfusions', transfusionId, 'start'],
          `btp-start-${id()}`, { expectedVersion: 1 });
        assert.equal(startResponse.status, 201);
        assert.deepEqual(startResponse.body.data, {
          id: transfusionId,
          resourceType: 'blood_transfusion',
          status: 'in_progress',
          version: 2,
        });

        const persisted = await client.query(`
          SELECT t.id,t.organization_id,t.facility_id,t.blood_issue_id,t.blood_unit_id,t.patient_id,t.encounter_id,
                 t.status,t.started_at,t.version,t.administering_staff_id,t.administering_user_id,
                 i.status AS issue_status,i.received_by_staff_id,i.received_at,
                 r.received_by_staff_id AS receipt_staff_id,r.recorded_by_user_id AS receipt_user_id,r.condition AS receipt_condition
          FROM hms.blood_transfusions t
          JOIN hms.blood_issues i ON i.id=t.blood_issue_id
          JOIN hms.blood_issue_receipts r ON r.blood_issue_id=i.id
          WHERE t.id=$1::uuid
        `, [transfusionId]);
        assert.equal(persisted.rowCount, 1);
        assert.deepEqual({
          id: persisted.rows[0].id,
          organization_id: persisted.rows[0].organization_id,
          facility_id: persisted.rows[0].facility_id,
          blood_issue_id: persisted.rows[0].blood_issue_id,
          patient_id: persisted.rows[0].patient_id,
          encounter_id: persisted.rows[0].encounter_id,
          status: persisted.rows[0].status,
          version: persisted.rows[0].version,
          administering_staff_id: persisted.rows[0].administering_staff_id,
          administering_user_id: persisted.rows[0].administering_user_id,
          issue_status: persisted.rows[0].issue_status,
          received_by_staff_id: persisted.rows[0].received_by_staff_id,
          receipt_staff_id: persisted.rows[0].receipt_staff_id,
          receipt_user_id: persisted.rows[0].receipt_user_id,
          receipt_condition: persisted.rows[0].receipt_condition,
        }, {
          id: transfusionId,
          organization_id: organizationA,
          facility_id: facilityA,
          blood_issue_id: issue.issueId,
          patient_id: patientId,
          encounter_id: encounterId,
          status: 'in_progress',
          version: 2,
          administering_staff_id: authorizedA.staffId,
          administering_user_id: authorizedA.appUserId,
          issue_status: 'received',
          received_by_staff_id: authorizedA.staffId,
          receipt_staff_id: authorizedA.staffId,
          receipt_user_id: authorizedA.appUserId,
          receipt_condition: 'acceptable',
        });
        assert.ok(persisted.rows[0].started_at instanceof Date || Number.isFinite(new Date(persisted.rows[0].started_at).getTime()));
        assert.ok(persisted.rows[0].received_at instanceof Date || Number.isFinite(new Date(persisted.rows[0].received_at).getTime()));

        const verificationRows = await client.query(`
          SELECT check_code,passed,transfusion_id,verified_by_staff_id,verified_by_user_id
          FROM hms.blood_transfusion_verifications WHERE transfusion_id=$1::uuid ORDER BY check_code,id
        `, [transfusionId]);
        assert.equal(verificationRows.rowCount, TRANSFUSION_CHECKS.length);
        assert.deepEqual(verificationRows.rows.map((row) => row.check_code).sort(), [...TRANSFUSION_CHECKS].sort());
        assert.ok(verificationRows.rows.every((row) => row.passed && row.transfusion_id === transfusionId
          && row.verified_by_staff_id === authorizedA.staffId && row.verified_by_user_id === authorizedA.appUserId));
        assert.equal(verificationResponses.length, TRANSFUSION_CHECKS.length);

        const auditRows = await client.query(`
          SELECT organization_id,user_id,action,entity_type,entity_id,patient_id,encounter_id,
                 new_values->>'actorStaffId' AS actor_staff_id
          FROM hms.audit_logs
          WHERE organization_id=$1::uuid AND patient_id=$2::uuid
            AND (
              (action='blood_issue.receive' AND entity_id=$3::uuid)
              OR (action IN ('blood_transfusion.create','blood_transfusion.start') AND entity_id=$4::uuid)
              OR (action='blood_transfusion.verify' AND entity_id=ANY($5::uuid[]))
            )
          ORDER BY action,entity_id
        `, [organizationA, patientId, issue.issueId, transfusionId, verificationResponses.map((item) => item.id)]);
        assert.equal(auditRows.rowCount, TRANSFUSION_CHECKS.length + 3);
        const receiveAudit = auditRows.rows.find((row) => row.action === 'blood_issue.receive' && row.entity_id === issue.issueId);
        const createAudit = auditRows.rows.find((row) => row.action === 'blood_transfusion.create' && row.entity_id === transfusionId);
        const startAudit = auditRows.rows.find((row) => row.action === 'blood_transfusion.start' && row.entity_id === transfusionId);
        assert.deepEqual([receiveAudit, createAudit, startAudit].map((row) => ({
          organization_id: row.organization_id,
          user_id: row.user_id,
          patient_id: row.patient_id,
          encounter_id: row.encounter_id,
          actor_staff_id: row.actor_staff_id,
        })), Array(3).fill({
          organization_id: organizationA,
          user_id: authorizedA.appUserId,
          patient_id: patientId,
          encounter_id: encounterId,
          actor_staff_id: authorizedA.staffId,
        }));
        const verificationAudit = auditRows.rows.filter((row) => row.action === 'blood_transfusion.verify');
        assert.equal(verificationAudit.length, TRANSFUSION_CHECKS.length);
        assert.ok(verificationAudit.every((row) => row.organization_id === organizationA
          && row.user_id === authorizedA.appUserId
          && row.entity_type === 'blood_transfusion_verification'
          && row.patient_id === patientId
          && row.encounter_id === encounterId
          && row.actor_staff_id === authorizedA.staffId));

        return {
          receiveStatus: receiveResponse.status,
          createStatus: createResponse.status,
          verifyStatusCount: verificationResponses.length,
          startStatus: startResponse.status,
          failedStartStatus: failedStart.status,
          deniedStatuses: [deniedReceive.status, deniedCreate.status, deniedVerify.status],
          crossOrganizationStatuses: [crossReceive.status, crossCreate.status, crossVerify.status],
          persistedStartedAt: true,
          auditCount: auditRows.rowCount,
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
    assert.deepEqual(replay.result.deniedStatuses, [403, 403, 403]);
    assert.deepEqual(replay.result.crossOrganizationStatuses, [404, 404, 404]);
    assert.equal(replay.result.receiveStatus, 201);
    assert.equal(replay.result.createStatus, 201);
    assert.equal(replay.result.verifyStatusCount, TRANSFUSION_CHECKS.length);
    assert.equal(replay.result.startStatus, 201);
    assert.equal(replay.result.failedStartStatus, 409);
    assert.equal(replay.result.persistedStartedAt, true);
    assert.equal(replay.result.auditCount, TRANSFUSION_CHECKS.length + 3);
  } finally {
    if (globalForDatabase.pgPool === undefined && previousPool !== undefined) globalForDatabase.pgPool = previousPool;
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
  }
});
