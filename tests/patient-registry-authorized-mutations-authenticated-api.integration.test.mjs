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
const signingKeyId = 'patient-registry-mutations-local-integration-key';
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
    [appUserId, authUserId, `patient-registry-${appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Mutation Actor','active')`,
    [staffId, organizationId, appUserId, `PAT-MUT-${staffId.slice(0, 8)}`],
  );
  const roleId = id();
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,'Synthetic Patient Registry Mutation Role',true,false)`,
    [roleId, organizationId, `patient-mutations-${roleId.slice(0, 8)}`],
  );
  const insertedGrants = await client.query(
    `INSERT INTO hms.role_permissions(role_id,permission_id)
     SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`,
    [roleId, grants],
  );
  assert.equal(insertedGrants.rowCount, grants.length,
    'clean-install replay must register every permission granted to the synthetic Patient Registry role');
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active) VALUES($1,$2,true)`,
    [appUserId, roleId],
  );
  return { authUserId, appUserId, staffId, roleId };
}

const mutationPermissions = [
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

const patientTables = [
  'patients', 'patient_contacts', 'patient_addresses', 'patient_flags',
  'patient_identifiers', 'patient_preferences', 'patient_related_people',
  'allergies', 'care_plans', 'clinical_notes', 'conditions', 'observations',
  'procedures', 'referrals', 'triage_assessments', 'encounters',
];

test('Patient Registry authorized API mutations persist their changes and attribute supported audit events', {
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
        const [patientRoute, contactsRoute, addressesRoute, flagsRoute, identifiersRoute,
          preferencesRoute, relativesRoute, allergiesRoute, carePlansRoute, clinicalNotesRoute,
          conditionsRoute, observationsRoute, proceduresRoute, referralsRoute, triageRoute] = await Promise.all([
          import('../src/app/api/v1/patients/[patientId]/route.ts'),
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
        const encounterA = id();
        await client.query(
          `INSERT INTO hms.organizations(id,name,timezone) VALUES($1,$2,'UTC'),($3,$4,'UTC')`,
          [organizationA, `Synthetic Patient Mutation A ${organizationA}`, organizationB, `Synthetic Patient Mutation B ${organizationB}`],
        );
        await client.query(
          `INSERT INTO hms.facilities(id,organization_id,code,name,active)
           VALUES($1,$2,$3,'Synthetic Patient Mutation Facility',true)`,
          [facilityA, organizationA, `PAT-MUT-${facilityA.slice(0, 8)}`],
        );

        const authorizedUser = await createIdentity(client, {
          organizationId: organizationA,
          grants: mutationPermissions,
        });
        const unprivilegedUser = await createIdentity(client, { organizationId: organizationA, grants: [] });
        const organizationBUser = await createIdentity(client, {
          organizationId: organizationB,
          grants: ['patients.update'],
        });
        const permissionCatalog = await client.query(
          `SELECT code FROM hms.permissions WHERE code=ANY($1::text[]) ORDER BY code`,
          [mutationPermissions],
        );
        assert.deepEqual(permissionCatalog.rows.map((row) => row.code), [...mutationPermissions].sort(),
          'clean-install replay must contain the exact catalog entries used by this suite');

        await client.query(`
          INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status,metadata)
          VALUES($1,$2,$3,'Synthetic Registry Mutation A','Before','active','{}'::jsonb),
                ($4,$5,$6,'Synthetic Registry Mutation B','Unchanged','active','{}'::jsonb)
        `, [patientA, organizationA, `SYN-MUT-A-${patientA.slice(0, 8)}`, patientB, organizationB, `SYN-MUT-B-${patientB.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata)
          VALUES($1,$2,$3,$4,'inpatient','in_progress','{}'::jsonb)
        `, [encounterA, facilityA, patientA, `MUT-ENC-${encounterA.slice(0, 8)}`]);
        await client.query(
          `INSERT INTO hms.patient_preferences(patient_id,communication_language,metadata)
           VALUES($1,'en','{}'::jsonb)`,
          [patientA],
        );
        await client.query(
          `INSERT INTO hms.audit_logs(organization_id,user_id,patient_id,action,entity_type,entity_id,new_values)
           VALUES($1,$2,$3,'SYNTHETIC_MUTATION_FIXTURE','patients',$3,'{}'::jsonb),
                 ($4,$5,$6,'SYNTHETIC_MUTATION_FIXTURE','patients',$6,'{}'::jsonb)`,
          [organizationA, authorizedUser.appUserId, patientA, organizationB, organizationBUser.appUserId, patientB],
        );

        const patientIds = [patientA, patientB];
        const organizationIds = [organizationA, organizationB];
        const snapshot = async () => {
          const rows = [];
          for (const table of patientTables) {
            const patientColumn = table === 'patients' ? 'id' : 'patient_id';
            const result = await client.query(
              `SELECT COALESCE(jsonb_agg(row_data ORDER BY row_data->>'id'), '[]'::jsonb) AS rows
               FROM (SELECT to_jsonb(t) AS row_data FROM hms.${table} t
                     WHERE t.${patientColumn}=ANY($1::uuid[])) scoped`,
              [patientIds],
            );
            rows.push([table, result.rows[0].rows]);
          }
          const audits = await client.query(
            `SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.id), '[]'::jsonb) AS rows
             FROM hms.audit_logs a WHERE a.organization_id=ANY($1::uuid[])`,
            [organizationIds],
          );
          return { rows: Object.fromEntries(rows), audits: audits.rows[0].rows };
        };

        const routeCases = [
          {
            name: 'patient update', route: patientRoute, method: 'PATCH',
            path: `/api/v1/patients/${patientA}`, body: { last_name: 'Updated by authenticated API' },
            status: 200, table: 'patients', idColumn: 'id', audit: 'PATIENT_UPDATED',
          },
          {
            name: 'contact creation', route: contactsRoute, method: 'POST',
            path: `/api/v1/patients/${patientA}/contacts`, body: { contact_type: 'phone', contact_value: '+252600009901', label: 'synthetic test' },
            status: 201, table: 'patient_contacts', audit: null,
          },
          {
            name: 'address creation', route: addressesRoute, method: 'POST',
            path: `/api/v1/patients/${patientA}/addresses`, body: { line1: 'Synthetic Mutation Address', city: 'Hargeisa', country_code: 'SO' },
            status: 201, table: 'patient_addresses', audit: null,
          },
          {
            name: 'flag creation', route: flagsRoute, method: 'POST',
            path: `/api/v1/patients/${patientA}/flags`, body: { flag_type: 'synthetic', title: 'Synthetic registry flag' },
            status: 201, table: 'patient_flags', audit: null,
          },
          {
            name: 'identifier creation', route: identifiersRoute, method: 'POST',
            path: `/api/v1/patients/${patientA}/identifiers`, body: { identifier_type: 'synthetic', identifier_value: `SYN-MUT-${patientA.slice(0, 8)}`, issuer: 'integration test' },
            status: 201, table: 'patient_identifiers', audit: null,
          },
          {
            name: 'preference update', route: preferencesRoute, method: 'PATCH',
            path: `/api/v1/patients/${patientA}/preferences`, body: { communication_language: 'so', communication_method: 'sms', consent_to_sms: true },
            status: 200, table: 'patient_preferences', idColumn: 'patient_id', audit: null,
          },
          {
            name: 'relative creation', route: relativesRoute, method: 'POST',
            path: `/api/v1/patients/${patientA}/relatives`, body: { relationship_type: 'synthetic', full_name: 'Synthetic Authorized Relative', is_emergency_contact: true },
            status: 201, table: 'patient_related_people', audit: null,
          },
          {
            name: 'allergy creation', route: allergiesRoute, method: 'POST',
            path: `/api/v1/patients/${patientA}/allergies`, body: { patientId: patientA, substanceName: 'Synthetic test substance' },
            status: 201, table: 'allergies', audit: 'ALLERGY_CREATED',
          },
          {
            name: 'care-plan creation', route: carePlansRoute, method: 'POST',
            path: `/api/v1/patients/${patientA}/care-plans`, body: { title: 'Synthetic registry care plan', description: 'Test-only care plan' },
            status: 201, table: 'care_plans', audit: null,
          },
          {
            name: 'clinical-note creation', route: clinicalNotesRoute, method: 'POST',
            path: `/api/v1/patients/${patientA}/clinical-notes`, body: { noteType: 'synthetic', title: 'Synthetic draft', body: 'Non-clinical integration fixture.', status: 'draft' },
            status: 201, table: 'clinical_notes', audit: 'CLINICAL_NOTE_CREATED',
          },
          {
            name: 'condition creation', route: conditionsRoute, method: 'POST',
            path: `/api/v1/patients/${patientA}/conditions`, body: { name: 'Synthetic test condition' },
            status: 201, table: 'conditions', audit: 'CONDITION_RECORDED',
          },
          {
            name: 'observation creation', route: observationsRoute, method: 'POST',
            path: `/api/v1/patients/${patientA}/observations`, body: { name: 'Synthetic temperature observation', valueNumeric: 36.8, unit: 'Cel' },
            status: 201, table: 'observations', audit: null,
          },
          {
            name: 'procedure creation', route: proceduresRoute, method: 'POST',
            path: `/api/v1/patients/${patientA}/procedures`, body: { name: 'Synthetic test procedure', note: 'Non-clinical integration fixture.' },
            status: 201, table: 'procedures', audit: 'PROCEDURE_RECORDED',
          },
          {
            name: 'referral creation', route: referralsRoute, method: 'POST',
            path: `/api/v1/patients/${patientA}/referrals`, body: { patientId: patientA, reason: 'Synthetic integration referral reason' },
            status: 201, table: 'referrals', audit: null,
          },
          {
            name: 'triage assessment creation', route: triageRoute, method: 'POST',
            path: `/api/v1/patients/${patientA}/triage-assessments`, body: { encounterId: encounterA, acuityLevel: 3, chiefComplaint: 'Synthetic test-only reason' },
            status: 201, table: 'triage_assessments', audit: 'triage_assessment.created',
            headers: { 'Idempotency-Key': `patient-registry-triage-${id()}`, 'X-Request-Id': id() },
          },
        ];

        const queryPersisted = async (entry, responseData) => {
          if (entry.table === 'patient_preferences') {
            const result = await client.query(
              `SELECT to_jsonb(p) AS row FROM hms.patient_preferences p WHERE p.patient_id=$1`,
              [patientA],
            );
            assert.equal(result.rowCount, 1, 'the preference row persists');
            assert.equal(result.rows[0].row.communication_language, 'so');
            assert.equal(result.rows[0].row.communication_method, 'sms');
            assert.equal(result.rows[0].row.consent_to_sms, true);
            return patientA;
          }
          const rowId = responseData?.id ?? responseData?.patientId ?? responseData?.patient_id;
          assert.equal(typeof rowId, 'string', `${entry.name} response includes a persisted resource id`);
          const idColumn = entry.idColumn ?? 'id';
          const result = await client.query(
            `SELECT to_jsonb(t) AS row FROM hms.${entry.table} t WHERE t.${idColumn}=$1`,
            [rowId],
          );
          assert.equal(result.rowCount, 1, `${entry.name} row persists`);
          if (entry.table !== 'patients') assert.equal(result.rows[0].row.patient_id, patientA);
          else {
            assert.equal(result.rows[0].row.organization_id, organizationA);
            assert.equal(result.rows[0].row.last_name, 'Updated by authenticated API');
          }
          return rowId;
        };

        const responseFor = async (entry, identity, organizationId, patientId = patientA) => readResponse(await invoke(
          entry.route,
          entry.method,
          entry.path.replaceAll(patientA, patientId),
          identity,
          organizationId,
          entry.body,
          { patientId },
          entry.headers,
        ));

        const completed = [];
        for (const entry of routeCases) {
          const response = await responseFor(entry, authorizedUser, organizationA);
          assert.equal(response.status, entry.status, `${entry.name} returns its source-defined success status`);
          assert.equal(response.body.success, true, `${entry.name} succeeds`);
          const resourceId = await queryPersisted(entry, response.body.data);
          if (entry.audit) {
            const audit = await client.query(
              `SELECT user_id,action,entity_type,entity_id,patient_id
               FROM hms.audit_logs WHERE organization_id=$1 AND action=$2 AND entity_id=$3
               ORDER BY id DESC LIMIT 1`,
              [organizationA, entry.audit, resourceId],
            );
            assert.equal(audit.rowCount, 1, `${entry.name} writes its implemented audit event`);
            assert.equal(audit.rows[0].user_id, authorizedUser.appUserId,
              `${entry.name} audit attribution resolves to the authenticated application user`);
            assert.equal(audit.rows[0].patient_id, patientA);
          }
          completed.push({ name: entry.name, resourceId, audit: entry.audit });
        }

        const deniedResults = [];
        for (const entry of routeCases) {
          const before = await snapshot();
          const denied = await responseFor(entry, unprivilegedUser, organizationA);
          assert.equal(denied.status, 403, `${entry.name} is denied without its required permission`);
          assert.equal(denied.body.success, false);
          assert.deepEqual(await snapshot(), before,
            `${entry.name} missing-permission request leaves all synthetic patient records and audit history unchanged`);
          deniedResults.push({ name: entry.name, status: denied.status });
        }

        const beforeCrossOrganization = await snapshot();
        const crossOrganizationUpdate = await responseFor(routeCases[0], organizationBUser, organizationB, patientA);
        assert.equal(crossOrganizationUpdate.status, 404,
          'Organization B patient update uses the service organization-scoped lookup and returns not found');
        assert.deepEqual(await snapshot(), beforeCrossOrganization,
          'cross-organization patient update leaves both organizations, related resources, and audits unchanged');

        return {
          successfulRoutes: completed,
          missingPermissionStatuses: deniedResults,
          crossOrganizationUpdateStatus: crossOrganizationUpdate.status,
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
    assert.equal(replay.result.successfulRoutes.length, 15);
    assert.equal(replay.result.missingPermissionStatuses.length, 15);
    assert.ok(replay.result.missingPermissionStatuses.every((entry) => entry.status === 403));
    assert.equal(replay.result.crossOrganizationUpdateStatus, 404);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
