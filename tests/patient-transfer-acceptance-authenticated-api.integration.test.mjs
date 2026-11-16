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
const permissionCode = 'patient_transfers.accept';
const signingKeyId = 'patient-transfer-accept-local-integration-key';
const { privateKey, publicKey } = await generateKeyPair('ES256');
const publicJwk = { ...await exportJWK(publicKey), kid: signingKeyId, alg: 'ES256', use: 'sig' };
const originalSupabaseUrl = process.env.SUPABASE_URL;
const localJwksServer = createServer((request, response) => {
  if (request.url !== '/auth/v1/.well-known/jwks.json') {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify({ keys: [publicJwk] }));
});

await new Promise((resolve, reject) => {
  localJwksServer.once('error', reject);
  localJwksServer.listen(0, '127.0.0.1', resolve);
});
const localJwksBase = `http://127.0.0.1:${localJwksServer.address().port}`;
process.env.SUPABASE_URL = localJwksBase;

after(async () => {
  await new Promise((resolve, reject) => localJwksServer.close((error) => error ? reject(error) : resolve()));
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
    .setIssuer(`${localJwksBase}/auth/v1`)
    .setAudience('authenticated')
    .setSubject(authUserId)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
}

async function invokePatch(route, transferId, authUserId) {
  const token = await signedToken(authUserId);
  const request = new Request(`http://127.0.0.1/api/v1/patient-transfers/${transferId}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'accepted' }),
  });
  return route.PATCH(request, { params: Promise.resolve({ transferId }) });
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, { organizationId, grants }) {
  const authUserId = id();
  const appUserId = id();
  const staffId = id();
  const roleId = id();
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `pta-${appUserId.slice(0, 8)}`],
  );
  await client.query(`
    INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
    VALUES($1,$2,$3,$4,'Synthetic','Transfer Actor','active')
  `, [staffId, organizationId, appUserId, `PTA-${staffId.slice(0, 8)}`]);
  await client.query(`
    INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
    VALUES($1,$2,$3,$4,true,false)
  `, [roleId, organizationId, `pta-role-${roleId.slice(0, 8)}`, `Synthetic Transfer Role ${roleId.slice(0, 8)}`]);
  if (grants.length) {
    const insertedGrants = await client.query(`
      INSERT INTO hms.role_permissions(role_id,permission_id)
      SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])
    `, [roleId, grants]);
    assert.equal(insertedGrants.rowCount, grants.length, 'clean-install replay must register each explicitly granted permission');
  }
  await client.query(`
    INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
    VALUES($1,$2,true,NULL,NULL)
  `, [appUserId, roleId]);
  return { authUserId, appUserId, staffId };
}

test('patient-transfer acceptance API verifies JWT/RBAC and organization isolation', {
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

      const permission = await client.query(
        'SELECT code, module FROM hms.permissions WHERE code=$1',
        [permissionCode],
      );
      assert.equal(permission.rowCount, 1, 'clean-install replay must register patient_transfers.accept before synthetic grants');
      assert.equal(permission.rows[0].module, 'patient_transfers');

      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const route = await import('../src/app/api/v1/patient-transfers/[transferId]/route.ts');
        const { createPatientTransferService } = await import('../src/modules/patient-transfers/patient-transfer.service.ts');

        const organizationA = id();
        const organizationB = id();
        const facilityA = id();
        const facilityB = id();
        await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2),($3,$4)', [
          organizationA, `Synthetic Patient Transfer A ${organizationA}`,
          organizationB, `Synthetic Patient Transfer B ${organizationB}`,
        ]);
        await client.query(`
          INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES
            ($1,$2,$3,'Synthetic transfer facility A',true),
            ($4,$5,$6,'Synthetic transfer facility B',true)
        `, [facilityA, organizationA, `PTA-${facilityA.slice(0, 8)}`, facilityB, organizationB, `PTA-${facilityB.slice(0, 8)}`]);

        const requesterA = await createIdentity(client, { organizationId: organizationA, grants: [] });
        const acceptorA = await createIdentity(client, { organizationId: organizationA, grants: [permissionCode] });
        const acceptorB = await createIdentity(client, { organizationId: organizationB, grants: [permissionCode] });

        async function createRequestedTransfer(suffix) {
          const patientId = id();
          const encounterId = id();
          await client.query(`
            INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name)
            VALUES($1,$2,$3,'Synthetic','Transfer Patient')
          `, [patientId, organizationA, `PTA-MRN-${patientId.slice(0, 8)}`]);
          await client.query(`
            INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status)
            VALUES($1,$2,$3,$4,'inpatient','in_progress')
          `, [encounterId, facilityA, patientId, `PTA-ENC-${encounterId.slice(0, 8)}`]);
          const transfer = await createPatientTransferService(organizationA, requesterA.authUserId, encounterId, {
            facilityId: facilityA,
            patientId,
            encounterId,
            transferNumber: `PTA-${suffix}-${id().slice(0, 8)}`,
            transferType: 'intrafacility',
            fromFacilityId: facilityA,
            toFacilityId: facilityA,
            reason: `Synthetic authenticated acceptance ${suffix}`,
          });
          assert.equal(transfer.status, 'requested');
          return transfer.id;
        }

        const authorizedTransferId = await createRequestedTransfer('authorized');
        const missingPermissionTransferId = await createRequestedTransfer('denied');
        const crossOrganizationTransferId = await createRequestedTransfer('cross-org');

        async function snapshot(transferId) {
          const result = await client.query(`
            SELECT pt.id, f.organization_id, pt.status, pt.accepted_by_staff_id, pt.accepted_at,
                   pt.updated_at,
                   COALESCE(jsonb_agg(jsonb_build_object(
                     'action', a.action,
                     'user_id', a.user_id,
                     'old_status', a.old_values->>'status',
                     'new_status', a.new_values->>'status'
                   ) ORDER BY a.occurred_at, a.id) FILTER (WHERE a.id IS NOT NULL), '[]'::jsonb) AS audit_events
            FROM hms.patient_transfers pt
            JOIN hms.facilities f ON f.id=pt.facility_id
            LEFT JOIN hms.audit_logs a ON a.organization_id=f.organization_id
              AND a.entity_type='patient_transfer' AND a.entity_id=pt.id
            WHERE pt.id=$1
            GROUP BY pt.id, f.organization_id
          `, [transferId]);
          assert.equal(result.rowCount, 1);
          return result.rows[0];
        }

        const acceptedResponse = await readResponse(await invokePatch(route, authorizedTransferId, acceptorA.authUserId));
        assert.equal(acceptedResponse.status, 200);
        assert.equal(acceptedResponse.body.success, true);
        assert.equal(acceptedResponse.body.data.status, 'accepted');
        assert.equal(acceptedResponse.body.data.acceptedByStaffId, acceptorA.staffId);
        assert.ok(acceptedResponse.body.data.acceptedAt);
        const acceptedState = await snapshot(authorizedTransferId);
        assert.equal(acceptedState.organization_id, organizationA);
        assert.equal(acceptedState.status, 'accepted');
        assert.equal(acceptedState.accepted_by_staff_id, acceptorA.staffId);
        assert.ok(acceptedState.accepted_at);
        assert.deepEqual(acceptedState.audit_events, [
          {
            action: 'patient_transfer.created',
            user_id: requesterA.appUserId,
            old_status: null,
            new_status: 'requested',
          },
          {
            action: 'patient_transfer.status_changed',
            user_id: acceptorA.appUserId,
            old_status: 'requested',
            new_status: 'accepted',
          },
        ]);

        const beforeDenied = await snapshot(missingPermissionTransferId);
        const deniedResponse = await readResponse(await invokePatch(route, missingPermissionTransferId, requesterA.authUserId));
        assert.equal(deniedResponse.status, 403);
        assert.equal(deniedResponse.body.success, false);
        assert.equal(deniedResponse.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(missingPermissionTransferId), beforeDenied, 'missing accept permission must not alter transfer or audit state');

        const beforeCrossOrganization = await snapshot(crossOrganizationTransferId);
        const crossOrganizationResponse = await readResponse(await invokePatch(route, crossOrganizationTransferId, acceptorB.authUserId));
        assert.equal(crossOrganizationResponse.status, 404);
        assert.equal(crossOrganizationResponse.body.success, false);
        assert.equal(crossOrganizationResponse.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(crossOrganizationTransferId), beforeCrossOrganization, 'Organization B cannot mutate an Organization A transfer');

        return {
          acceptedStatus: acceptedResponse.status,
          deniedStatus: deniedResponse.status,
          crossOrganizationStatus: crossOrganizationResponse.status,
          acceptedAuditEvents: acceptedState.audit_events.length,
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

    assert.equal(replay.cleaned, true);
    assert.equal(replay.host, '127.0.0.1');
    assert.equal(replay.port, 5433);
    assert.equal(replay.result.acceptedStatus, 200);
    assert.equal(replay.result.deniedStatus, 403);
    assert.equal(replay.result.crossOrganizationStatus, 404);
    assert.equal(replay.result.acceptedAuditEvents, 2);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
