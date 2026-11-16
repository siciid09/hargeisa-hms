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
const signingKeyId = 'patient-registry-remaining-reads-local-key';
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

async function invoke(route, method, pathname, identity, organizationId, body, params = undefined, tokenOverride = undefined) {
  const token = tokenOverride ?? await signedToken(identity.authUserId);
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
  if (organizationId !== null) headers['X-Organization-Id'] = organizationId;
  const request = new Request(`http://127.0.0.1${pathname}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  Object.defineProperty(request, 'nextUrl', { value: new URL(request.url) });
  return params === undefined
    ? route[method](request)
    : route[method](request, { params: Promise.resolve(params) });
}

async function createPortalIdentity(client) {
  const authUserId = id();
  const appUserId = id();
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `patient-portal-${appUserId.slice(0, 8)}`],
  );
  return { authUserId, appUserId };
}

async function readResponse(response) {
  return { status: response.status, body: await response.json() };
}

function assertErrorDoesNotExposeData(body, label) {
  assert.equal(body.success, false, `${label} returns an error response`);
  assert.equal(Object.prototype.hasOwnProperty.call(body, 'data'), false,
    `${label} omits the data property rather than returning protected data`);
  assert.ok(body.error
    && typeof body.error.code === 'string'
    && typeof body.error.message === 'string', `${label} includes the standard error object`);
}

async function createIdentity(client, { organizationId, grants }) {
  const authUserId = id();
  const appUserId = id();
  const staffId = id();
  const roleId = id();
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `patient-registry-reads-${appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Registry Reader','active')`,
    [staffId, organizationId, appUserId, `PAT-READ-${staffId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,'Synthetic Patient Registry Read Role',true,false)`,
    [roleId, organizationId, `patient-registry-read-${roleId.slice(0, 8)}`],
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

const readPermissions = ['patients.read', 'clinical_notes.read', 'triage_assessments.read'];
const snapshotTables = [
  'patients', 'patient_contacts', 'patient_addresses', 'patient_identifiers',
  'patient_related_people', 'patient_flags', 'patient_preferences', 'patient_user_links',
  'clinical_notes', 'triage_assessments', 'triage_assessment_history',
  'emergency_action_requests', 'encounters',
];

test('patient health unexpected errors use the sanitized standard response', async () => {
  const { errorResponse } = await import('../src/lib/response.ts');
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const response = errorResponse(new Error('synthetic internal database detail'));
    const body = await response.json();
    assert.equal(response.status, 500);
    assert.equal(body.success, false);
    assert.equal(body.error.code, 'InternalServerError');
    assert.equal(body.error.message, 'An unexpected internal server error occurred.');
    assert.equal(JSON.stringify(body).includes('synthetic internal database detail'), false,
      'unexpected internal error details are not returned to the caller');
  } finally {
    console.error = originalConsoleError;
  }
});

test('Patient Registry remaining read routes enforce permissions and organization scope', {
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
        const [patientsRoute, searchRoute, contactsRoute, addressesRoute, flagsRoute,
          identifiersRoute, preferencesRoute, relativesRoute, activityRoute, healthRoute,
          clinicalNotesRoute, triageAssessmentsRoute] = await Promise.all([
          import('../src/app/api/v1/patients/route.ts'),
          import('../src/app/api/v1/patients/search/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/contacts/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/addresses/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/flags/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/identifiers/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/preferences/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/relatives/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/activity/route.ts'),
          import('../src/app/api/v1/patients/me/health/route.ts'),
          import('../src/app/api/v1/patients/[patientId]/clinical-notes/route.ts'),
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
          [organizationA, `Synthetic Patient Read A ${organizationA}`, organizationB, `Synthetic Patient Read B ${organizationB}`],
        );
        const userA = await createIdentity({
          query: client.query.bind(client),
        }, { organizationId: organizationA, grants: readPermissions });
        const userB = await createIdentity({
          query: client.query.bind(client),
        }, { organizationId: organizationB, grants: readPermissions });
        const noPatientReadA = await createIdentity({
          query: client.query.bind(client),
        }, { organizationId: organizationA, grants: [] });
        const noClinicalReadA = await createIdentity({
          query: client.query.bind(client),
        }, { organizationId: organizationA, grants: ['patients.read', 'triage_assessments.read'] });
        const noTriageReadA = await createIdentity({
          query: client.query.bind(client),
        }, { organizationId: organizationA, grants: ['patients.read', 'clinical_notes.read'] });
        const portalIdentity = await createPortalIdentity(client);
        const unlinkedPortalIdentity = await createPortalIdentity(client);

        const catalog = await client.query(
          `SELECT code FROM hms.permissions WHERE code=ANY($1::text[]) ORDER BY code`,
          [readPermissions],
        );
        assert.deepEqual(catalog.rows.map((row) => row.code), [...readPermissions].sort(),
          'clean-install replay must contain the read permissions used by these routes');

        await client.query(
          `INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status,metadata)
           VALUES($1,$2,$3,$4,'Fixture','active','{}'::jsonb),($5,$6,$7,$8,'Fixture','active','{}'::jsonb)`,
          [patientA, organizationA, `SYN-READ-A-${patientA.slice(0, 8)}`, `RegistryReadA-${patientA.slice(0, 8)}`,
            patientB, organizationB, `SYN-READ-B-${patientB.slice(0, 8)}`, `RegistryReadB-${patientB.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.facilities(id,organization_id,code,name,active)
           VALUES($1,$2,$3,'Synthetic Patient Read Facility',true)`,
          [facilityA, organizationA, `PAT-READ-${facilityA.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata)
           VALUES($1,$2,$3,$4,'outpatient','in_progress','{}'::jsonb)`,
          [encounterA, facilityA, patientA, `READ-ENC-${encounterA.slice(0, 8)}`],
        );
        const clinicalNoteId = id();
        await client.query(
          `INSERT INTO hms.clinical_notes(id,patient_id,encounter_id,author_staff_id,note_type,title,body,status,confidential,metadata)
           VALUES($1,$2,$3,$4,'synthetic','Synthetic read note','Synthetic non-clinical fixture for authenticated read coverage.','draft',false,'{}'::jsonb)`,
          [clinicalNoteId, patientA, encounterA, userA.staffId],
        );
        const triageId = id();
        await client.query(
          `INSERT INTO hms.triage_assessments(
             id,patient_id,encounter_id,assessed_by_staff_id,chief_complaint,notes,metadata,
             assessment_status,assessment_type,revision_sequence,version
           ) VALUES($1,$2,$3,$4,'Synthetic read fixture','Synthetic non-clinical fixture for authenticated read coverage.',
             '{}'::jsonb,'draft','initial',1,1)`,
          [triageId, patientA, encounterA, userA.staffId],
        );
        await client.query(
          `INSERT INTO hms.patient_user_links(organization_id,user_id,patient_id,relationship_type,active)
           VALUES($1,$2,$3,'self',true)`,
          [organizationA, portalIdentity.appUserId, patientA],
        );
        await client.query(
          `INSERT INTO hms.audit_logs(organization_id,user_id,patient_id,action,entity_type,entity_id,new_values)
           VALUES($1,$2,$3,'SYNTHETIC_REMAINING_READ_FIXTURE','patients',$3,'{}'::jsonb),
                 ($4,$5,$6,'SYNTHETIC_REMAINING_READ_FIXTURE','patients',$6,'{}'::jsonb)`,
          [organizationA, userA.appUserId, patientA, organizationB, userB.appUserId, patientB],
        );

        const patientIds = [patientA, patientB];
        const organizationIds = [organizationA, organizationB];
        const snapshot = async () => {
          const rows = [];
          for (const table of snapshotTables) {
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

        const noPermissionReads = [
          ['patients.read list', patientsRoute, '/api/v1/patients', noPatientReadA],
          ['patients.read search', searchRoute, `/api/v1/patients/search?q=RegistryReadA-${patientA.slice(0, 8)}`, noPatientReadA],
          ['patients.read contacts', contactsRoute, `/api/v1/patients/${patientA}/contacts`, noPatientReadA],
          ['patients.read addresses', addressesRoute, `/api/v1/patients/${patientA}/addresses`, noPatientReadA],
          ['patients.read flags', flagsRoute, `/api/v1/patients/${patientA}/flags`, noPatientReadA],
          ['patients.read identifiers', identifiersRoute, `/api/v1/patients/${patientA}/identifiers`, noPatientReadA],
          ['patients.read preferences', preferencesRoute, `/api/v1/patients/${patientA}/preferences`, noPatientReadA],
          ['patients.read relatives', relativesRoute, `/api/v1/patients/${patientA}/relatives`, noPatientReadA],
          ['patients.read activity', activityRoute, `/api/v1/patients/${patientA}/activity`, noPatientReadA],
          ['clinical_notes.read', clinicalNotesRoute, `/api/v1/patients/${patientA}/clinical-notes`, noClinicalReadA],
          ['triage_assessments.read', triageAssessmentsRoute, `/api/v1/patients/${patientA}/triage-assessments`, noTriageReadA],
        ];
        const beforeDeniedReads = await snapshot();
        for (const [label, route, pathname, identity] of noPermissionReads) {
          const params = pathname.includes('/patients/') && !pathname.includes('/patients/me/')
            ? { patientId: patientA }
            : undefined;
          const denied = await readResponse(await invoke(route, 'GET', pathname, identity, organizationA, undefined, params));
          assert.equal(denied.status, 403, `${label} is denied without its required permission`);
          assertErrorDoesNotExposeData(denied.body, label);
        }
        assert.deepEqual(await snapshot(), beforeDeniedReads,
          'missing read permissions leave patient resources and both organizations’ audit history unchanged');

        const beforeScopedReads = await snapshot();
        const listB = await readResponse(await invoke(patientsRoute, 'GET', '/api/v1/patients', userB, organizationB));
        assert.equal(listB.status, 200);
        assert.deepEqual(listB.body.data.map((row) => row.id), [patientB],
          'Organization B list results contain only Organization B patients');
        const listForeignAFromB = await readResponse(await invoke(
          patientsRoute, 'GET', `/api/v1/patients?q=RegistryReadA-${patientA.slice(0, 8)}`, userB, organizationB,
        ));
        assert.equal(listForeignAFromB.status, 200);
        assert.deepEqual(listForeignAFromB.body.data, [],
          'Organization B patient-list search does not reveal an Organization A patient');
        const searchOwnB = await readResponse(await invoke(
          searchRoute, 'GET', `/api/v1/patients/search?q=RegistryReadB-${patientB.slice(0, 8)}`, userB, organizationB,
        ));
        assert.equal(searchOwnB.status, 200);
        assert.deepEqual(searchOwnB.body.data.map((row) => row.id), [patientB]);
        const searchForeignAFromB = await readResponse(await invoke(
          searchRoute, 'GET', `/api/v1/patients/search?q=RegistryReadA-${patientA.slice(0, 8)}`, userB, organizationB,
        ));
        assert.equal(searchForeignAFromB.status, 200);
        assert.deepEqual(searchForeignAFromB.body.data, [],
          'Organization B search does not reveal an Organization A patient');

        const clinicalNotes = await readResponse(await invoke(
          clinicalNotesRoute, 'GET', `/api/v1/patients/${patientA}/clinical-notes`, userA, organizationA, undefined, { patientId: patientA },
        ));
        assert.equal(clinicalNotes.status, 200);
        assert.ok(clinicalNotes.body.data.some((row) => row.id === clinicalNoteId && row.title === 'Synthetic read note'),
          'clinical-note read returns the matching persisted synthetic fixture');
        const triage = await readResponse(await invoke(
          triageAssessmentsRoute, 'GET', `/api/v1/patients/${patientA}/triage-assessments`, userA, organizationA, undefined, { patientId: patientA },
        ));
        assert.equal(triage.status, 200);
        assert.ok(triage.body.data.some((row) => row.id === triageId && row.chiefComplaint === 'Synthetic read fixture'),
          'triage read returns the matching persisted synthetic fixture');

        const foreignClinicalNotes = await readResponse(await invoke(
          clinicalNotesRoute, 'GET', `/api/v1/patients/${patientA}/clinical-notes`, userB, organizationB, undefined, { patientId: patientA },
        ));
        assert.equal(foreignClinicalNotes.status, 404);
        assertErrorDoesNotExposeData(foreignClinicalNotes.body, 'cross-organization clinical-note read');
        const foreignTriage = await readResponse(await invoke(
          triageAssessmentsRoute, 'GET', `/api/v1/patients/${patientA}/triage-assessments`, userB, organizationB, undefined, { patientId: patientA },
        ));
        assert.equal(foreignTriage.status, 404);
        assertErrorDoesNotExposeData(foreignTriage.body, 'cross-organization triage read');

        const portalAssignments = await client.query(
          `SELECT
             (SELECT count(*)::int FROM hms.staff WHERE user_id=$1) AS staff_count,
             (SELECT count(*)::int FROM hms.user_roles WHERE user_id=$1) AS role_count`,
          [portalIdentity.appUserId],
        );
        assert.equal(portalAssignments.rows[0].staff_count, 0,
          'the linked patient portal account has no staff record');
        assert.equal(portalAssignments.rows[0].role_count, 0,
          'the linked patient portal account has no staff role assignment');

        const linkedHealth = await readResponse(await invoke(
          healthRoute, 'GET', '/api/v1/patients/me/health', portalIdentity, null,
        ));
        assert.equal(linkedHealth.status, 200);
        assert.equal(linkedHealth.body.data.patientId, patientA);
        assert.equal(linkedHealth.body.data.patient.organization_id, organizationA,
          'the health overview is scoped to the linked patient organization when no organization header is sent');
        assert.notEqual(linkedHealth.body.data.patient.id, patientB,
          'the health overview cannot return the other organization patient');

        const otherOrganizationContext = await readResponse(await invoke(
          healthRoute, 'GET', '/api/v1/patients/me/health', portalIdentity, organizationB,
        ));
        assert.equal(otherOrganizationContext.status, 403,
          'a valid organization header that differs from the active patient link is forbidden');
        assertErrorDoesNotExposeData(otherOrganizationContext.body, 'health request with an unauthorized organization context');

        const malformedOrganizationContext = await readResponse(await invoke(
          healthRoute, 'GET', '/api/v1/patients/me/health', portalIdentity, 'not-a-uuid',
        ));
        assert.equal(malformedOrganizationContext.status, 400,
          'a malformed organization header is an invalid request');
        assertErrorDoesNotExposeData(malformedOrganizationContext.body, 'health request with malformed organization context');

        const unlinkedHealth = await readResponse(await invoke(
          healthRoute, 'GET', '/api/v1/patients/me/health', unlinkedPortalIdentity, null,
        ));
        assert.equal(unlinkedHealth.status, 404);
        assert.equal(unlinkedHealth.body.error.code, 'PATIENT_ACCOUNT_NOT_LINKED');
        assert.equal(unlinkedHealth.body.data, null,
          'unlinked patient accounts receive no patient health data');

        const invalidAuthentication = await readResponse(await invoke(
          healthRoute,
          'GET',
          '/api/v1/patients/me/health',
          portalIdentity,
          null,
          undefined,
          undefined,
          'not-a-valid-jwt',
        ));
        assert.equal(invalidAuthentication.status, 401);
        assert.equal(invalidAuthentication.body.error.code, 'UnauthorizedError');
        assertErrorDoesNotExposeData(invalidAuthentication.body, 'invalid patient portal JWT');

        const expiredToken = await new SignJWT({})
          .setProtectedHeader({ alg: 'ES256', kid: signingKeyId })
          .setIssuer(`${localJwksBase}/auth/v1`)
          .setAudience('authenticated')
          .setSubject(portalIdentity.authUserId)
          .setIssuedAt()
          .setExpirationTime(Math.floor(Date.now() / 1000) - 1)
          .sign(privateKey);
        const expiredAuthentication = await readResponse(await invoke(
          healthRoute,
          'GET',
          '/api/v1/patients/me/health',
          portalIdentity,
          null,
          undefined,
          undefined,
          expiredToken,
        ));
        assert.equal(expiredAuthentication.status, 401);
        assert.equal(expiredAuthentication.body.error.code, 'UnauthorizedError');
        assertErrorDoesNotExposeData(expiredAuthentication.body, 'expired patient portal JWT');

        assert.deepEqual(await snapshot(), beforeScopedReads,
          'organization-scoped and alternate-context reads do not mutate patient or audit state');

        return {
          missingPermissionReadCount: noPermissionReads.length,
          organizationBListCount: listB.body.data.length,
          organizationBListForeignCount: listForeignAFromB.body.data.length,
          organizationBSearchOwnCount: searchOwnB.body.data.length,
          organizationBSearchForeignCount: searchForeignAFromB.body.data.length,
          clinicalNoteRows: clinicalNotes.body.data.length,
          triageRows: triage.body.data.length,
          clinicalNoteCrossOrganizationStatus: foreignClinicalNotes.status,
          triageCrossOrganizationStatus: foreignTriage.status,
          healthOtherOrganizationContextStatus: otherOrganizationContext.status,
          healthMalformedOrganizationContextStatus: malformedOrganizationContext.status,
          healthUnlinkedStatus: unlinkedHealth.status,
          healthInvalidAuthenticationStatus: invalidAuthentication.status,
          healthExpiredAuthenticationStatus: expiredAuthentication.status,
          permissionCatalogCodes: catalog.rows.map((row) => row.code),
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
    assert.equal(replay.result.missingPermissionReadCount, 11);
    assert.equal(replay.result.organizationBListCount, 1);
    assert.equal(replay.result.organizationBListForeignCount, 0);
    assert.equal(replay.result.organizationBSearchOwnCount, 1);
    assert.equal(replay.result.organizationBSearchForeignCount, 0);
    assert.equal(replay.result.clinicalNoteCrossOrganizationStatus, 404);
    assert.equal(replay.result.triageCrossOrganizationStatus, 404);
    assert.equal(replay.result.healthOtherOrganizationContextStatus, 403);
    assert.equal(replay.result.healthMalformedOrganizationContextStatus, 400);
    assert.equal(replay.result.healthUnlinkedStatus, 404);
    assert.equal(replay.result.healthInvalidAuthenticationStatus, 401);
    assert.equal(replay.result.healthExpiredAuthenticationStatus, 401);
    assert.deepEqual(replay.result.permissionCatalogCodes, [...readPermissions].sort());
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
