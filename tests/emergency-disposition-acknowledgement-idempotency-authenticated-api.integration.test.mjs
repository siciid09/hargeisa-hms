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
const keyId = 'emergency-ack-replay-key';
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
  await client.query(`INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1,$2,$3,'active')`, [appUserId, authUserId, `ear-${appUserId.slice(0, 8)}`]);
  await client.query(`INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status) VALUES($1,$2,$3,$4,'Synthetic','Ack Actor','active')`, [staffId, organizationId, appUserId, `EAR-${staffId.slice(0, 8)}`]);
  await client.query(`INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role) VALUES($1,$2,$3,'Synthetic Emergency Ack Role',true,false)`, [roleId, organizationId, `ear-${roleId.slice(0, 8)}`]);
  const result = await client.query(`INSERT INTO hms.role_permissions(role_id,permission_id) SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`, [roleId, grants]);
  assert.equal(result.rowCount, grants.length, 'clean-install replay must register each synthetic role permission');
  await client.query(`INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id) VALUES($1,$2,true,NULL,NULL)`, [appUserId, roleId]);
  return { authUserId, appUserId, staffId, roleId };
}

test('Emergency disposition acknowledgement replays after a committed response is discarded', {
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
        const eventRoute = await import('../src/app/api/v1/encounters/[encounterId]/emergency-events/route.ts');
        const dispositionRoute = await import('../src/app/api/v1/emergency-events/[emergencyEventId]/disposition/route.ts');
        const acknowledgementRoute = await import('../src/app/api/v1/emergency-events/[emergencyEventId]/disposition-acknowledgement/route.ts');
        const admissionRoute = await import('../src/app/api/v1/admissions/route.ts');
        const transferRoute = await import('../src/app/api/v1/encounters/[encounterId]/transfers/route.ts');
        const dischargeRoute = await import('../src/app/api/v1/admissions/[admissionId]/discharge/route.ts');

        const organizations = [id(), id()];
        const facilities = [id(), id()];
        const patients = [id(), id(), id(), id(), id()];
        const encounters = [id(), id(), id(), id(), id()];
        const permissions = ['emergency_events.create', 'emergency_events.update', 'admissions.create', 'admissions.update', 'patient_transfers.create', 'patient_transfers.update', 'discharges.create', 'discharges.update'];
        await client.query(`INSERT INTO hms.organizations(id,name) VALUES($1,'Synthetic Ack Organization A'),($2,'Synthetic Ack Organization B')`, organizations);
        await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES($1,$3,$4,'Synthetic Ack Facility A',true),($2,$5,$6,'Synthetic Ack Facility B',true)`, [facilities[0], facilities[1], organizations[0], `EAA-${facilities[0].slice(0, 6)}`, organizations[1], `EAB-${facilities[1].slice(0, 6)}`]);
        const actors = {};
        for (const [name, organizationId, grants] of [
          ['authorized', organizations[0], permissions],
          ['noEmergencyUpdate', organizations[0], permissions.filter((permission) => permission !== 'emergency_events.update')],
          ['noAdmissionUpdate', organizations[0], permissions.filter((permission) => permission !== 'admissions.update')],
          ['noTransferCreate', organizations[0], permissions.filter((permission) => permission !== 'patient_transfers.create')],
          ['noTransferUpdate', organizations[0], permissions.filter((permission) => permission !== 'patient_transfers.update')],
          ['noDischargeUpdate', organizations[0], permissions.filter((permission) => permission !== 'discharges.update')],
          ['organizationB', organizations[1], permissions],
        ]) {
          actors[name] = await createIdentity(client, { organizationId, authUserId: id(), appUserId: id(), staffId: id(), roleId: id(), grants });
        }

        for (let index = 0; index < encounters.length; index++) {
          const organizationIndex = index === 1 ? 1 : 0;
          await client.query(`INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name,status,metadata) VALUES($1,$2,$3,'Synthetic','Ack Patient','active','{}'::jsonb)`, [patients[index], organizations[organizationIndex], `EAA-MRN-${patients[index].slice(0, 8)}`]);
          await client.query(`INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata) VALUES($1,$2,$3,$4,'inpatient','in_progress','{}'::jsonb)`, [encounters[index], facilities[organizationIndex], patients[index], `EAA-ENC-${encounters[index].slice(0, 8)}`]);
        }

        const callEvent = async (actor, encounterId, patientId) => response(eventRoute.POST(await invoke(actor.authUserId, `/api/v1/encounters/${encounterId}/emergency-events`, { method: 'POST', body: { patientId, eventType: 'emergency' } }), { params: Promise.resolve({ encounterId }) }));
        const callDisposition = async (actor, eventId, disposition = 'admitted') => response(dispositionRoute.POST(await invoke(actor.authUserId, `/api/v1/emergency-events/${eventId}/disposition`, { method: 'POST', body: { expectedVersion: 1, disposition } }), { params: Promise.resolve({ emergencyEventId: eventId }) }));
        const callAdmission = async (actor, encounterId, patientId) => response(admissionRoute.POST(await invoke(actor.authUserId, '/api/v1/admissions', { method: 'POST', body: { encounterId, patientId, admittedAt: new Date().toISOString() } })));
        const callAck = async (actor, eventId, resourceId, requestKey) => response(acknowledgementRoute.POST(await invoke(actor.authUserId, `/api/v1/emergency-events/${eventId}/disposition-acknowledgement`, { method: 'POST', body: { resourceId }, key: requestKey }), { params: Promise.resolve({ emergencyEventId: eventId }) }));
        const callTransfer = async (actor, encounterId, patientId) => response(transferRoute.POST(await invoke(actor.authUserId, `/api/v1/encounters/${encounterId}/transfers`, { method: 'POST', body: { facilityId: facilities[0], patientId, encounterId, transferNumber: `EAA-TR-${id().slice(0, 8)}`, transferType: 'intrafacility', reason: 'Synthetic Emergency disposition owner fixture' } }), { params: Promise.resolve({ encounterId }) }));
        const callDischarge = async (actor, admissionId) => response(dischargeRoute.POST(await invoke(actor.authUserId, `/api/v1/admissions/${admissionId}/discharge`, { method: 'POST', body: { dischargedAt: new Date().toISOString(), disposition: 'home', finalDiagnosisSummary: 'Synthetic Emergency discharge owner fixture', dischargeInstructions: 'Synthetic test instructions' } }), { params: Promise.resolve({ admissionId }) }));
        const snapshot = async () => {
          const eventRows = await client.query(`SELECT to_jsonb(e) AS row FROM hms.emergency_events e WHERE e.encounter_id=ANY($1::uuid[]) ORDER BY e.id`, [encounters]);
          const admissionRows = await client.query(`SELECT to_jsonb(a) AS row FROM hms.admissions a WHERE a.encounter_id=ANY($1::uuid[]) ORDER BY a.id`, [encounters]);
          const transferRows = await client.query(`SELECT to_jsonb(t) AS row FROM hms.patient_transfers t WHERE t.encounter_id=ANY($1::uuid[]) ORDER BY t.id`, [encounters]);
          const dischargeRows = await client.query(`SELECT to_jsonb(d) AS row FROM hms.discharges d WHERE d.encounter_id=ANY($1::uuid[]) ORDER BY d.id`, [encounters]);
          const actionRows = await client.query(`SELECT to_jsonb(r) AS row FROM hms.emergency_action_requests r WHERE r.encounter_id=ANY($1::uuid[]) ORDER BY r.id`, [encounters]);
          const auditRows = await client.query(`SELECT to_jsonb(a) AS row FROM hms.audit_logs a WHERE a.organization_id=ANY($1::uuid[]) AND a.encounter_id=ANY($2::uuid[]) ORDER BY a.id`, [organizations, encounters]);
          const sequenceRows = await client.query(`SELECT to_jsonb(s) AS row FROM hms.number_sequences s WHERE s.facility_id=ANY($1::uuid[]) AND s.sequence_key='ADM' ORDER BY s.id`, [facilities]);
          return { events: eventRows.rows, admissions: admissionRows.rows, transfers: transferRows.rows, discharges: dischargeRows.rows, actions: actionRows.rows, audits: auditRows.rows, sequences: sequenceRows.rows };
        };

        const event = await callEvent(actors.authorized, encounters[0], patients[0]);
        assert.equal(event.status, 201);
        const emergencyEventId = event.body.data.id;
        assert.equal((await callDisposition(actors.authorized, emergencyEventId)).status, 200);
        const admission = await callAdmission(actors.authorized, encounters[0], patients[0]);
        assert.equal(admission.status, 201);
        const admissionId = admission.body.data.id;
        const acknowledgementKey = id();
        const pendingState = await snapshot();

        const lostResponseRequest = await invoke(actors.authorized.authUserId, `/api/v1/emergency-events/${emergencyEventId}/disposition-acknowledgement`, {
          method: 'POST', body: { resourceId: admissionId }, key: acknowledgementKey,
        });
        // The route transaction commits; deliberately discard the Response object as if the network lost it.
        await acknowledgementRoute.POST(lostResponseRequest, { params: Promise.resolve({ emergencyEventId }) });
        const committedState = await snapshot();
        assert.equal(committedState.events.length, 1);
        assert.equal(committedState.events[0].row.workflow_status, 'closed');
        assert.equal(committedState.events[0].row.disposition, 'admitted');
        assert.equal(committedState.actions.filter(({ row }) => row.status === 'acknowledged').length, 1);
        const acknowledgementAction = committedState.actions.find(({ row }) => row.operation === 'transition' && row.idempotency_key === acknowledgementKey)?.row;
        assert.ok(acknowledgementAction, 'the committed acknowledgement idempotency request is persisted');
        assert.equal(acknowledgementAction.status, 'completed');
        assert.equal(acknowledgementAction.result_resource_type, 'emergency_event');
        assert.equal(acknowledgementAction.result_resource_id, emergencyEventId);
        const ownerAction = committedState.actions.find(({ row }) => row.operation === 'disposition' && row.status === 'acknowledged')?.row;
        assert.ok(ownerAction, 'the destination disposition request is marked acknowledged');
        assert.equal(ownerAction.destination_resource_id, admissionId);
        const acknowledgementAudits = committedState.audits.filter(({ row }) => row.action === 'emergency_disposition.acknowledged');
        assert.equal(acknowledgementAudits.length - pendingState.audits.filter(({ row }) => row.action === 'emergency_disposition.acknowledged').length, 1, 'the commit adds exactly one acknowledgement audit event');
        assert.equal(acknowledgementAudits.length, 1);
        assert.equal(acknowledgementAudits[0].row.user_id, actors.authorized.appUserId);
        assert.equal(acknowledgementAudits[0].row.organization_id, organizations[0]);
        assert.equal(acknowledgementAudits[0].row.new_values.ownerResourceId, admissionId);
        assert.equal(committedState.admissions.length, 1);
        assert.ok(committedState.actions.length > pendingState.actions.length);

        const replay = await callAck(actors.authorized, emergencyEventId, admissionId, acknowledgementKey);
        assert.equal(replay.status, 200);
        assert.equal(replay.body.data.replayed, true);
        assert.equal(replay.body.data.id, emergencyEventId);
        assert.equal(replay.body.data.encounterId, encounters[0]);
        assert.equal(replay.body.data.patientId, patients[0]);
        assert.equal(replay.body.data.workflowStatus, 'closed');
        assert.equal(replay.body.data.disposition, 'admitted');
        assert.deepEqual(await snapshot(), committedState, 'same-key replay returns success without changing event, admission, action, sequence, or audit state');

        const changedBinding = await callAck(actors.authorized, emergencyEventId, id(), acknowledgementKey);
        assert.equal(changedBinding.status, 409, 'a committed key cannot be rebound to a different owner resource');
        assert.equal(changedBinding.body.error.code, 'ConflictError');
        assert.deepEqual(await snapshot(), committedState, 'mismatched request binding leaves both organizations and all acknowledgement state unchanged');

        const missingOwnerPermission = await callAck(actors.noAdmissionUpdate, emergencyEventId, admissionId, acknowledgementKey);
        assert.equal(missingOwnerPermission.status, 403, 'replay still requires the destination owner-domain permission');
        assert.equal(missingOwnerPermission.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), committedState, 'missing owner permission cannot replay or mutate the acknowledgement');

        const missingEmergencyPermission = await callAck(actors.noEmergencyUpdate, emergencyEventId, admissionId, acknowledgementKey);
        assert.equal(missingEmergencyPermission.status, 403, 'replay still requires emergency_events.update');
        assert.equal(missingEmergencyPermission.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), committedState, 'missing Emergency permission cannot replay or mutate the acknowledgement');

        const crossOrganization = await callAck(actors.organizationB, emergencyEventId, admissionId, acknowledgementKey);
        assert.equal(crossOrganization.status, 404, 'Organization B cannot resolve or replay an Organization A acknowledgement');
        assert.equal(crossOrganization.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), committedState, 'cross-organization replay leaves Organization A state and both organizations audit state unchanged');

        async function createPendingOwnerCase(encounterIndex, disposition) {
          const created = await callEvent(actors.authorized, encounters[encounterIndex], patients[encounterIndex]);
          assert.equal(created.status, 201);
          const eventId = created.body.data.id;
          const requested = await callDisposition(actors.authorized, eventId, disposition);
          assert.equal(requested.status, 200);
          assert.equal(requested.body.data.workflowStatus, 'disposition_pending');
          return eventId;
        }

        const transferredEventId = await createPendingOwnerCase(2, 'transferred');
        const transfer = await callTransfer(actors.authorized, encounters[2], patients[2]);
        assert.equal(transfer.status, 201);
        assert.equal(transfer.body.success, true);
        const transferId = transfer.body.data.id;
        assert.equal(transfer.body.data.patientId, patients[2]);
        assert.equal(transfer.body.data.encounterId, encounters[2]);
        assert.equal(transfer.body.data.status, 'requested');
        const transferredKey = id();
        const beforeTransferAck = await snapshot();
        await acknowledgementRoute.POST(await invoke(actors.authorized.authUserId, `/api/v1/emergency-events/${transferredEventId}/disposition-acknowledgement`, { method: 'POST', body: { resourceId: transferId }, key: transferredKey }), { params: Promise.resolve({ emergencyEventId: transferredEventId }) });
        const transferCommitted = await snapshot();
        const persistedTransfer = transferCommitted.transfers.find(({ row }) => row.id === transferId)?.row;
        assert.ok(persistedTransfer);
        assert.equal(persistedTransfer.patient_id, patients[2]);
        assert.equal(persistedTransfer.encounter_id, encounters[2]);
        assert.equal(persistedTransfer.facility_id, facilities[0]);
        assert.equal(persistedTransfer.status, 'requested', 'acknowledgement records destination ownership without advancing transfer workflow state');
        const closedTransferEvent = transferCommitted.events.find(({ row }) => row.id === transferredEventId)?.row;
        assert.equal(closedTransferEvent.workflow_status, 'closed');
        assert.equal(closedTransferEvent.disposition, 'transferred');
        const transferOwnerRequest = transferCommitted.actions.find(({ row }) => row.operation === 'disposition' && row.emergency_event_id === transferredEventId)?.row;
        assert.equal(transferOwnerRequest.status, 'acknowledged');
        assert.equal(transferOwnerRequest.destination_domain, 'transfers');
        assert.equal(transferOwnerRequest.destination_resource_id, transferId);
        const transferAudits = transferCommitted.audits.filter(({ row }) => row.encounter_id === encounters[2]);
        const transferCreateAudit = transferAudits.find(({ row }) => row.action === 'patient_transfer.created' && row.entity_id === transferId)?.row;
        assert.ok(transferCreateAudit);
        assert.equal(transferCreateAudit.entity_type, 'patient_transfer');
        assert.equal(transferCreateAudit.organization_id, organizations[0]);
        assert.equal(transferCreateAudit.user_id, actors.authorized.appUserId);
        const transferAckAudit = transferAudits.find(({ row }) => row.action === 'emergency_disposition.acknowledged' && row.entity_id === transferredEventId)?.row;
        assert.ok(transferAckAudit);
        assert.equal(transferAckAudit.entity_type, 'emergency_event');
        assert.equal(transferAckAudit.organization_id, organizations[0]);
        assert.equal(transferAckAudit.user_id, actors.authorized.appUserId);
        assert.equal(transferAckAudit.new_values.ownerDomain, 'patient_transfers');
        assert.equal(transferAckAudit.new_values.ownerResourceId, transferId);
        assert.equal(transferCommitted.audits.filter(({ row }) => row.action === 'emergency_disposition.acknowledged' && row.entity_id === transferredEventId).length - beforeTransferAck.audits.filter(({ row }) => row.action === 'emergency_disposition.acknowledged' && row.entity_id === transferredEventId).length, 1);
        const transferReplay = await callAck(actors.authorized, transferredEventId, transferId, transferredKey);
        assert.equal(transferReplay.status, 200);
        assert.equal(transferReplay.body.data.replayed, true);
        assert.deepEqual(await snapshot(), transferCommitted, 'transferred acknowledgement replay has no duplicate owner or audit effects');
        const transferCreateDeniedBefore = await snapshot();
        const transferCreateDenied = await callTransfer(actors.noTransferCreate, encounters[2], patients[2]);
        assert.equal(transferCreateDenied.status, 403);
        assert.equal(transferCreateDenied.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), transferCreateDeniedBefore, 'missing patient_transfers.create leaves owner, event, sequence and audit snapshots unchanged');

        const dischargedEventId = await createPendingOwnerCase(3, 'discharged');
        const dischargeAdmission = await callAdmission(actors.authorized, encounters[3], patients[3]);
        assert.equal(dischargeAdmission.status, 201);
        const dischargeAdmissionId = dischargeAdmission.body.data.id;
        const discharge = await callDischarge(actors.authorized, dischargeAdmissionId);
        assert.equal(discharge.status, 201);
        assert.equal(discharge.body.success, true);
        const dischargeId = discharge.body.data.id;
        assert.equal(discharge.body.data.patientId, patients[3]);
        assert.equal(discharge.body.data.encounterId, encounters[3]);
        const dischargedKey = id();
        const beforeDischargeAck = await snapshot();
        await acknowledgementRoute.POST(await invoke(actors.authorized.authUserId, `/api/v1/emergency-events/${dischargedEventId}/disposition-acknowledgement`, { method: 'POST', body: { resourceId: dischargeId }, key: dischargedKey }), { params: Promise.resolve({ emergencyEventId: dischargedEventId }) });
        const dischargeCommitted = await snapshot();
        const persistedDischarge = dischargeCommitted.discharges.find(({ row }) => row.id === dischargeId)?.row;
        assert.ok(persistedDischarge);
        assert.equal(persistedDischarge.admission_id, dischargeAdmissionId);
        assert.equal(persistedDischarge.patient_id, patients[3]);
        assert.equal(persistedDischarge.encounter_id, encounters[3]);
        const dischargedAdmission = dischargeCommitted.admissions.find(({ row }) => row.id === dischargeAdmissionId)?.row;
        assert.equal(dischargedAdmission.status, 'discharged');
        const closedDischargeEvent = dischargeCommitted.events.find(({ row }) => row.id === dischargedEventId)?.row;
        assert.equal(closedDischargeEvent.workflow_status, 'closed');
        assert.equal(closedDischargeEvent.disposition, 'discharged');
        const dischargeOwnerRequest = dischargeCommitted.actions.find(({ row }) => row.operation === 'disposition' && row.emergency_event_id === dischargedEventId)?.row;
        assert.equal(dischargeOwnerRequest.status, 'acknowledged');
        assert.equal(dischargeOwnerRequest.destination_domain, 'discharges');
        assert.equal(dischargeOwnerRequest.destination_resource_id, dischargeId);
        const dischargeAudits = dischargeCommitted.audits.filter(({ row }) => row.encounter_id === encounters[3]);
        const dischargeCreateAudit = dischargeAudits.find(({ row }) => row.action === 'admission.discharged' && row.entity_id === dischargeId)?.row;
        assert.ok(dischargeCreateAudit);
        assert.equal(dischargeCreateAudit.entity_type, 'discharge');
        assert.equal(dischargeCreateAudit.organization_id, organizations[0]);
        assert.equal(dischargeCreateAudit.user_id, actors.authorized.appUserId);
        const dischargeAckAudit = dischargeAudits.find(({ row }) => row.action === 'emergency_disposition.acknowledged' && row.entity_id === dischargedEventId)?.row;
        assert.ok(dischargeAckAudit);
        assert.equal(dischargeAckAudit.entity_type, 'emergency_event');
        assert.equal(dischargeAckAudit.organization_id, organizations[0]);
        assert.equal(dischargeAckAudit.user_id, actors.authorized.appUserId);
        assert.equal(dischargeAckAudit.new_values.ownerDomain, 'discharges');
        assert.equal(dischargeAckAudit.new_values.ownerResourceId, dischargeId);
        assert.equal(dischargeCommitted.audits.filter(({ row }) => row.action === 'emergency_disposition.acknowledged' && row.entity_id === dischargedEventId).length - beforeDischargeAck.audits.filter(({ row }) => row.action === 'emergency_disposition.acknowledged' && row.entity_id === dischargedEventId).length, 1);
        const dischargeReplay = await callAck(actors.authorized, dischargedEventId, dischargeId, dischargedKey);
        assert.equal(dischargeReplay.status, 200);
        assert.equal(dischargeReplay.body.data.replayed, true);
        assert.deepEqual(await snapshot(), dischargeCommitted, 'discharged acknowledgement replay has no duplicate owner or audit effects');

        const deniedTransferEventId = await createPendingOwnerCase(2, 'transferred');
        const deniedTransfer = await callTransfer(actors.authorized, encounters[2], patients[2]);
        assert.equal(deniedTransfer.status, 201);
        const deniedTransferId = deniedTransfer.body.data.id;
        const transferDeniedBefore = await snapshot();
        const transferDenied = await callAck(actors.noTransferUpdate, deniedTransferEventId, deniedTransferId, id());
        assert.equal(transferDenied.status, 403);
        assert.equal(transferDenied.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), transferDeniedBefore, 'missing patient_transfers.update does not change pending transfer disposition state');
        const transferCrossOrg = await callAck(actors.organizationB, deniedTransferEventId, deniedTransferId, id());
        assert.equal(transferCrossOrg.status, 404);
        assert.equal(transferCrossOrg.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), transferDeniedBefore, 'foreign organization cannot acknowledge or mutate the transfer disposition');
        const transferMismatch = await callAck(actors.authorized, deniedTransferEventId, dischargeId, id());
        assert.equal(transferMismatch.status, 404);
        assert.equal(transferMismatch.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), transferDeniedBefore, 'a discharge record cannot satisfy a transferred disposition');

        const deniedDischargeEventId = await createPendingOwnerCase(4, 'discharged');
        const deniedAdmission = await callAdmission(actors.authorized, encounters[4], patients[4]);
        assert.equal(deniedAdmission.status, 201);
        const deniedDischarge = await callDischarge(actors.authorized, deniedAdmission.body.data.id);
        assert.equal(deniedDischarge.status, 201);
        const deniedDischargeId = deniedDischarge.body.data.id;
        const dischargeDeniedBefore = await snapshot();
        const dischargeDenied = await callAck(actors.noDischargeUpdate, deniedDischargeEventId, deniedDischargeId, id());
        assert.equal(dischargeDenied.status, 403);
        assert.equal(dischargeDenied.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(), dischargeDeniedBefore, 'missing discharges.update does not change pending discharge disposition state');
        const dischargeCrossOrg = await callAck(actors.organizationB, deniedDischargeEventId, deniedDischargeId, id());
        assert.equal(dischargeCrossOrg.status, 404);
        assert.equal(dischargeCrossOrg.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), dischargeDeniedBefore, 'foreign organization cannot acknowledge or mutate the discharge disposition');
        const dischargeMismatch = await callAck(actors.authorized, deniedDischargeEventId, transferId, id());
        assert.equal(dischargeMismatch.status, 404);
        assert.equal(dischargeMismatch.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(), dischargeDeniedBefore, 'a transfer record cannot satisfy a discharged disposition');

        return { replayStatus: replay.status, replayed: replay.body.data.replayed, changedBindingStatus: changedBinding.status, missingOwnerPermissionStatus: missingOwnerPermission.status, missingEmergencyPermissionStatus: missingEmergencyPermission.status, crossOrganizationStatus: crossOrganization.status, transferReplayStatus: transferReplay.status, dischargeReplayStatus: dischargeReplay.status, transferCreateMissingPermissionStatus: transferCreateDenied.status, transferMissingPermissionStatus: transferDenied.status, transferCrossOrganizationStatus: transferCrossOrg.status, dischargeMissingPermissionStatus: dischargeDenied.status, dischargeCrossOrganizationStatus: dischargeCrossOrg.status };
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
    assert.deepEqual(replay.result, { replayStatus: 200, replayed: true, changedBindingStatus: 409, missingOwnerPermissionStatus: 403, missingEmergencyPermissionStatus: 403, crossOrganizationStatus: 404, transferReplayStatus: 200, dischargeReplayStatus: 200, transferCreateMissingPermissionStatus: 403, transferMissingPermissionStatus: 403, transferCrossOrganizationStatus: 404, dischargeMissingPermissionStatus: 403, dischargeCrossOrganizationStatus: 404 });
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
