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
const signingKeyId = 'patient-registry-local-integration-key';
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

async function invoke(route, method, pathname, identity, organizationId, body, params = undefined) {
  const token = await signedToken(identity.authUserId);
  const request = new Request(`http://127.0.0.1${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Organization-Id': organizationId,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  // The production route receives NextRequest. Direct handler invocation uses
  // the native Request API plus the same parsed URL consumed by these handlers.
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
  const roleId = id();
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `patient-registry-${appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Registry Actor','active')`,
    [staffId, organizationId, appUserId, `PAT-REG-${staffId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,'Synthetic Patient Registry API Role',true,false)`,
    [roleId, organizationId, `patient-registry-${roleId.slice(0, 8)}`],
  );
  const insertedGrants = await client.query(
    `INSERT INTO hms.role_permissions(role_id,permission_id)
     SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`,
    [roleId, grants],
  );
  assert.equal(insertedGrants.rowCount, grants.length,
    'clean-install replay must register every permission granted to a synthetic Patient Registry role');
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active) VALUES($1,$2,true)`,
    [appUserId, roleId],
  );
  return { authUserId, appUserId, staffId, roleId };
}

test('Patient Registry authenticated API routes enforce current catalog permissions and organization scope', {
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
        const [patientsRoute, patientRoute, activityRoute, addressesRoute, contactsRoute,
          flagsRoute, identifiersRoute, preferencesRoute, relativesRoute, healthRoute,
          clinicalNotesRoute, allergiesRoute, carePlansRoute, conditionsRoute,
          observationsRoute, proceduresRoute, referralsRoute, triageAssessmentsRoute] = await Promise.all([
          import('../src/app/api/v1/patients/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/activity/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/addresses/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/contacts/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/flags/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/identifiers/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/preferences/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/relatives/route.ts'),
          import('../src/app/api/v1/patients/me/health/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/clinical-notes/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/allergies/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/care-plans/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/conditions/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/observations/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/procedures/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/referrals/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/triage-assessments/route.ts'),
        ]);
        const searchRoute = await import('../src/app/api/v1/patients/search/route.ts');

        const organizationA = id();
        const organizationB = id();
        const patientA = id();
        const patientB = id();
        await client.query(
          `INSERT INTO hms.organizations(id,name,timezone) VALUES($1,$2,'UTC'),($3,$4,'UTC')`,
          [organizationA, `Synthetic Patient Registry A ${organizationA}`, organizationB, `Synthetic Patient Registry B ${organizationB}`],
        );

        const userA = await createIdentity(client, { organizationId: organizationA, grants: ['patients.read', 'clinical_notes.read', 'triage_assessments.read'] });
        const noWriteUserA = await createIdentity(client, { organizationId: organizationA, grants: [] });
        const userB = await createIdentity(client, { organizationId: organizationB, grants: ['patients.read', 'clinical_notes.read', 'triage_assessments.read'] });
        const noReadUserA = await createIdentity(client, { organizationId: organizationA, grants: [] });
        const permissionCatalog = await client.query(
          `SELECT code FROM hms.permissions WHERE code=ANY($1::text[]) ORDER BY code`,
          [['patients.read', 'patients.update', 'clinical_notes.read', 'clinical_notes.create',
            'allergies.read', 'allergies.create', 'care_plans.read', 'care_plans.create',
            'conditions.read', 'conditions.create', 'observations.read', 'observations.create',
            'procedures.read', 'procedures.create', 'referrals.read', 'referrals.create',
            'triage_assessments.read', 'triage_assessments.create']],
        );
        const presentCodes = new Set(permissionCatalog.rows.map((row) => row.code));
        assert.ok(presentCodes.has('patients.read'));
        assert.ok(presentCodes.has('clinical_notes.read'));

        await client.query(`
          INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status)
          VALUES ($1,$2,$3,'Synthetic Registry Patient A','Read Case','active'),
                 ($4,$5,$6,'Synthetic Registry Patient B','Read Case','active')
        `, [patientA, organizationA, `SYN-REG-A-${patientA.slice(0, 8)}`, patientB, organizationB, `SYN-REG-B-${patientB.slice(0, 8)}`]);

        // One row in each core Patient Registry subresource lets the authenticated
        // reads prove tenant filtering instead of merely returning empty lists.
        for (const patientId of [patientA, patientB]) {
          const suffix = patientId === patientA ? 'A' : 'B';
          await client.query(`
            INSERT INTO hms.patient_contacts(patient_id,contact_type,contact_value,label)
            VALUES($1,'phone',$2,'Synthetic')`, [patientId, `+2526000000${suffix === 'A' ? '1' : '2'}`]);
          await client.query(`INSERT INTO hms.patient_addresses(patient_id,line1,city,country_code) VALUES($1,$2,'Hargeisa','SO')`, [patientId, `Synthetic ${suffix} address`]);
          await client.query(`INSERT INTO hms.patient_identifiers(patient_id,identifier_type,identifier_value,issuer) VALUES($1,'synthetic',$2,'test')`, [patientId, `SYN-${suffix}-${patientId.slice(0, 8)}`]);
          await client.query(`INSERT INTO hms.patient_related_people(patient_id,relationship_type,full_name) VALUES($1,'synthetic','Synthetic ${suffix} relative')`, [patientId]);
          await client.query(`INSERT INTO hms.patient_flags(patient_id,flag_type,title) VALUES($1,'synthetic','Synthetic ${suffix} flag')`, [patientId]);
          await client.query(`INSERT INTO hms.patient_preferences(patient_id,communication_language,metadata) VALUES($1,$2,'{}'::jsonb)`, [patientId, suffix === 'A' ? 'so' : 'en']);
        }
        await client.query(
          `INSERT INTO hms.patient_user_links(organization_id,user_id,patient_id,relationship_type,active)
           VALUES($1,$2,$3,'self',true)`,
          [organizationA, userA.appUserId, patientA],
        );
        await client.query(
          `INSERT INTO hms.audit_logs(organization_id,user_id,patient_id,action,entity_type,entity_id,new_values)
           VALUES($1,$2,$3,'SYNTHETIC_REGISTRY_FIXTURE','patients',$3,'{}'::jsonb),
                 ($4,$5,$6,'SYNTHETIC_REGISTRY_FIXTURE','patients',$6,'{}'::jsonb)`,
          [organizationA, userA.appUserId, patientA, organizationB, userB.appUserId, patientB],
        );

        const patientIds = [patientA, patientB];
        const snapshot = async () => {
          const tables = [
            'patients', 'patient_contacts', 'patient_addresses', 'patient_identifiers',
            'patient_related_people', 'patient_flags', 'patient_preferences', 'allergies',
            'care_plans', 'clinical_notes', 'conditions', 'observations', 'procedures',
            'referrals', 'triage_assessments',
          ];
          const counts = [];
          for (const table of tables) {
            const patientIdColumn = table === 'patients' ? 'id' : 'patient_id';
            const result = await client.query(
              `SELECT count(*)::int AS count FROM hms.${table} WHERE ${patientIdColumn}=ANY($1::uuid[])`,
              [patientIds],
            );
            counts.push([table, result.rows[0].count]);
          }
          const patientValues = await client.query(
            `SELECT id,organization_id,medical_record_number,first_name,middle_name,last_name,
                    preferred_name,sex_at_birth,gender_identity,date_of_birth,date_of_birth_estimated,
                    marital_status,nationality,occupation,preferred_language,blood_group,rhesus_factor,
                    updated_at
             FROM hms.patients WHERE id=ANY($1::uuid[]) ORDER BY id`,
            [patientIds],
          );
          const preferenceValues = await client.query(
            `SELECT pref.patient_id,pref.communication_language,pref.communication_method,
                    pref.accessibility_needs,pref.religious_or_cultural_notes,pref.privacy_notes,
                    pref.consent_to_sms,pref.consent_to_email,pref.metadata,pref.updated_at
             FROM hms.patient_preferences pref
             WHERE pref.patient_id=ANY($1::uuid[]) ORDER BY pref.patient_id`,
            [patientIds],
          );
          const audits = await client.query(
            `SELECT id,organization_id,user_id,patient_id,action,entity_type,entity_id,
                    old_values::text AS old_values,new_values::text AS new_values
             FROM hms.audit_logs WHERE organization_id=ANY($1::uuid[]) ORDER BY id`,
            [[organizationA, organizationB]],
          );
          return {
            counts: Object.fromEntries(counts),
            patientValues: patientValues.rows,
            preferenceValues: preferenceValues.rows,
            audits: audits.rows,
          };
        };

        const responseA = async (route, method, pathname, body, patientId = patientA) => readResponse(await invoke(
          route, method, pathname, userA, organizationA, body, { patientId },
        ));

        const list = await readResponse(await invoke(patientsRoute, 'GET', '/api/v1/patients?q=Synthetic Registry Patient', userA, organizationA));
        assert.equal(list.status, 200);
        assert.equal(list.body.success, true);
        assert.deepEqual(list.body.data.map((row) => row.id), [patientA]);
        const search = await readResponse(await invoke(searchRoute, 'GET', '/api/v1/patients/search?q=Synthetic Registry Patient', userA, organizationA));
        assert.equal(search.status, 200);
        assert.deepEqual(search.body.data.map((row) => row.id), [patientA]);

        const detail = await responseA(patientRoute, 'GET', `/api/v1/patients/${patientA}`);
        assert.equal(detail.status, 200);
        assert.equal(detail.body.data.id, patientA);
        assert.equal(detail.body.data.organization_id, undefined, 'patient detail DTO does not expose organization internals');
        const activity = await responseA(activityRoute, 'GET', `/api/v1/patients/${patientA}/activity`);
        assert.equal(activity.status, 200);
        assert.ok(activity.body.data.some((event) => event.action === 'SYNTHETIC_REGISTRY_FIXTURE'
          && event.actorName === 'Synthetic Registry Actor'),
        'patient activity returns the fixture audit event with its staff actor attribution');

        const coreReads = [
          ['contacts', contactsRoute, `/api/v1/patients/${patientA}/contacts`, 'contact_value', '+25260000001'],
          ['addresses', addressesRoute, `/api/v1/patients/${patientA}/addresses`, 'line1', 'Synthetic A address'],
          ['identifiers', identifiersRoute, `/api/v1/patients/${patientA}/identifiers`, 'identifier_value', `SYN-A-${patientA.slice(0, 8)}`],
          ['relatives', relativesRoute, `/api/v1/patients/${patientA}/relatives`, 'full_name', 'Synthetic A relative'],
          ['flags', flagsRoute, `/api/v1/patients/${patientA}/flags`, 'title', 'Synthetic A flag'],
        ];
        for (const [name, route, pathname, field, expected] of coreReads) {
          const own = await responseA(route, 'GET', pathname);
          assert.equal(own.status, 200, `${name} read succeeds with patients.read`);
          assert.ok(own.body.data.some((row) => row[field] === expected), `${name} returns the Organization A fixture`);
          const foreign = await responseA(route, 'GET', pathname.replace(patientA, patientB), undefined, patientB);
          assert.equal(foreign.status, 200, `${name} cross-organization list remains a successful empty result`);
          assert.deepEqual(foreign.body.data, [], `${name} does not expose Organization B data to Organization A`);
        }
        const ownPreferences = await responseA(preferencesRoute, 'GET', `/api/v1/patients/${patientA}/preferences`);
        assert.equal(ownPreferences.status, 200);
        assert.equal(ownPreferences.body.data.communication_language, 'so');
        const foreignPreferences = await responseA(preferencesRoute, 'GET', `/api/v1/patients/${patientB}/preferences`, undefined, patientB);
        assert.equal(foreignPreferences.status, 200);
        assert.equal(foreignPreferences.body.data, null);

        const clinicalNotes = await responseA(clinicalNotesRoute, 'GET', `/api/v1/patients/${patientA}/clinical-notes`);
        assert.equal(clinicalNotes.status, 200, 'clean-install clinical_notes.read supports the Patient Registry note list');
        assert.equal(clinicalNotes.body.success, true);
        const triage = await responseA(triageAssessmentsRoute, 'GET', `/api/v1/patients/${patientA}/triage-assessments`);
        assert.equal(triage.status, 200, 'clean-install triage_assessments.read supports the patient-scoped triage list');
        assert.equal(triage.body.success, true);

        const health = await readResponse(await invoke(healthRoute, 'GET', '/api/v1/patients/me/health', userA, organizationA));
        assert.equal(health.status, 200);
        assert.equal(health.body.data.patientId, patientA);
        assert.equal(health.body.data.patient.id, patientA);
        const unlinkedHealth = await readResponse(await invoke(healthRoute, 'GET', '/api/v1/patients/me/health', noReadUserA, organizationA));
        assert.equal(unlinkedHealth.status, 404);
        assert.equal(unlinkedHealth.body.error.code, 'PATIENT_ACCOUNT_NOT_LINKED');

        const crossOrganizationDetail = await readResponse(await invoke(
          patientRoute, 'GET', `/api/v1/patients/${patientA}`, userB, organizationB, undefined, { patientId: patientA },
        ));
        assert.equal(crossOrganizationDetail.status, 404);
        const crossOrganizationActivity = await readResponse(await invoke(
          activityRoute, 'GET', `/api/v1/patients/${patientA}/activity`, userB, organizationB, undefined, { patientId: patientA },
        ));
        assert.equal(crossOrganizationActivity.status, 404);

        const deniedReads = [
          ['allergies.read', allergiesRoute, `/api/v1/patients/${patientA}/allergies`],
          ['care_plans.read', carePlansRoute, `/api/v1/patients/${patientA}/care-plans`],
          ['conditions.read', conditionsRoute, `/api/v1/patients/${patientA}/conditions`],
          ['observations.read', observationsRoute, `/api/v1/patients/${patientA}/observations`],
          ['procedures.read', proceduresRoute, `/api/v1/patients/${patientA}/procedures`],
          ['referrals.read', referralsRoute, `/api/v1/patients/${patientA}/referrals`],
        ];
        for (const [permission, route, pathname] of deniedReads) {
          const denied = await readResponse(await invoke(route, 'GET', pathname, userA, organizationA, undefined, { patientId: patientA }));
          assert.equal(denied.status, 403, `${permission} is required for its Patient Registry read route`);
          assert.equal(denied.body.error.code, 'ForbiddenError');
          assert.ok(denied.body.error.message.includes(permission));
        }

        const beforeDeniedPatientRead = await snapshot();
        const deniedPatientRead = await readResponse(await invoke(
          patientRoute, 'GET', `/api/v1/patients/${patientA}`, noReadUserA, organizationA, undefined, { patientId: patientA },
        ));
        assert.equal(deniedPatientRead.status, 403);
        assert.equal(deniedPatientRead.body.error.code, 'ForbiddenError');
        assert.ok(deniedPatientRead.body.error.message.includes('patients.read'));
        assert.deepEqual(await snapshot(), beforeDeniedPatientRead,
          'missing patients.read returns before exposing or changing Patient Registry state');

        const beforeDeniedWrites = await snapshot();
        const deniedWrites = [
          ['patients.update', patientRoute, 'PATCH', `/api/v1/patients/${patientA}`, { last_name: 'Must Not Change' }, { patientId: patientA }],
          ['patients.update', contactsRoute, 'POST', `/api/v1/patients/${patientA}/contacts`, { contact_type: 'phone', contact_value: '+25260000099' }, { patientId: patientA }],
          ['patients.update', addressesRoute, 'POST', `/api/v1/patients/${patientA}/addresses`, { line1: 'Must Not Persist' }, { patientId: patientA }],
          ['patients.update', flagsRoute, 'POST', `/api/v1/patients/${patientA}/flags`, { flag_type: 'synthetic', title: 'Must Not Persist' }, { patientId: patientA }],
          ['patients.update', identifiersRoute, 'POST', `/api/v1/patients/${patientA}/identifiers`, { identifier_type: 'synthetic', identifier_value: 'MUST-NOT-PERSIST' }, { patientId: patientA }],
          ['patients.update', preferencesRoute, 'PATCH', `/api/v1/patients/${patientA}/preferences`, { communication_language: 'Must Not Change' }, { patientId: patientA }],
          ['patients.update', relativesRoute, 'POST', `/api/v1/patients/${patientA}/relatives`, { relationship_type: 'synthetic', full_name: 'Must Not Persist' }, { patientId: patientA }],
          ['allergies.create', allergiesRoute, 'POST', `/api/v1/patients/${patientA}/allergies`, {}, undefined],
          ['care_plans.create', carePlansRoute, 'POST', `/api/v1/patients/${patientA}/care-plans`, {}, { patientId: patientA }],
          ['clinical_notes.create', clinicalNotesRoute, 'POST', `/api/v1/patients/${patientA}/clinical-notes`, {}, { patientId: patientA }],
          ['conditions.create', conditionsRoute, 'POST', `/api/v1/patients/${patientA}/conditions`, {}, { patientId: patientA }],
          ['observations.create', observationsRoute, 'POST', `/api/v1/patients/${patientA}/observations`, {}, { patientId: patientA }],
          ['procedures.create', proceduresRoute, 'POST', `/api/v1/patients/${patientA}/procedures`, {}, { patientId: patientA }],
          ['referrals.create', referralsRoute, 'POST', `/api/v1/patients/${patientA}/referrals`, {}, undefined],
          ['triage_assessments.create', triageAssessmentsRoute, 'POST', `/api/v1/patients/${patientA}/triage-assessments`, {}, { patientId: patientA }],
        ];
        for (const [permission, route, method, pathname, body, params] of deniedWrites) {
          const denied = await readResponse(await invoke(route, method, pathname, noWriteUserA, organizationA, body, params));
          assert.equal(denied.status, 403, `${permission} is required before the corresponding Patient Registry mutation`);
          assert.equal(denied.body.error.code, 'ForbiddenError');
          assert.ok(denied.body.error.message.includes(permission));
        }
        assert.deepEqual(await snapshot(), beforeDeniedWrites,
          'missing permissions leave patient and delegated clinical rows and audit history unchanged');

        const beforeCrossOrganizationPatch = await snapshot();
        const crossOrganizationPatch = await readResponse(await invoke(
          patientRoute, 'PATCH', `/api/v1/patients/${patientA}`, userB, organizationB,
          { last_name: 'Organization B must not change' }, { patientId: patientA },
        ));
        assert.equal(crossOrganizationPatch.status, 403,
          'the synthetic Organization B user has read access only; the update denial occurs at RBAC before service scope lookup');
        assert.deepEqual(await snapshot(), beforeCrossOrganizationPatch);

        return {
          authorizedReadRoutes: 13,
          missingPermissionReadRoutes: deniedReads.length,
          missingPermissionWriteRoutes: deniedWrites.length,
          crossOrganizationDetailStatus: crossOrganizationDetail.status,
          crossOrganizationActivityStatus: crossOrganizationActivity.status,
          crossOrganizationWriteStatus: crossOrganizationPatch.status,
          permissionCatalogCodes: [...presentCodes].sort(),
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
    assert.equal(replay.result.authorizedReadRoutes, 13);
    assert.equal(replay.result.missingPermissionReadRoutes, 6);
    assert.equal(replay.result.missingPermissionWriteRoutes, 15);
    assert.equal(replay.result.crossOrganizationDetailStatus, 404);
    assert.equal(replay.result.crossOrganizationActivityStatus, 404);
    assert.equal(replay.result.crossOrganizationWriteStatus, 403);
    assert.ok(replay.result.permissionCatalogCodes.includes('patients.read'));
    assert.ok(replay.result.permissionCatalogCodes.includes('clinical_notes.read'));
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
