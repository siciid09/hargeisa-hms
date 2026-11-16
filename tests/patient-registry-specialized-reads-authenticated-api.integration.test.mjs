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
const signingKeyId = 'patient-registry-specialized-reads-local-key';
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

async function invokeGet(route, pathname, identity, organizationId, patientId) {
  const token = await signedToken(identity.authUserId);
  const request = new Request(`http://127.0.0.1${pathname}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Organization-Id': organizationId,
    },
  });
  Object.defineProperty(request, 'nextUrl', { value: new URL(request.url) });
  return route.GET(request, { params: Promise.resolve({ patientId }) });
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, { organizationId, grants, label }) {
  const authUserId = id();
  const appUserId = id();
  const staffId = id();
  const roleId = id();
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `patient-special-read-${appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic',$5,'active')`,
    [staffId, organizationId, appUserId, `PAT-SR-${staffId.slice(0, 8)}`, label],
  );
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,$4,true,false)`,
    [roleId, organizationId, `patient-special-read-${roleId.slice(0, 8)}`, `Synthetic ${label} Read Role`],
  );
  const insertedGrants = await client.query(
    `INSERT INTO hms.role_permissions(role_id,permission_id)
     SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`,
    [roleId, grants],
  );
  assert.equal(insertedGrants.rowCount, grants.length,
    'clean-install replay must register each specialized read permission granted to synthetic roles');
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active) VALUES($1,$2,true)`,
    [appUserId, roleId],
  );
  return { authUserId, appUserId, staffId, roleId };
}

const routeCases = [
  {
    code: 'allergies.read', table: 'allergies', route: '../src/app/api/v1/patients/[patientId]/allergies/route.ts',
    responseField: 'substanceName',
    insert: `INSERT INTO hms.allergies(id,patient_id,substance_name,note) VALUES($1,$2,$3,$4),($5,$6,$7,$8)`,
    fixture: (a, b) => [id(), a, `Synthetic read allergy A ${a.slice(0, 8)}`, 'Synthetic test fixture', id(), b, `Synthetic read allergy B ${b.slice(0, 8)}`, 'Synthetic test fixture'],
  },
  {
    code: 'care_plans.read', table: 'care_plans', route: '../src/app/api/v1/patients/[patientId]/care-plans/route.ts',
    responseField: 'title',
    insert: `INSERT INTO hms.care_plans(id,patient_id,title,description) VALUES($1,$2,$3,$4),($5,$6,$7,$8)`,
    fixture: (a, b) => [id(), a, `Synthetic read care plan A ${a.slice(0, 8)}`, 'Synthetic test fixture', id(), b, `Synthetic read care plan B ${b.slice(0, 8)}`, 'Synthetic test fixture'],
  },
  {
    code: 'conditions.read', table: 'conditions', route: '../src/app/api/v1/patients/[patientId]/conditions/route.ts',
    responseField: 'name',
    insert: `INSERT INTO hms.conditions(id,patient_id,name,note) VALUES($1,$2,$3,$4),($5,$6,$7,$8)`,
    fixture: (a, b) => [id(), a, `Synthetic read condition A ${a.slice(0, 8)}`, 'Synthetic test fixture', id(), b, `Synthetic read condition B ${b.slice(0, 8)}`, 'Synthetic test fixture'],
  },
  {
    code: 'observations.read', table: 'observations', route: '../src/app/api/v1/patients/[patientId]/observations/route.ts',
    responseField: 'name',
    insert: `INSERT INTO hms.observations(id,patient_id,name,value_text,note) VALUES($1,$2,$3,$4,$5),($6,$7,$8,$9,$10)`,
    fixture: (a, b) => [id(), a, `Synthetic read observation A ${a.slice(0, 8)}`, 'Synthetic test value', 'Synthetic test fixture', id(), b, `Synthetic read observation B ${b.slice(0, 8)}`, 'Synthetic test value', 'Synthetic test fixture'],
  },
  {
    code: 'procedures.read', table: 'procedures', route: '../src/app/api/v1/patients/[patientId]/procedures/route.ts',
    responseField: 'name',
    insert: `INSERT INTO hms.procedures(id,patient_id,name,note) VALUES($1,$2,$3,$4),($5,$6,$7,$8)`,
    fixture: (a, b) => [id(), a, `Synthetic read procedure A ${a.slice(0, 8)}`, 'Synthetic test fixture', id(), b, `Synthetic read procedure B ${b.slice(0, 8)}`, 'Synthetic test fixture'],
  },
  {
    code: 'referrals.read', table: 'referrals', route: '../src/app/api/v1/patients/[patientId]/referrals/route.ts',
    responseField: 'reason',
    insert: `INSERT INTO hms.referrals(id,patient_id,reason,notes) VALUES($1,$2,$3,$4),($5,$6,$7,$8)`,
    fixture: (a, b) => [id(), a, `Synthetic read referral A ${a.slice(0, 8)}`, 'Synthetic test fixture', id(), b, `Synthetic read referral B ${b.slice(0, 8)}`, 'Synthetic test fixture'],
  },
];

const readPermissions = routeCases.map((entry) => entry.code);
const patientScopedTables = ['allergies', 'care_plans', 'conditions', 'observations', 'procedures', 'referrals'];

test('Patient Registry specialized read APIs enforce permissions and organization boundaries', {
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

      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const routes = await Promise.all(routeCases.map((entry) => import(entry.route)));
        const routeByCode = new Map(routeCases.map((entry, index) => [entry.code, routes[index]]));

        const organizationA = id();
        const organizationB = id();
        const patientA = id();
        const patientB = id();
        await client.query(
          `INSERT INTO hms.organizations(id,name,timezone) VALUES($1,$2,'UTC'),($3,$4,'UTC')`,
          [organizationA, `Synthetic Patient Reads A ${organizationA}`, organizationB, `Synthetic Patient Reads B ${organizationB}`],
        );
        await client.query(
          `INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status,metadata)
           VALUES($1,$2,$3,'Synthetic Read A','Fixture','active','{}'::jsonb),
                 ($4,$5,$6,'Synthetic Read B','Fixture','active','{}'::jsonb)`,
          [patientA, organizationA, `SYN-SR-A-${patientA.slice(0, 8)}`, patientB, organizationB, `SYN-SR-B-${patientB.slice(0, 8)}`],
        );

        const authorizedA = await createIdentity(client, {
          organizationId: organizationA,
          grants: readPermissions,
          label: 'Organization A Reader',
        });
        const unprivilegedA = await createIdentity(client, {
          organizationId: organizationA,
          grants: [],
          label: 'Organization A Unprivileged Reader',
        });
        const authorizedB = await createIdentity(client, {
          organizationId: organizationB,
          grants: readPermissions,
          label: 'Organization B Reader',
        });

        const catalog = await client.query(
          `SELECT code FROM hms.permissions WHERE code=ANY($1::text[]) ORDER BY code`,
          [readPermissions],
        );
        assert.deepEqual(catalog.rows.map((row) => row.code), [...readPermissions].sort(),
          'clean-install replay registers the six exact specialized read permissions');

        const fixtures = new Map();
        for (const entry of routeCases) {
          const values = entry.fixture(patientA, patientB);
          await client.query(entry.insert, values);
          fixtures.set(entry.code, {
            id: values[0],
            organizationAValue: values[2],
            organizationBValue: values[6],
          });
        }

        const snapshot = async () => {
          const patientRows = await client.query(
            `SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.id), '[]'::jsonb) AS rows
             FROM hms.patients p WHERE p.id=ANY($1::uuid[])`,
            [[patientA, patientB]],
          );
          const resourceRows = [];
          for (const table of patientScopedTables) {
            const result = await client.query(
              `SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.id), '[]'::jsonb) AS rows
               FROM hms.${table} t WHERE t.patient_id=ANY($1::uuid[])`,
              [[patientA, patientB]],
            );
            resourceRows.push([table, result.rows[0].rows]);
          }
          const auditRows = await client.query(
            `SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.id), '[]'::jsonb) AS rows
             FROM hms.audit_logs a WHERE a.organization_id=ANY($1::uuid[])`,
            [[organizationA, organizationB]],
          );
          return {
            patients: patientRows.rows[0].rows,
            resources: Object.fromEntries(resourceRows),
            audits: auditRows.rows[0].rows,
          };
        };

        const beforeReads = await snapshot();
        for (const entry of routeCases) {
          const fixture = fixtures.get(entry.code);
          const response = await readResponse(await invokeGet(
            routeByCode.get(entry.code),
            `/api/v1/patients/${patientA}/${entry.table === 'care_plans' ? 'care-plans' : entry.table}`,
            authorizedA,
            organizationA,
            patientA,
          ));
          assert.equal(response.status, 200, `${entry.code} returns HTTP 200 for the authorized patient's organization`);
          assert.equal(response.body.success, true, `${entry.code} returns the standard success envelope`);
          assert.ok(Array.isArray(response.body.data), `${entry.code} returns the source-defined resource list`);
          assert.equal(response.body.data.length, 1, `${entry.code} returns only the matching synthetic Organization A record`);
          assert.equal(response.body.data[0].id, fixture.id, `${entry.code} returns the expected persisted fixture`);
          assert.equal(response.body.data[0].patientId, patientA, `${entry.code} is linked to the requested Organization A patient`);
          assert.equal(response.body.data[0][entry.responseField], fixture.organizationAValue,
            `${entry.code} returns its expected synthetic ${entry.responseField}`);
          assert.notEqual(response.body.data[0][entry.responseField], fixture.organizationBValue,
            `${entry.code} does not return the Organization B fixture`);
        }
        assert.deepEqual(await snapshot(), beforeReads, 'authorized GET requests do not mutate patient resources or audit history');

        const missingPermissionResults = [];
        for (const entry of routeCases) {
          const before = await snapshot();
          const denied = await readResponse(await invokeGet(
            routeByCode.get(entry.code),
            `/api/v1/patients/${patientA}/${entry.table === 'care_plans' ? 'care-plans' : entry.table}`,
            unprivilegedA,
            organizationA,
            patientA,
          ));
          assert.equal(denied.status, 403, `${entry.code} returns HTTP 403 without its specialized permission`);
          assert.equal(denied.body.success, false, `${entry.code} does not disclose protected data after permission denial`);
          assert.equal(denied.body.data, undefined, `${entry.code} denial has no protected data payload`);
          assert.deepEqual(await snapshot(), before, `${entry.code} denial leaves patient records and audit history unchanged`);
          missingPermissionResults.push({ permission: entry.code, status: denied.status });
        }

        const crossOrganizationResults = [];
        for (const entry of routeCases) {
          const before = await snapshot();
          const denied = await readResponse(await invokeGet(
            routeByCode.get(entry.code),
            `/api/v1/patients/${patientA}/${entry.table === 'care_plans' ? 'care-plans' : entry.table}`,
            authorizedB,
            organizationB,
            patientA,
          ));
          assert.equal(denied.status, 404, `${entry.code} returns HTTP 404 when its organization-scoped patient lookup fails`);
          assert.equal(denied.body.success, false, `${entry.code} does not return Organization A data to Organization B`);
          assert.equal(denied.body.data, undefined, `${entry.code} cross-organization denial has no protected data payload`);
          assert.deepEqual(await snapshot(), before, `${entry.code} cross-organization denial leaves both organizations' data and audit history unchanged`);
          crossOrganizationResults.push({ permission: entry.code, status: denied.status });
        }

        return {
          permissionCatalog: catalog.rows.map((row) => row.code),
          authorizedReadPermissions: routeCases.map((entry) => entry.code),
          missingPermissionResults,
          crossOrganizationResults,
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
    assert.deepEqual(replay.result.permissionCatalog, [...readPermissions].sort());
    assert.equal(replay.result.authorizedReadPermissions.length, 6);
    assert.equal(replay.result.missingPermissionResults.length, 6);
    assert.ok(replay.result.missingPermissionResults.every((entry) => entry.status === 403));
    assert.equal(replay.result.crossOrganizationResults.length, 6);
    assert.ok(replay.result.crossOrganizationResults.every((entry) => entry.status === 404));
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
