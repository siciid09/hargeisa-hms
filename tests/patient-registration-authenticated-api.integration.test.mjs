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
const signingKeyId = 'patient-registration-local-integration-key';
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

async function invokeRegistration(route, authUserId, organizationId, body) {
  const token = await signedToken(authUserId);
  return route.POST(new Request('http://127.0.0.1/api/v1/patients', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Organization-Id': organizationId,
    },
    body: JSON.stringify(body),
  }));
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
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `patient-api-${appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Patient Actor','active')`,
    [staffId, organizationId, appUserId, `PAT-S-${staffId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,$4,true,false)`,
    [roleId, organizationId, `patient-api-${roleId.slice(0, 8)}`, 'Synthetic Patient API Role'],
  );
  const insertedGrants = await client.query(
    `INSERT INTO hms.role_permissions(role_id,permission_id)
     SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`,
    [roleId, grants],
  );
  assert.equal(insertedGrants.rowCount, grants.length, 'clean-install replay must register every requested patient permission');
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active)
     VALUES($1,$2,true)`,
    [appUserId, roleId],
  );
  return { authUserId, appUserId, staffId, roleId };
}

test('patient registration API verifies JWT, patients.create, MRN sequence, audit attribution, and organization context', {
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

      // The test runs standalone so imported application modules initialize
      // their pool only after DATABASE_URL points at this helper-created DB.
      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const route = await import('../src/app/api/v1/patients/route.ts');

        const organizationA = id();
        const organizationB = id();
        await client.query(`
          INSERT INTO hms.organizations(id,name,timezone) VALUES
            ($1,$2,'UTC'),($3,$4,'UTC')
        `, [
          organizationA,
          `Synthetic patient registration A ${organizationA}`,
          organizationB,
          `Synthetic patient registration B ${organizationB}`,
        ]);

        const creator = await createIdentity(client, { organizationId: organizationA, grants: ['patients.create'] });
        const deniedUser = await createIdentity(client, { organizationId: organizationA, grants: [] });
        const organizationBUser = await createIdentity(client, { organizationId: organizationB, grants: ['patients.create'] });
        assert.notEqual(creator.appUserId, deniedUser.appUserId);
        assert.notEqual(organizationBUser.appUserId, creator.appUserId);

        const mrnPrefixA = `SYN-${organizationA.slice(0, 8)}-`;
        const mrnPrefixB = `SYN-${organizationB.slice(0, 8)}-`;
        const initialMrnSequence = 23;
        await client.query(`
          INSERT INTO hms.number_sequences(organization_id,sequence_key,prefix,next_value,padding)
          VALUES($1,'MRN',$2,$3,5),($4,'MRN',$5,$3,5)
        `, [organizationA, mrnPrefixA, initialMrnSequence, organizationB, mrnPrefixB]);

        const snapshot = async () => {
          const organizationIds = [organizationA, organizationB];
          const patients = await client.query(`
              SELECT id,organization_id,medical_record_number,first_name,status
              FROM hms.patients
              WHERE organization_id=ANY($1::uuid[])
              ORDER BY organization_id,id
            `, [organizationIds]);
          const sequences = await client.query(`
              SELECT organization_id,sequence_key,prefix,next_value::text AS next_value,padding,reset_period
              FROM hms.number_sequences
              WHERE organization_id=ANY($1::uuid[]) AND sequence_key='MRN'
              ORDER BY organization_id
            `, [organizationIds]);
          const audits = await client.query(`
              SELECT id,organization_id,user_id,patient_id,action,entity_type,entity_id,
                     old_values::text AS old_values,new_values::text AS new_values,occurred_at::text AS occurred_at
              FROM hms.audit_logs
              WHERE organization_id=ANY($1::uuid[])
              ORDER BY organization_id,id
            `, [organizationIds]);
          return { patients: patients.rows, sequences: sequences.rows, audits: audits.rows };
        };

        const mrnSequenceBeforeRegistration = await client.query(`
          SELECT next_value::text AS next_value FROM hms.number_sequences
          WHERE organization_id=$1 AND sequence_key='MRN'
        `, [organizationA]);
        assert.equal(mrnSequenceBeforeRegistration.rowCount, 1);
        assert.equal(mrnSequenceBeforeRegistration.rows[0].next_value, String(initialMrnSequence));

        const registration = await readResponse(await invokeRegistration(route, creator.authUserId, organizationA, {
          first_name: 'Synthetic Authenticated Patient',
          last_name: 'Registration Test',
        }));
        assert.equal(registration.status, 201);
        assert.equal(registration.body.success, true);
        assert.equal(registration.body.data.first_name, 'Synthetic Authenticated Patient');
        assert.equal(registration.body.data.status, 'active');
        assert.equal(registration.body.data.medical_record_number, `${mrnPrefixA}${String(initialMrnSequence).padStart(5, '0')}`);
        const patientId = registration.body.data.id;
        assert.match(patientId, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

        const persistedPatient = await client.query(`
          SELECT id,organization_id,medical_record_number,first_name,status
          FROM hms.patients WHERE id=$1
        `, [patientId]);
        assert.equal(persistedPatient.rowCount, 1);
        assert.deepEqual(persistedPatient.rows[0], {
          id: patientId,
          organization_id: organizationA,
          medical_record_number: `${mrnPrefixA}${String(initialMrnSequence).padStart(5, '0')}`,
          first_name: 'Synthetic Authenticated Patient',
          status: 'active',
        });
        const mrnSequenceAfterRegistration = await client.query(`
          SELECT next_value::text AS next_value FROM hms.number_sequences
          WHERE organization_id=$1 AND sequence_key='MRN'
        `, [organizationA]);
        assert.equal(mrnSequenceAfterRegistration.rows[0].next_value, String(initialMrnSequence + 1));

        const registrationAudit = await client.query(`
          SELECT organization_id,user_id,patient_id,action,entity_type,entity_id
          FROM hms.audit_logs
          WHERE organization_id=$1 AND patient_id=$2 AND action='PATIENT_REGISTERED'
        `, [organizationA, patientId]);
        assert.equal(registrationAudit.rowCount, 1);
        assert.deepEqual(registrationAudit.rows[0], {
          organization_id: organizationA,
          user_id: creator.appUserId,
          patient_id: patientId,
          action: 'PATIENT_REGISTERED',
          entity_type: 'patients',
          entity_id: patientId,
        }, 'audit attribution is resolved from the authenticated application user, not request data');

        const beforeMissingPermission = await snapshot();
        const denied = await readResponse(await invokeRegistration(route, deniedUser.authUserId, organizationA, {
          first_name: 'Synthetic Permission Denial Patient',
          last_name: 'Must Not Persist',
        }));
        assert.equal(denied.status, 403);
        assert.equal(denied.body.success, false);
        assert.equal(denied.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), beforeMissingPermission,
          'missing patients.create must leave both organizations’ patient rows, MRN sequences, and audit history unchanged');

        const beforeCrossOrganizationContext = await snapshot();
        const crossOrganizationContext = await readResponse(await invokeRegistration(
          route,
          organizationBUser.authUserId,
          organizationA,
          {
            first_name: 'Synthetic Cross Organization Context Patient',
            last_name: 'Must Not Persist',
          },
        ));
        assert.equal(crossOrganizationContext.status, 401);
        assert.equal(crossOrganizationContext.body.success, false);
        assert.equal(crossOrganizationContext.body.error.code, 'UnauthorizedError');
        assert.deepEqual(await snapshot(), beforeCrossOrganizationContext,
          'Organization B auth context requesting Organization A must be rejected before patient, MRN, or audit mutation');

        return {
          patientId,
          mrn: persistedPatient.rows[0].medical_record_number,
          mrnNextValue: mrnSequenceAfterRegistration.rows[0].next_value,
          auditUserId: registrationAudit.rows[0].user_id,
          missingPermissionStatus: denied.status,
          crossOrganizationContextStatus: crossOrganizationContext.status,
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

    assert.equal(replay.cleaned, true, 'the disposable database is removed after the integration run');
    assert.equal(replay.host, '127.0.0.1');
    assert.equal(replay.port, 5433);
    assert.equal(replay.result.missingPermissionStatus, 403);
    assert.equal(replay.result.crossOrganizationContextStatus, 401);
    assert.match(replay.result.mrn, /^SYN-[0-9a-f]{8}-00023$/);
    assert.equal(replay.result.mrnNextValue, '24');
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
