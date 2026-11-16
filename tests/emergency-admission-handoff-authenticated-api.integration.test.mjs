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
const signingKeyId = 'emergency-admission-handoff-key';
const { privateKey, publicKey } = await generateKeyPair('ES256');
const publicJwk = { ...await exportJWK(publicKey), kid: signingKeyId, alg: 'ES256', use: 'sig' };
const originalSupabaseUrl = process.env.SUPABASE_URL;
const localJwksServer = createServer((request, response) => {
  if (request.url !== '/auth/v1/.well-known/jwks.json') { response.writeHead(404).end(); return; }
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
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) throw new Error('Unsupported psql directive in the approved schema artifact.');
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

async function signedToken(authUserId) {
  return new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: signingKeyId })
    .setIssuer(`${localJwksBase}/auth/v1`).setAudience('authenticated').setSubject(authUserId)
    .setIssuedAt().setExpirationTime('5m').sign(privateKey);
}

async function invoke(authUserId, url, { method = 'GET', body, key = id() } = {}) {
  const headers = { Authorization: `Bearer ${await signedToken(authUserId)}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') { headers['Idempotency-Key'] = key; headers['X-Request-Id'] = id(); }
  const request = new Request(`http://127.0.0.1${url}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  Object.defineProperty(request, 'nextUrl', { value: new URL(request.url) });
  return request;
}

async function response(promise) {
  const result = await promise;
  return { status: result.status, body: await result.json() };
}

async function createIdentity(client, { organizationId, authUserId, appUserId, staffId, roleId, grants }) {
  await client.query(`INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1,$2,$3,'active')`, [appUserId, authUserId, `eh-${appUserId.slice(0, 8)}`]);
  await client.query(`INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status) VALUES($1,$2,$3,$4,'Synthetic','Handoff Actor','active')`, [staffId, organizationId, appUserId, `EH-${staffId.slice(0, 8)}`]);
  await client.query(`INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role) VALUES($1,$2,$3,'Synthetic Emergency Admission Role',true,false)`, [roleId, organizationId, `eh-${roleId.slice(0, 8)}`]);
  const result = await client.query(`INSERT INTO hms.role_permissions(role_id,permission_id) SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`, [roleId, grants]);
  assert.equal(result.rowCount, grants.length, 'clean-install replay must register every granted workflow permission');
  await client.query(`INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id) VALUES($1,$2,true,NULL,NULL)`, [appUserId, roleId]);
  return { authUserId, appUserId, staffId, roleId };
}

test('Emergency admitted disposition completes through authenticated admission APIs with safe retries and tenant checks', {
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
      await recordCleanInstallBaseline({ client, baselineInfo, target, cleanInstallSeeds: seedDiscovery.seeds, provisionerRunId: runId });
      await applyMigrations({ client, baselineInfo, migrations, cleanInstallSeeds: seedDiscovery.seeds, targetProjectRef: 'local-test' });

      process.env.DATABASE_URL = targetUrl;
      const caFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(caFile)) process.env.DATABASE_CA_FILE = caFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const eventCreateRoute = await import('../src/app/api/v1/encounters/[encounterId]/emergency-events/route.ts');
        const dispositionRoute = await import('../src/app/api/v1/emergency-events/[emergencyEventId]/disposition/route.ts');
        const acknowledgementRoute = await import('../src/app/api/v1/emergency-events/[emergencyEventId]/disposition-acknowledgement/route.ts');
        const admissionRoute = await import('../src/app/api/v1/admissions/route.ts');
        const encounterAdmissionsRoute = await import('../src/app/api/v1/encounters/[encounterId]/admissions/route.ts');

        const organizations = [id(), id()];
        const facilities = [id(), id()];
        const encounters = Array.from({ length: 12 }, id);
        const patients = Array.from({ length: 12 }, id);
        const grants = ['emergency_events.create', 'emergency_events.read', 'emergency_events.update', 'admissions.create', 'admissions.read', 'admissions.update'];
        const actorA = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const actorANoAdmissionCreate = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const actorANoAdmissionRead = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const actorANoAdmissionUpdate = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const actorANoEmergencyUpdate = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
        const actorB = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };

        const catalog = await client.query(`SELECT code,name,module,description FROM hms.permissions WHERE code=ANY($1::text[]) ORDER BY code`, [grants]);
        assert.equal(catalog.rowCount, grants.length, 'clean-install replay must provide the existing Emergency and admission permission catalog entries');
        assert.deepEqual(catalog.rows.filter(({ code }) => code === 'admissions.read' || code === 'admissions.update'), [
          { code: 'admissions.read', name: 'View Admissions', module: 'admissions', description: 'Allows viewing admissions' },
          { code: 'admissions.update', name: 'Update Admissions', module: 'admissions', description: 'Allows updating admissions' },
        ]);
        await client.query(`INSERT INTO hms.organizations(id,name) VALUES($1,'Synthetic Emergency A'),($2,'Synthetic Emergency B')`, organizations);
        await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES($1,$3,$4,'Synthetic Emergency Facility A',true),($2,$5,$6,'Synthetic Emergency Facility B',true)`, [facilities[0], facilities[1], organizations[0], `EHA-${facilities[0].slice(0, 6)}`, organizations[1], `EHB-${facilities[1].slice(0, 6)}`]);
        await createIdentity(client, { organizationId: organizations[0], ...actorA, grants });
        await createIdentity(client, { organizationId: organizations[0], ...actorANoAdmissionCreate, grants: grants.filter((code) => code !== 'admissions.create') });
        await createIdentity(client, { organizationId: organizations[0], ...actorANoAdmissionRead, grants: grants.filter((code) => code !== 'admissions.read') });
        await createIdentity(client, { organizationId: organizations[0], ...actorANoAdmissionUpdate, grants: grants.filter((code) => code !== 'admissions.update') });
        await createIdentity(client, { organizationId: organizations[0], ...actorANoEmergencyUpdate, grants: grants.filter((code) => code !== 'emergency_events.update') });
        await createIdentity(client, { organizationId: organizations[1], ...actorB, grants });

        for (let index = 0; index < encounters.length; index++) {
          const organizationIndex = index === 6 ? 1 : 0;
          const facilityId = facilities[organizationIndex];
          const patientId = index === 9 ? patients[8] : patients[index];
          if (index !== 9) await client.query(`INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status,metadata) VALUES($1,$2,$3,'Synthetic','Emergency Patient','active','{}'::jsonb)`, [patientId, organizations[organizationIndex], `EH-MRN-${patientId.slice(0, 8)}`]);
          await client.query(`INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata) VALUES($1,$2,$3,$4,'inpatient','in_progress','{}'::jsonb)`, [encounters[index], facilityId, patientId, `EH-ENC-${encounters[index].slice(0, 8)}`]);
        }

        const callCreateEvent = async (actor, encounterId) => response(eventCreateRoute.POST(await invoke(actor.authUserId, `/api/v1/encounters/${encounterId}/emergency-events`, { method: 'POST', body: { patientId: encounters.indexOf(encounterId) < 0 ? undefined : patients[encounters.indexOf(encounterId)], eventType: 'emergency' } }), { params: Promise.resolve({ encounterId }) }));
        const callDisposition = async (actor, eventId) => response(dispositionRoute.POST(await invoke(actor.authUserId, `/api/v1/emergency-events/${eventId}/disposition`, { method: 'POST', body: { expectedVersion: 1, disposition: 'admitted' } }), { params: Promise.resolve({ emergencyEventId: eventId }) }));
        const callAdmission = async (actor, encounterId, patientId = patients[encounters.indexOf(encounterId)], { key = id(), body = { encounterId, patientId, admittedAt: new Date().toISOString() } } = {}) => response(admissionRoute.POST(await invoke(actor.authUserId, '/api/v1/admissions', { method: 'POST', body, key })));
        const callAck = async (actor, eventId, admissionId, key = id()) => response(acknowledgementRoute.POST(await invoke(actor.authUserId, `/api/v1/emergency-events/${eventId}/disposition-acknowledgement`, { method: 'POST', body: { resourceId: admissionId }, key }), { params: Promise.resolve({ emergencyEventId: eventId }) }));
        const callAdmissionList = async (actor, encounterId, patientId) => {
          const request = await invoke(actor.authUserId, `/api/v1/encounters/${encounterId}/admissions?patientId=${patientId}&status=admitted&page=1&limit=50`);
          return response(encounterAdmissionsRoute.GET(request, { params: Promise.resolve({ encounterId }) }));
        };
        const snapshot = async (encounterIds, organizationIds = organizations) => {
          const eventRows = await client.query(`SELECT to_jsonb(e) AS row FROM hms.emergency_events e WHERE e.encounter_id=ANY($1::uuid[]) ORDER BY e.id`, [encounterIds]);
          const admissionRows = await client.query(`SELECT to_jsonb(a) AS row FROM hms.admissions a WHERE a.encounter_id=ANY($1::uuid[]) ORDER BY a.id`, [encounterIds]);
          const actionRows = await client.query(`SELECT to_jsonb(r) AS row FROM hms.emergency_action_requests r WHERE r.encounter_id=ANY($1::uuid[]) ORDER BY r.id`, [encounterIds]);
          const auditRows = await client.query(`SELECT to_jsonb(a) AS row FROM hms.audit_logs a WHERE a.organization_id=ANY($1::uuid[]) AND a.encounter_id=ANY($2::uuid[]) ORDER BY a.id`, [organizationIds, encounterIds]);
          const sequenceRows = await client.query(`SELECT to_jsonb(s) AS row FROM hms.number_sequences s WHERE s.facility_id=ANY($1::uuid[]) AND s.sequence_key='ADM' ORDER BY s.id`, [facilities]);
          const admissionCreateRequestRows = await client.query(`SELECT to_jsonb(r) AS row FROM hms.admission_creation_requests r WHERE r.encounter_id=ANY($1::uuid[]) ORDER BY r.id`, [encounterIds]);
          return { events: eventRows.rows, admissions: admissionRows.rows, actions: actionRows.rows, audits: auditRows.rows, sequences: sequenceRows.rows, admissionCreateRequests: admissionCreateRequestRows.rows };
        };
        const createPendingEvent = async (actor, index) => {
          const created = await callCreateEvent(actor, encounters[index]);
          assert.equal(created.status, 201, 'Emergency episode creation uses its actual HTTP 201 contract');
          assert.equal(created.body.data.patientId, patients[index]);
          const pending = await callDisposition(actor, created.body.data.id);
          assert.equal(pending.status, 200, 'requesting an owner disposition uses HTTP 200');
          assert.equal(pending.body.data.workflowStatus, 'disposition_pending');
          assert.equal(pending.body.data.requestedDisposition, 'admitted');
          return created.body.data.id;
        };

        // Create an admission and acknowledge it through the real authenticated routes.
        const createEventId = await createPendingEvent(actorA, 0);
        const createdAdmission = await callAdmission(actorA, encounters[0]);
        assert.equal(createdAdmission.status, 201);
        assert.equal(createdAdmission.body.data.encounterId, encounters[0]);
        assert.equal(createdAdmission.body.data.patientId, patients[0]);
        assert.equal(createdAdmission.body.data.status, 'admitted');
        const createAckKey = id();
        const beforeFirstAck = await snapshot([encounters[0]]);
        const lostResponseRequest = await invoke(actorA.authUserId, `/api/v1/emergency-events/${createEventId}/disposition-acknowledgement`, {
          method: 'POST', body: { resourceId: createdAdmission.body.data.id }, key: createAckKey,
        });
        // Await the real route and transaction, then deliberately discard its successful HTTP response.
        await acknowledgementRoute.POST(lostResponseRequest, { params: Promise.resolve({ emergencyEventId: createEventId }) });
        const committedAckState = await snapshot([encounters[0]]);
        assert.equal(committedAckState.events[0].row.workflow_status, 'closed');
        assert.equal(committedAckState.actions.filter(({ row }) => row.status === 'acknowledged').length, 1);
        assert.equal(committedAckState.audits.filter(({ row }) => row.action === 'emergency_disposition.acknowledged').length - beforeFirstAck.audits.filter(({ row }) => row.action === 'emergency_disposition.acknowledged').length, 1);
        const createAck = await callAck(actorA, createEventId, createdAdmission.body.data.id, createAckKey);
        assert.equal(createAck.status, 200);
        assert.equal(createAck.body.data.replayed, true, 'retry after a committed, discarded response returns the existing idempotent result');
        assert.equal(createAck.body.data.id, createEventId);
        assert.equal(createAck.body.data.encounterId, encounters[0]);
        assert.equal(createAck.body.data.patientId, patients[0]);
        assert.equal(createAck.body.data.workflowStatus, 'closed');
        assert.equal(createAck.body.data.disposition, 'admitted');
        assert.equal(createAck.body.data.version, committedAckState.events[0].row.version);
        assert.deepEqual(await snapshot([encounters[0]]), committedAckState, 'idempotent acknowledgement replay changes no event, action, admission, sequence, or audit state');
        const createdState = await snapshot([encounters[0]]);
        assert.equal(createdState.admissions.length, 1);
        assert.equal(createdState.admissions[0].row.id, createdAdmission.body.data.id);
        assert.equal(createdState.admissions[0].row.patient_id, patients[0]);
        assert.equal(createdState.admissions[0].row.encounter_id, encounters[0]);
        assert.equal(createdState.events[0].row.workflow_status, 'closed');
        assert.equal(createdState.actions.filter(({ row }) => row.status === 'acknowledged').length, 1);
        const createAudit = createdState.audits.map(({ row }) => row).filter((row) => ['emergency_episode.created', 'emergency_disposition.requested', 'admission.created', 'emergency_disposition.acknowledged'].includes(row.action));
        assert.deepEqual(createAudit.map((row) => row.action), ['emergency_episode.created', 'emergency_disposition.requested', 'admission.created', 'emergency_disposition.acknowledged']);
        assert.ok(createAudit.every((row) => row.user_id === actorA.appUserId), 'Emergency, admission, and acknowledgement audit actors use the authenticated application user');
        assert.equal(createAudit.at(-1).new_values.ownerResourceId, createdAdmission.body.data.id);

        // Reusing the committed key with a changed resource or a different event is rejected without mutation.
        const beforeChangedResourceReplay = await snapshot([encounters[0], encounters[1]]);
        const changedResourceReplay = await callAck(actorA, createEventId, id(), createAckKey);
        assert.equal(changedResourceReplay.status, 409);
        assert.equal(changedResourceReplay.body.error.code, 'ConflictError');
        assert.deepEqual(await snapshot([encounters[0], encounters[1]]), beforeChangedResourceReplay, 'same idempotency key with a changed owner resource is rejected without mutation');

        // Recover and select an existing matching admission without duplicating it.
        const existingAdmission = await callAdmission(actorA, encounters[1]);
        assert.equal(existingAdmission.status, 201);
        const existingEventId = await createPendingEvent(actorA, 1);
        const listed = await callAdmissionList(actorA, encounters[1], patients[1]);
        assert.equal(listed.status, 200);
        assert.equal(listed.body.data.length, 1);
        assert.equal(listed.body.data[0].id, existingAdmission.body.data.id);
        assert.equal(listed.body.data[0].patientId, patients[1]);
        const beforeOldKeyOtherEvent = await snapshot([encounters[0], encounters[1]]);
        const oldKeyOtherEvent = await callAck(actorA, existingEventId, listed.body.data[0].id, createAckKey);
        assert.equal(oldKeyOtherEvent.status, 409);
        assert.equal(oldKeyOtherEvent.body.error.code, 'ConflictError');
        assert.deepEqual(await snapshot([encounters[0], encounters[1]]), beforeOldKeyOtherEvent, 'a prior event key cannot acknowledge another event');
        assert.equal((await callAck(actorA, existingEventId, listed.body.data[0].id)).status, 200);
        assert.equal((await client.query(`SELECT count(*)::int AS count FROM hms.admissions WHERE encounter_id=$1`, [encounters[1]])).rows[0].count, 1, 'linking a listed admission must not create a duplicate');

        const beforeDeniedRead = await snapshot([encounters[1]]);
        const deniedRead = await callAdmissionList(actorANoAdmissionRead, encounters[1], patients[1]);
        assert.equal(deniedRead.status, 403);
        assert.deepEqual(await snapshot([encounters[1]]), beforeDeniedRead, 'missing admissions.read cannot expose an admission or mutate state');

        // A validation failure from admission creation leaves the Emergency request pending.
        const failureEventId = await createPendingEvent(actorA, 2);
        const beforeInvalidAdmission = await snapshot([encounters[2]]);
        const invalidAdmission = await callAdmission(actorA, encounters[2], patients[3]);
        assert.equal(invalidAdmission.status, 400);
        assert.deepEqual(await snapshot([encounters[2]]), beforeInvalidAdmission, 'patient/encounter mismatch cannot create an admission or acknowledge the pending disposition');
        assert.equal((await client.query(`SELECT workflow_status FROM hms.emergency_events WHERE id=$1`, [failureEventId])).rows[0].workflow_status, 'disposition_pending');

        // Denied admission creation leaves the pending event and its full persisted state unchanged.
        const deniedCreateEventId = await createPendingEvent(actorANoAdmissionCreate, 3);
        const beforeDeniedCreate = await snapshot([encounters[3]]);
        const deniedCreate = await callAdmission(actorANoAdmissionCreate, encounters[3]);
        assert.equal(deniedCreate.status, 403);
        assert.equal(deniedCreate.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot([encounters[3]]), beforeDeniedCreate, 'missing admissions.create leaves the event, action request, admission sequence, and audit unchanged');
        assert.equal((await client.query(`SELECT workflow_status FROM hms.emergency_events WHERE id=$1`, [deniedCreateEventId])).rows[0].workflow_status, 'disposition_pending');

        // Admission creation can succeed while acknowledgement permission is absent; retain ID and retry as an authorized owner.
        const retryEventId = await createPendingEvent(actorANoAdmissionUpdate, 4);
        const retryAdmission = await callAdmission(actorANoAdmissionUpdate, encounters[4]);
        assert.equal(retryAdmission.status, 201);
        const beforeDeniedAck = await snapshot([encounters[4]]);
        const deniedAck = await callAck(actorANoAdmissionUpdate, retryEventId, retryAdmission.body.data.id);
        assert.equal(deniedAck.status, 403);
        assert.equal(deniedAck.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot([encounters[4]]), beforeDeniedAck, 'missing admissions.update preserves the created admission and pending request for retry');
        const authorizedRetryKey = id();
        const retriedAck = await callAck(actorA, retryEventId, retryAdmission.body.data.id, authorizedRetryKey);
        assert.equal(retriedAck.status, 200);
        assert.equal((await client.query(`SELECT count(*)::int AS count FROM hms.admissions WHERE encounter_id=$1`, [encounters[4]])).rows[0].count, 1, 'acknowledgement retry reuses the persisted admission');
        const beforeDeniedAcknowledgementReplay = await snapshot([encounters[4]]);
        const deniedAcknowledgementReplay = await callAck(actorANoAdmissionUpdate, retryEventId, retryAdmission.body.data.id, authorizedRetryKey);
        assert.equal(deniedAcknowledgementReplay.status, 403, 'an idempotency replay still requires owner-domain permission');
        assert.deepEqual(await snapshot([encounters[4]]), beforeDeniedAcknowledgementReplay, 'missing owner-domain permission cannot read or mutate a committed acknowledgement replay');

        const emergencyPermissionEventId = deniedCreateEventId;
        const emergencyPermissionAdmission = await callAdmission(actorA, encounters[3]);
        assert.equal(emergencyPermissionAdmission.status, 201);
        const beforeMissingEmergencyUpdate = await snapshot([encounters[3]]);
        const missingEmergencyUpdate = await callAck(actorANoEmergencyUpdate, emergencyPermissionEventId, emergencyPermissionAdmission.body.data.id);
        assert.equal(missingEmergencyUpdate.status, 403);
        assert.equal(missingEmergencyUpdate.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot([encounters[3]]), beforeMissingEmergencyUpdate, 'missing emergency_events.update leaves acknowledgement state and audit unchanged');

        // A mismatched patient/encounter admission cannot be linked; the pending episode stays intact.
        const mismatchEventId = await createPendingEvent(actorA, 5);
        const beforeMismatchAck = await snapshot([encounters[1], encounters[5]]);
        const mismatchAck = await callAck(actorA, mismatchEventId, existingAdmission.body.data.id);
        assert.equal(mismatchAck.status, 404);
        assert.equal(mismatchAck.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot([encounters[1], encounters[5]]), beforeMismatchAck, 'a different patient/encounter admission cannot be linked or mutate either record');

        // Missing Emergency update and cross-organization access both fail before mutation.
        const deniedDispositionEvent = await callCreateEvent(actorANoEmergencyUpdate, encounters[2]);
        assert.equal(deniedDispositionEvent.status, 201);
        const deniedDispositionEventId = deniedDispositionEvent.body.data.id;
        const beforeDeniedDisposition = await snapshot([encounters[2]]);
        const deniedDisposition = await callDisposition(actorANoEmergencyUpdate, deniedDispositionEventId);
        assert.equal(deniedDisposition.status, 403);
        assert.deepEqual(await snapshot([encounters[2]]), beforeDeniedDisposition, 'missing emergency_events.update does not create a pending owner request or audit event');

        const crossOrgEvent = await callCreateEvent(actorA, encounters[0]);
        assert.equal(crossOrgEvent.status, 201);
        const crossOrgEventId = crossOrgEvent.body.data.id;
        const crossOrgPending = await callDisposition(actorA, crossOrgEventId);
        assert.equal(crossOrgPending.status, 200);
        const beforeCrossOrg = await snapshot([encounters[0], encounters[6]]);
        const crossOrgLookup = await callAdmissionList(actorB, encounters[0], patients[0]);
        assert.equal(crossOrgLookup.status, 404);
        assert.deepEqual(await snapshot([encounters[0], encounters[6]]), beforeCrossOrg, 'Organization B admission lookup cannot expose an Organization A admission');
        const crossOrgAck = await callAck(actorB, crossOrgEventId, createdAdmission.body.data.id);
        assert.equal(crossOrgAck.status, 404);
        assert.equal(crossOrgAck.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot([encounters[0], encounters[6]]), beforeCrossOrg, 'Organization B cannot acknowledge or alter Organization A emergency/admission state');

        // Concurrent authenticated creates for one encounter serialize and commit only one admission.
        const concurrentEncounterId = encounters[7];
        const beforeConcurrent = await snapshot([concurrentEncounterId]);
        const concurrentSequenceBefore = await client.query(`SELECT next_value::int AS next_value FROM hms.number_sequences WHERE organization_id=$1 AND facility_id=$2 AND sequence_key='ADM'`, [organizations[0], facilities[0]]);
        assert.equal(concurrentSequenceBefore.rowCount, 1);
        const concurrentKey = id();
        const concurrentBody = { encounterId: concurrentEncounterId, patientId: patients[7], admittedAt: new Date().toISOString() };
        const concurrentResponses = await Promise.all([
          callAdmission(actorA, concurrentEncounterId, patients[7], { key: concurrentKey, body: concurrentBody }),
          callAdmission(actorA, concurrentEncounterId, patients[7], { key: concurrentKey, body: concurrentBody }),
        ]);
        assert.deepEqual(concurrentResponses.map(({ status }) => status), [201, 201], 'concurrent identical requests with one key both resolve successfully');
        assert.equal(concurrentResponses[0].body.data.id, concurrentResponses[1].body.data.id, 'concurrent same-key callers receive the same admission identity');
        const concurrentCreated = concurrentResponses[0];
        const afterConcurrent = await snapshot([concurrentEncounterId]);
        assert.equal(afterConcurrent.admissions.length, 1, 'one admission persists for the concurrently targeted encounter');
        assert.equal(afterConcurrent.admissions[0].row.id, concurrentCreated.body.data.id);
        assert.equal(afterConcurrent.admissions[0].row.encounter_id, concurrentEncounterId);
        assert.equal(afterConcurrent.audits.filter(({ row }) => row.action === 'admission.created').length, 1, 'only the committed create writes an admission audit event');
        const concurrentAudit = afterConcurrent.audits.find(({ row }) => row.action === 'admission.created')?.row;
        assert.equal(concurrentAudit.user_id, actorA.appUserId, 'the concurrent admission audit is attributed to the authenticated application user');
        assert.equal(concurrentAudit.organization_id, organizations[0]);
        const concurrentSequence = await client.query(`SELECT next_value::int AS next_value FROM hms.number_sequences WHERE organization_id=$1 AND facility_id=$2 AND sequence_key='ADM'`, [organizations[0], facilities[0]]);
        assert.equal(concurrentSequence.rowCount, 1);
        assert.equal(concurrentSequence.rows[0].next_value, concurrentSequenceBefore.rows[0].next_value + 1, 'the same-key replay allocates only one admission number');
        assert.ok(afterConcurrent.admissions.length > beforeConcurrent.admissions.length);
        const beforeNewKeyDuplicate = await snapshot([concurrentEncounterId]);
        const newKeyDuplicate = await callAdmission(actorA, concurrentEncounterId, patients[7], { key: id(), body: concurrentBody });
        assert.equal(newKeyDuplicate.status, 409, 'a distinct key does not turn the encounter uniqueness conflict into a replay');
        assert.equal(newKeyDuplicate.body.error.code, 'ConflictError');
        assert.deepEqual(await snapshot([concurrentEncounterId]), beforeNewKeyDuplicate, 'a distinct-key duplicate changes no admission, number, idempotency, or audit state');

        // The unique constraint is encounter-scoped: one patient can have admissions on distinct encounters.
        const distinctEncounterIds = [encounters[8], encounters[9]];
        const beforeDistinct = await snapshot(distinctEncounterIds);
        const distinctSequenceBefore = await client.query(`SELECT next_value::int AS next_value FROM hms.number_sequences WHERE organization_id=$1 AND facility_id=$2 AND sequence_key='ADM'`, [organizations[0], facilities[0]]);
        const distinctResponses = await Promise.all([
          callAdmission(actorA, encounters[8], patients[8]),
          callAdmission(actorA, encounters[9], patients[8]),
        ]);
        assert.deepEqual(distinctResponses.map(({ status }) => status), [201, 201], 'distinct encounters for one patient may each be admitted');
        assert.notEqual(distinctResponses[0].body.data.id, distinctResponses[1].body.data.id);
        const distinctRows = await client.query(`SELECT id,patient_id,encounter_id,admission_number FROM hms.admissions WHERE encounter_id=ANY($1::uuid[]) ORDER BY encounter_id`, [distinctEncounterIds]);
        assert.equal(distinctRows.rowCount, 2);
        assert.ok(distinctRows.rows.every(({ patient_id }) => patient_id === patients[8]));
        assert.deepEqual(distinctRows.rows.map(({ encounter_id }) => encounter_id).sort(), [...distinctEncounterIds].sort());
        assert.equal(new Set(distinctRows.rows.map(({ admission_number }) => admission_number)).size, 2, 'distinct admissions receive distinct generated numbers');
        const afterDistinct = await snapshot(distinctEncounterIds);
        assert.equal(afterDistinct.audits.filter(({ row }) => row.action === 'admission.created').length, 2);
        assert.ok(afterDistinct.audits.filter(({ row }) => row.action === 'admission.created').every(({ row }) => row.user_id === actorA.appUserId && row.organization_id === organizations[0]));
        const distinctSequence = await client.query(`SELECT next_value::int AS next_value FROM hms.number_sequences WHERE organization_id=$1 AND facility_id=$2 AND sequence_key='ADM'`, [organizations[0], facilities[0]]);
        assert.equal(distinctSequence.rows[0].next_value, distinctSequenceBefore.rows[0].next_value + 2, 'both distinct admissions advance the shared facility sequence once');
        assert.equal(afterDistinct.admissions.length - beforeDistinct.admissions.length, 2);

        // Simulate losing a successful create response: the same authorized request replays the original result.
        const recoveryEncounterId = encounters[10];
        const recoveryEventId = await createPendingEvent(actorA, 10);
        const recoveryKey = id();
        const recoveryBody = { encounterId: recoveryEncounterId, patientId: patients[10], admittedAt: new Date().toISOString(), admissionReason: 'Synthetic lost-response recovery' };
        const recoverySequenceBefore = await client.query(`SELECT next_value::int AS next_value FROM hms.number_sequences WHERE organization_id=$1 AND facility_id=$2 AND sequence_key='ADM'`, [organizations[0], facilities[0]]);
        const lostCreateRequest = await invoke(actorA.authUserId, '/api/v1/admissions', { method: 'POST', body: recoveryBody, key: recoveryKey });
        await admissionRoute.POST(lostCreateRequest); // Commit through the real route, then discard its HTTP response.
        const committedCreateState = await snapshot([recoveryEncounterId]);
        assert.equal(committedCreateState.admissions.length, 1);
        assert.equal(committedCreateState.audits.filter(({ row }) => row.action === 'admission.created').length, 1);
        assert.equal(committedCreateState.admissionCreateRequests.length, 1);
        assert.equal(committedCreateState.admissionCreateRequests[0].row.request_status, 'completed');
        assert.equal(committedCreateState.admissionCreateRequests[0].row.admission_id, committedCreateState.admissions[0].row.id);
        const committedCreateSequence = await client.query(`SELECT next_value::int AS next_value FROM hms.number_sequences WHERE organization_id=$1 AND facility_id=$2 AND sequence_key='ADM'`, [organizations[0], facilities[0]]);
        assert.equal(committedCreateSequence.rows[0].next_value, recoverySequenceBefore.rows[0].next_value + 1, 'the committed lost-response request allocates one admission number');
        const lostResponseRetry = await callAdmission(actorA, recoveryEncounterId, patients[10], { key: recoveryKey, body: recoveryBody });
        assert.equal(lostResponseRetry.status, 201, 'retry with the original key and normalized body recovers the original successful result');
        assert.equal(lostResponseRetry.body.data.id, committedCreateState.admissions[0].row.id);
        assert.equal(lostResponseRetry.body.data.admissionNumber, committedCreateState.admissions[0].row.admission_number);
        assert.deepEqual(lostResponseRetry.body.data, committedCreateState.admissionCreateRequests[0].row.response_json, 'the replay returns the exact admission response stored in the committing transaction');
        assert.deepEqual(await snapshot([recoveryEncounterId]), committedCreateState, 'lost-response replay changes neither admission, audit, number sequence, nor idempotency record');

        const beforeChangedBody = await snapshot([recoveryEncounterId]);
        const changedBody = await callAdmission(actorA, recoveryEncounterId, patients[10], { key: recoveryKey, body: { ...recoveryBody, admissionReason: 'Different request under the same key' } });
        assert.equal(changedBody.status, 409, 'same key with materially different normalized body conflicts');
        assert.equal(changedBody.body.error.code, 'ConflictError');
        assert.deepEqual(await snapshot([recoveryEncounterId]), beforeChangedBody, 'changed-body key reuse does not mutate persisted state');

        const beforeChangedResource = await snapshot([recoveryEncounterId, encounters[11]]);
        const changedResourceBody = { ...recoveryBody, encounterId: encounters[11], patientId: patients[11] };
        const changedResource = await callAdmission(actorA, encounters[11], patients[11], { key: recoveryKey, body: changedResourceBody });
        assert.equal(changedResource.status, 409, 'same key cannot be replayed against another encounter and patient');
        assert.equal(changedResource.body.error.code, 'ConflictError');
        assert.deepEqual(await snapshot([recoveryEncounterId, encounters[11]]), beforeChangedResource, 'different-resource key reuse exposes no result and makes no changes');

        const beforeDifferentActor = await snapshot([recoveryEncounterId]);
        const differentActorReplay = await callAdmission(actorANoAdmissionRead, recoveryEncounterId, patients[10], { key: recoveryKey, body: recoveryBody });
        assert.equal(differentActorReplay.status, 409, 'the original actor scope does not replay to another authorized account');
        assert.equal(differentActorReplay.body.error.code, 'ConflictError');
        assert.deepEqual(await snapshot([recoveryEncounterId]), beforeDifferentActor, 'another actor cannot recover the original response or mutate state');

        const beforeCrossOrgCreateReplay = await snapshot([recoveryEncounterId, encounters[6]]);
        const crossOrgCreateReplay = await callAdmission(actorB, recoveryEncounterId, patients[10], { key: recoveryKey, body: recoveryBody });
        assert.equal(crossOrgCreateReplay.status, 404, 'Organization B cannot replay an Organization A admission creation key');
        assert.equal(crossOrgCreateReplay.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot([recoveryEncounterId, encounters[6]]), beforeCrossOrgCreateReplay, 'cross-organization key reuse exposes no result and changes neither organization');
        const recoveredList = await callAdmissionList(actorA, recoveryEncounterId, patients[10]);
        assert.equal(recoveredList.status, 200);
        assert.equal(recoveredList.body.data.length, 1);
        assert.equal(recoveredList.body.data[0].patientId, patients[10]);
        assert.equal(recoveredList.body.data[0].encounterId, recoveryEncounterId);
        assert.equal((await callAck(actorA, recoveryEventId, recoveredList.body.data[0].id)).status, 200, 'Emergency handoff links the recovered admission');
        const recoveredState = await snapshot([recoveryEncounterId]);
        assert.equal(recoveredState.admissions.length, 1, 'recovery and acknowledgement do not create another admission');
        assert.equal(recoveredState.admissions[0].row.id, recoveredList.body.data[0].id);
        assert.equal(recoveredState.events[0].row.workflow_status, 'closed');
        assert.equal(recoveredState.audits.filter(({ row }) => row.action === 'admission.created').length, 1);
        assert.ok(recoveredState.audits.every(({ row }) => row.user_id === actorA.appUserId && row.organization_id === organizations[0]), 'recovered admission and handoff audit attribution remains authenticated and organization-scoped');

        return {
          createdStatus: createAck.status,
          lostAcknowledgementRetryStatus: createAck.status,
          linkedStatus: listed.status,
          deniedCreateStatus: deniedCreate.status,
          deniedAckStatus: deniedAck.status,
          crossOrganizationStatus: crossOrgAck.status,
          concurrentStatuses: concurrentResponses.map(({ status }) => status).sort(),
          distinctStatuses: distinctResponses.map(({ status }) => status),
          lostResponseRetryStatus: lostResponseRetry.status,
          changedBodyStatus: changedBody.status,
          changedResourceStatus: changedResource.status,
          differentActorStatus: differentActorReplay.status,
          crossOrganizationCreateReplayStatus: crossOrgCreateReplay.status,
          recoveredHandoffStatus: recoveredList.status,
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
    assert.deepEqual(replay.result, {
      createdStatus: 200,
      lostAcknowledgementRetryStatus: 200,
      linkedStatus: 200,
      deniedCreateStatus: 403,
      deniedAckStatus: 403,
      crossOrganizationStatus: 404,
      concurrentStatuses: [201, 201],
      distinctStatuses: [201, 201],
      lostResponseRetryStatus: 201,
      changedBodyStatus: 409,
      changedResourceStatus: 409,
      differentActorStatus: 409,
      crossOrganizationCreateReplayStatus: 404,
      recoveredHandoffStatus: 200,
    });
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
