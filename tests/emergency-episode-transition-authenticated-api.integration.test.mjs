import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { register } from 'node:module';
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
const keyId = 'emergency-transition-key';
const { privateKey, publicKey } = await generateKeyPair('ES256');
const publicJwk = { ...await exportJWK(publicKey), kid: keyId, alg: 'ES256', use: 'sig' };
const originalSupabaseUrl = process.env.SUPABASE_URL;
const jwksServer = createServer((request, response) => {
  if (request.url !== '/auth/v1/.well-known/jwks.json') { response.writeHead(404).end(); return; }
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
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) throw new Error('Unsupported psql directive in the approved schema artifact.');
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

async function signedToken(authUserId) {
  return new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: keyId })
    .setIssuer(`${jwksBase}/auth/v1`).setAudience('authenticated').setSubject(authUserId)
    .setIssuedAt().setExpirationTime('5m').sign(privateKey);
}

async function invoke(authUserId, url, { body, key = id() } = {}) {
  const headers = {
    Authorization: `Bearer ${await signedToken(authUserId)}`,
    'Content-Type': 'application/json',
    'Idempotency-Key': key,
    'X-Request-Id': id(),
  };
  const request = new Request(`http://127.0.0.1${url}`, { method: 'POST', headers, body: JSON.stringify(body) });
  Object.defineProperty(request, 'nextUrl', { value: new URL(request.url) });
  return request;
}

async function response(promise) {
  const result = await promise;
  return { status: result.status, body: await result.json() };
}

async function createIdentity(client, { organizationId, authUserId, appUserId, staffId, roleId, grants }) {
  await client.query(`INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1,$2,$3,'active')`, [appUserId, authUserId, `etr-${appUserId.slice(0, 8)}`]);
  await client.query(`INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status) VALUES($1,$2,$3,$4,'Synthetic','Transition Actor','active')`, [staffId, organizationId, appUserId, `ETR-${staffId.slice(0, 8)}`]);
  await client.query(`INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role) VALUES($1,$2,$3,'Synthetic Emergency Transition Role',true,false)`, [roleId, organizationId, `etr-${roleId.slice(0, 8)}`]);
  const result = await client.query(`INSERT INTO hms.role_permissions(role_id,permission_id) SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`, [roleId, grants]);
  assert.equal(result.rowCount, grants.length, 'clean-install replay must register each permission granted to a synthetic role');
  await client.query(`INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id) VALUES($1,$2,true,NULL,NULL)`, [appUserId, roleId]);
  return { authUserId, appUserId, staffId, roleId };
}

test('Emergency episode transitions enforce auth, tenant scope, optimistic versions, and idempotent replay', {
  skip: !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const seedDiscovery = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const artifact = await readFile(new URL(`../${seedDiscovery.manifest.baseline.schemaArtifact}`, import.meta.url));
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalCaFile = process.env.DATABASE_CA_FILE;
  const globalForDatabase = globalThis;
  const previousPool = globalForDatabase.pgPool;
  let pool;

  try {
    const replay = await withDisposablePostgres({ action: async ({ client, target, targetUrl, runId }) => {
      await client.query('BEGIN');
      try { await client.query(stripPgDumpClientDirectives(artifact.toString('utf8'))); await client.query('COMMIT'); }
      catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
      await recordCleanInstallBaseline({ client, baselineInfo, cleanInstallSeeds: seedDiscovery.seeds, provisionerRunId: runId, target });
      await applyMigrations({ client, baselineInfo, cleanInstallSeeds: seedDiscovery.seeds, migrations, targetProjectRef: 'local-test' });

      process.env.DATABASE_URL = targetUrl;
      const caFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(caFile)) process.env.DATABASE_CA_FILE = caFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const eventRoute = await import('../src/app/api/v1/encounters/[encounterId]/emergency-events/route.ts');
        const triageRoute = await import('../src/app/api/v1/emergency-events/[emergencyEventId]/triage-assessments/route.ts');
        const finalizeRoute = await import('../src/app/api/v1/triage-assessments/[triageAssessmentId]/finalize/route.ts');
        const transitionRoute = await import('../src/app/api/v1/emergency-events/[emergencyEventId]/transitions/route.ts');

        const organizations = [id(), id()];
        const facilities = [id(), id()];
        const patients = [id(), id()];
        const encounters = [id(), id()];
        const permissions = ['emergency_events.create', 'emergency_events.update', 'triage_assessments.create', 'triage_assessments.update'];
        await client.query(`INSERT INTO hms.organizations(id,name) VALUES($1,'Synthetic Transition Organization A'),($2,'Synthetic Transition Organization B')`, organizations);
        await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES($1,$3,$4,'Synthetic Transition Facility A',true),($2,$5,$6,'Synthetic Transition Facility B',true)`, [facilities[0], facilities[1], organizations[0], `ETA-${facilities[0].slice(0, 6)}`, organizations[1], `ETB-${facilities[1].slice(0, 6)}`]);
        const actors = {};
        for (const [name, organizationId, grants] of [
          ['authorizedA', organizations[0], permissions],
          ['noEmergencyUpdateA', organizations[0], permissions.filter((permission) => permission !== 'emergency_events.update')],
          ['authorizedB', organizations[1], permissions],
        ]) {
          actors[name] = await createIdentity(client, { organizationId, authUserId: id(), appUserId: id(), staffId: id(), roleId: id(), grants });
        }
        await client.query(`INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status,identity_status,metadata) VALUES($1,$3,$4,'Synthetic','Transition A','active','identified','{}'::jsonb),($2,$5,$6,'Synthetic','Transition B','active','identified','{}'::jsonb)`, [patients[0], patients[1], organizations[0], `ETR-MRN-${patients[0].slice(0, 8)}`, organizations[1], `ETR-MRN-${patients[1].slice(0, 8)}`]);
        await client.query(`INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,service_type,status,metadata) VALUES($1,$2,$3,$4,'emergency','emergency','in_progress','{}'::jsonb),($5,$6,$7,$8,'emergency','emergency','in_progress','{}'::jsonb)`, [encounters[0], facilities[0], patients[0], `ETR-ENC-${encounters[0].slice(0, 8)}`, encounters[1], facilities[1], patients[1], `ETR-ENC-${encounters[1].slice(0, 8)}`]);

        const callEvent = async (actor, encounterId, patientId) => response(eventRoute.POST(await invoke(actor.authUserId, `/api/v1/encounters/${encounterId}/emergency-events`, { body: { patientId, eventType: 'synthetic emergency transition test' } }), { params: Promise.resolve({ encounterId }) }));
        const callTriage = async (actor, eventId) => response(triageRoute.POST(await invoke(actor.authUserId, `/api/v1/emergency-events/${eventId}/triage-assessments`, { body: { acuityLevel: 3, chiefComplaint: 'Synthetic test fixture', arrivalModeCode: 'walk_in', painScore: 2, consciousnessCode: 'alert' } }), { params: Promise.resolve({ emergencyEventId: eventId }) }));
        const callFinalize = async (actor, assessmentId) => response(finalizeRoute.POST(await invoke(actor.authUserId, `/api/v1/triage-assessments/${assessmentId}/finalize`, { body: { expectedVersion: 1 } }), { params: Promise.resolve({ triageAssessmentId: assessmentId }) }));
        const callTransition = async (actor, eventId, body, requestKey = id()) => response(transitionRoute.POST(await invoke(actor.authUserId, `/api/v1/emergency-events/${eventId}/transitions`, { body, key: requestKey }), { params: Promise.resolve({ emergencyEventId: eventId }) }));
        const snapshot = async () => {
          const events = await client.query(`SELECT to_jsonb(e) AS row FROM hms.emergency_events e WHERE e.encounter_id=ANY($1::uuid[]) ORDER BY e.id`, [encounters]);
          const assessments = await client.query(`SELECT to_jsonb(t) AS row FROM hms.triage_assessments t WHERE t.encounter_id=ANY($1::uuid[]) ORDER BY t.id`, [encounters]);
          const histories = await client.query(`SELECT to_jsonb(h) AS row FROM hms.triage_assessment_history h WHERE h.encounter_id=ANY($1::uuid[]) ORDER BY h.id`, [encounters]);
          const requests = await client.query(`SELECT to_jsonb(r) AS row FROM hms.emergency_action_requests r WHERE r.encounter_id=ANY($1::uuid[]) ORDER BY r.id`, [encounters]);
          const audits = await client.query(`SELECT to_jsonb(a) AS row FROM hms.audit_logs a WHERE a.organization_id=ANY($1::uuid[]) AND a.encounter_id=ANY($2::uuid[]) ORDER BY a.id`, [organizations, encounters]);
          return { events: events.rows, assessments: assessments.rows, histories: histories.rows, requests: requests.rows, audits: audits.rows };
        };

        const event = await callEvent(actors.authorizedA, encounters[0], patients[0]);
        assert.equal(event.status, 201);
        const eventId = event.body.data.id;
        const triage = await callTriage(actors.authorizedA, eventId);
        assert.equal(triage.status, 201);
        const finalized = await callFinalize(actors.authorizedA, triage.body.data.id);
        assert.equal(finalized.status, 200);
        assert.equal(finalized.body.data.assessmentStatus, 'finalized');

        const initial = await client.query(`SELECT workflow_status,version FROM hms.emergency_events WHERE id=$1`, [eventId]);
        assert.deepEqual(initial.rows[0], { workflow_status: 'triaged', version: 2 }, 'finalizing initial triage establishes the source-required starting state');
        const transitionKey = id();
        const firstBody = { expectedVersion: 2, targetState: 'in_care', reason: 'Synthetic route regression' };
        const first = await callTransition(actors.authorizedA, eventId, firstBody, transitionKey);
        assert.equal(first.status, 200);
        assert.equal(first.body.data.workflowStatus, 'in_care');
        assert.equal(first.body.data.version, 3);
        assert.equal(first.body.data.replayed, undefined);

        const afterFirst = await snapshot();
        const firstTransitionAudits = afterFirst.audits.map(({ row }) => row).filter((row) => row.action === 'emergency_episode.transitioned');
        assert.equal(firstTransitionAudits.length, 1);
        assert.equal(firstTransitionAudits[0].organization_id, organizations[0]);
        assert.equal(firstTransitionAudits[0].user_id, actors.authorizedA.appUserId);
        assert.equal(firstTransitionAudits[0].entity_id, eventId);
        assert.deepEqual(firstTransitionAudits[0].old_values, { status: 'triaged', version: 2 });
        assert.deepEqual(firstTransitionAudits[0].new_values, { status: 'in_care', version: 3 });

        const replay = await callTransition(actors.authorizedA, eventId, firstBody, transitionKey);
        assert.equal(replay.status, 200);
        assert.equal(replay.body.data.replayed, true);
        assert.equal(replay.body.data.workflowStatus, 'in_care');
        assert.equal(replay.body.data.version, 3);
        assert.deepEqual(await snapshot(), afterFirst, 'same-key replay returns success without changing event, idempotency, triage history, or audit state');

        const changedBody = await callTransition(actors.authorizedA, eventId, { expectedVersion: 2, targetState: 'observation', reason: 'Changed replay body' }, transitionKey);
        assert.equal(changedBody.status, 409);
        assert.equal(changedBody.body.error.code, 'ConflictError');
        assert.deepEqual(await snapshot(), afterFirst, 'same key cannot be rebound to a different transition');

        const second = await callTransition(actors.authorizedA, eventId, { expectedVersion: 3, targetState: 'observation' });
        assert.equal(second.status, 200);
        assert.equal(second.body.data.workflowStatus, 'observation');
        assert.equal(second.body.data.version, 4);

        const afterSecond = await snapshot();
        const missingPermission = await callTransition(actors.noEmergencyUpdateA, eventId, { expectedVersion: 4, targetState: 'in_care' });
        assert.equal(missingPermission.status, 403);
        assert.equal(missingPermission.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), afterSecond, 'missing emergency_events.update leaves event, action, triage, and audit state unchanged');

        const crossOrganization = await callTransition(actors.authorizedB, eventId, { expectedVersion: 4, targetState: 'in_care' });
        assert.equal(crossOrganization.status, 404);
        assert.equal(crossOrganization.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), afterSecond, 'Organization B cannot transition the Organization A event or add audit/action rows');

        const staleVersion = await callTransition(actors.authorizedA, eventId, { expectedVersion: 3, targetState: 'in_care' });
        assert.equal(staleVersion.status, 409);
        assert.equal(staleVersion.body.error.code, 'ConflictError');
        assert.deepEqual(await snapshot(), afterSecond, 'stale expectedVersion leaves saved state unchanged');

        const invalidTransition = await callTransition(actors.authorizedA, eventId, { expectedVersion: 4, targetState: 'awaiting_provider' });
        assert.equal(invalidTransition.status, 409);
        assert.equal(invalidTransition.body.error.code, 'ConflictError');
        assert.deepEqual(await snapshot(), afterSecond, 'rule-rejected transition leaves saved state unchanged');

        return { authorizedStatus: first.status, replayStatus: replay.status, changedBodyStatus: changedBody.status, missingPermissionStatus: missingPermission.status, crossOrganizationStatus: crossOrganization.status, staleVersionStatus: staleVersion.status, invalidTransitionStatus: invalidTransition.status };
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
    assert.equal(replay.cleaned, true, 'the exact run-owned disposable database is removed');
    assert.equal(replay.host, '127.0.0.1');
    assert.equal(replay.port, 5433);
    assert.deepEqual(replay.result, { authorizedStatus: 200, replayStatus: 200, changedBodyStatus: 409, missingPermissionStatus: 403, crossOrganizationStatus: 404, staleVersionStatus: 409, invalidTransitionStatus: 409 });
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
