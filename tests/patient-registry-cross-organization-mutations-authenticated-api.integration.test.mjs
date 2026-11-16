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
const signingKeyId = 'patient-registry-cross-org-local-integration-key';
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

async function invoke(route, method, pathname, identity, organizationId, body, params, extraHeaders = {}) {
  const token = await signedToken(identity.authUserId);
  const request = new Request(`http://127.0.0.1${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Organization-Id': organizationId,
      ...extraHeaders,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  Object.defineProperty(request, 'nextUrl', { value: new URL(request.url) });
  return params === undefined
    ? route[method](request)
    : route[method](request, { params: Promise.resolve(params) });
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, { organizationId, grants }) {
  const authUserId = id();
  const appUserId = id();
  const staffId = id();
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `patient-xorg-${appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Cross Organization Actor','active')`,
    [staffId, organizationId, appUserId, `PAT-XORG-${staffId.slice(0, 8)}`],
  );
  const roleId = id();
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,'Synthetic Patient Cross-Organization Role',true,false)`,
    [roleId, organizationId, `patient-xorg-${roleId.slice(0, 8)}`],
  );
  const insertedGrants = await client.query(
    `INSERT INTO hms.role_permissions(role_id,permission_id)
     SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`,
    [roleId, grants],
  );
  assert.equal(insertedGrants.rowCount, grants.length,
    'clean-install replay must register every permission granted to the synthetic Organization B role');
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active) VALUES($1,$2,true)`,
    [appUserId, roleId],
  );
  return { authUserId, appUserId, staffId, roleId };
}

const requiredGrants = [
  'patients.update',
  'allergies.create',
  'care_plans.create',
  'clinical_notes.create',
  'conditions.create',
  'observations.create',
  'procedures.create',
  'referrals.create',
  'triage_assessments.create',
];

// These rows include all patient-linked resources touched by the requested
// mutations, plus triage idempotency/history rows that could be written before
// or alongside a triage assessment.
const patientScopedTables = [
  'patients',
  'encounters',
  'patient_contacts',
  'patient_addresses',
  'patient_flags',
  'patient_identifiers',
  'patient_preferences',
  'patient_related_people',
  'allergies',
  'care_plans',
  'clinical_notes',
  'conditions',
  'observations',
  'procedures',
  'referrals',
  'triage_assessments',
  'triage_assessment_history',
  'emergency_action_requests',
];

test('Organization B cannot mutate Organization A patient resources through Patient Registry API routes', {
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
        const [contactsRoute, addressesRoute, flagsRoute, identifiersRoute,
          preferencesRoute, relativesRoute, allergiesRoute, carePlansRoute,
          clinicalNotesRoute, conditionsRoute, observationsRoute, proceduresRoute,
          referralsRoute, triageRoute] = await Promise.all([
          import('../src/app/api/v1/patients/[patientId]/contacts/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/addresses/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/flags/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/identifiers/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/preferences/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/relatives/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/allergies/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/care-plans/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/clinical-notes/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/conditions/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/observations/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/procedures/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/referrals/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/triage-assessments/route.ts'),
        ]);

        const organizationA = id();
        const organizationB = id();
        const patientA = id();
        const patientB = id();
        const facilityA = id();
        const facilityB = id();
        const encounterA = id();
        const encounterB = id();
        await client.query(
          `INSERT INTO hms.organizations(id,name,timezone) VALUES($1,$2,'UTC'),($3,$4,'UTC')`,
          [organizationA, `Synthetic Patient Cross-Org A ${organizationA}`, organizationB, `Synthetic Patient Cross-Org B ${organizationB}`],
        );
        await client.query(
          `INSERT INTO hms.facilities(id,organization_id,code,name,active)
           VALUES($1,$2,$3,'Synthetic Cross-Org Facility A',true),($4,$5,$6,'Synthetic Cross-Org Facility B',true)`,
          [facilityA, organizationA, `PX-A-${facilityA.slice(0, 8)}`, facilityB, organizationB, `PX-B-${facilityB.slice(0, 8)}`],
        );
        const organizationAUser = await createIdentity(client, { organizationId: organizationA, grants: [] });
        const organizationBUser = await createIdentity(client, { organizationId: organizationB, grants: requiredGrants });
        const permissionCatalog = await client.query(
          `SELECT code FROM hms.permissions WHERE code=ANY($1::text[]) ORDER BY code`,
          [requiredGrants],
        );
        assert.deepEqual(permissionCatalog.rows.map((row) => row.code), [...requiredGrants].sort(),
          'clean-install replay must contain every existing permission needed to reach the related-resource services');

        await client.query(`
          INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status,metadata)
          VALUES($1,$2,$3,'Synthetic Cross Org A','Unchanged A','active','{}'::jsonb),
                ($4,$5,$6,'Synthetic Cross Org B','Unchanged B','active','{}'::jsonb)
        `, [patientA, organizationA, `SYN-XORG-A-${patientA.slice(0, 8)}`, patientB, organizationB, `SYN-XORG-B-${patientB.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata)
          VALUES($1,$2,$3,$4,'outpatient','in_progress','{}'::jsonb),
                ($5,$6,$7,$8,'outpatient','in_progress','{}'::jsonb)
        `, [encounterA, facilityA, patientA, `PX-ENC-A-${encounterA.slice(0, 8)}`, encounterB, facilityB, patientB, `PX-ENC-B-${encounterB.slice(0, 8)}`]);
        await client.query(
          `INSERT INTO hms.patient_preferences(patient_id,communication_language,communication_method,metadata)
           VALUES($1,'en','phone','{"fixture":"organization-a"}'::jsonb),
                 ($2,'so','email','{"fixture":"organization-b"}'::jsonb)`,
          [patientA, patientB],
        );
        await client.query(
          `INSERT INTO hms.audit_logs(organization_id,user_id,patient_id,action,entity_type,entity_id,new_values)
           VALUES($1,$2,$3,'SYNTHETIC_CROSS_ORG_FIXTURE','patients',$3,'{}'::jsonb),
                 ($4,$5,$6,'SYNTHETIC_CROSS_ORG_FIXTURE','patients',$6,'{}'::jsonb)`,
          [organizationA, organizationAUser.appUserId, patientA, organizationB, organizationBUser.appUserId, patientB],
        );

        const snapshot = async () => {
          const rows = [];
          for (const table of patientScopedTables) {
            const where = table === 'patients'
              ? 't.id=ANY($1::uuid[])'
              : table === 'emergency_action_requests'
                ? '(t.patient_id=ANY($1::uuid[]) OR t.encounter_id=ANY($2::uuid[]))'
                : 't.patient_id=ANY($1::uuid[])';
            const values = table === 'emergency_action_requests'
              ? [[patientA, patientB], [encounterA, encounterB]]
              : [[patientA, patientB]];
            const result = await client.query(
              `SELECT COALESCE(jsonb_agg(row_data ORDER BY row_data->>'id', row_data->>'patient_id'), '[]'::jsonb) AS rows
               FROM (SELECT to_jsonb(t) AS row_data FROM hms.${table} t
                     WHERE ${where}) scoped`,
              values,
            );
            rows.push([table, result.rows[0].rows]);
          }
          const audits = await client.query(
            `SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.id), '[]'::jsonb) AS rows
             FROM hms.audit_logs a WHERE a.organization_id=ANY($1::uuid[])`,
            [[organizationA, organizationB]],
          );
          return { rows: Object.fromEntries(rows), audits: audits.rows[0].rows };
        };

        const cases = [
          {
            name: 'contacts', route: contactsRoute, method: 'POST', suffix: 'contacts', expectedStatus: 409,
            permission: 'patients.update', body: { contact_type: 'phone', contact_value: '+252600000101', label: 'synthetic cross-org' },
          },
          {
            name: 'addresses', route: addressesRoute, method: 'POST', suffix: 'addresses', expectedStatus: 409,
            permission: 'patients.update', body: { line1: 'Synthetic cross-org address', city: 'Hargeisa', country_code: 'SO' },
          },
          {
            name: 'flags', route: flagsRoute, method: 'POST', suffix: 'flags', expectedStatus: 409,
            permission: 'patients.update', body: { flag_type: 'synthetic', title: 'Cross-org test flag' },
          },
          {
            name: 'identifiers', route: identifiersRoute, method: 'POST', suffix: 'identifiers', expectedStatus: 409,
            permission: 'patients.update', body: { identifier_type: 'synthetic', identifier_value: `SYN-XORG-${patientA.slice(0, 8)}`, issuer: 'integration test' },
          },
          {
            name: 'preferences', route: preferencesRoute, method: 'PATCH', suffix: 'preferences', expectedStatus: 409,
            permission: 'patients.update', body: { communication_language: 'ar', communication_method: 'sms', consent_to_sms: true, metadata: { attemptedCrossOrgChange: true } },
          },
          {
            name: 'relatives', route: relativesRoute, method: 'POST', suffix: 'relatives', expectedStatus: 409,
            permission: 'patients.update', body: { relationship_type: 'synthetic', full_name: 'Synthetic Cross Org Relative' },
          },
          {
            name: 'allergies', route: allergiesRoute, method: 'POST', suffix: 'allergies', expectedStatus: 404,
            permission: 'allergies.create', body: { patientId: patientA, substanceName: 'Synthetic cross-org substance' },
          },
          {
            name: 'care-plans', route: carePlansRoute, method: 'POST', suffix: 'care-plans', expectedStatus: 404,
            permission: 'care_plans.create', body: { title: 'Synthetic cross-org plan', description: 'Test only', encounterId: encounterA },
          },
          {
            name: 'clinical-notes', route: clinicalNotesRoute, method: 'POST', suffix: 'clinical-notes', expectedStatus: 404,
            permission: 'clinical_notes.create', body: { patientId: patientA, encounterId: encounterA, noteType: 'synthetic', title: 'Synthetic cross-org note', body: 'Non-clinical test content.', status: 'draft' },
          },
          {
            name: 'conditions', route: conditionsRoute, method: 'POST', suffix: 'conditions', expectedStatus: 404,
            permission: 'conditions.create', body: { patientId: patientA, name: 'Synthetic cross-org condition' },
          },
          {
            name: 'observations', route: observationsRoute, method: 'POST', suffix: 'observations', expectedStatus: 404,
            permission: 'observations.create', body: { encounterId: encounterA, name: 'Synthetic cross-org observation', valueNumeric: 36.5, unit: 'Cel' },
            headers: () => ({ 'Idempotency-Key': `patient-xorg-observation-${id()}`, 'X-Request-Id': id() }),
          },
          {
            name: 'procedures', route: proceduresRoute, method: 'POST', suffix: 'procedures', expectedStatus: 404,
            permission: 'procedures.create', body: { encounterId: encounterA, name: 'Synthetic cross-org procedure', note: 'Non-clinical test fixture.' },
          },
          {
            name: 'referrals', route: referralsRoute, method: 'POST', suffix: 'referrals', expectedStatus: 404,
            permission: 'referrals.create', body: { patientId: patientA, reason: 'Synthetic cross-org referral reason' },
          },
          {
            name: 'triage-assessments', route: triageRoute, method: 'POST', suffix: 'triage-assessments', expectedStatus: 404,
            permission: 'triage_assessments.create', body: { encounterId: encounterA, acuityLevel: 3, chiefComplaint: 'Synthetic test-only complaint' },
            headers: () => ({ 'Idempotency-Key': `patient-xorg-triage-${id()}`, 'X-Request-Id': id() }),
          },
        ];

        const results = [];
        for (const entry of cases) {
          const before = await snapshot();
          const response = await invoke(
            entry.route,
            entry.method,
            `/api/v1/patients/${patientA}/${entry.suffix}`,
            organizationBUser,
            organizationB,
            entry.body,
            { patientId: patientA },
            entry.headers?.(),
          ).then(readResponse);
          assert.equal(response.status, entry.expectedStatus,
            `${entry.name} returns the service's organization-scoped denial after Organization B passes ${entry.permission}`);
          assert.equal(response.body.success, false, `${entry.name} denial response is unsuccessful`);
          assert.deepEqual(await snapshot(), before,
            `${entry.name} leaves full Organization A/B patient-linked rows and audit history unchanged`);
          results.push({ name: entry.name, permission: entry.permission, status: response.status });
        }

        return { crossOrganizationResults: results };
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
    assert.equal(replay.result.crossOrganizationResults.length, 14);
    assert.deepEqual(replay.result.crossOrganizationResults.map((entry) => entry.status), [409, 409, 409, 409, 409, 409, 404, 404, 404, 404, 404, 404, 404, 404]);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
