import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { register } from 'node:module';
import { after, test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { NextRequest } from 'next/server.js';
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
const signingKeyId = 'ambulance-lifecycle-local-integration-key';
const { privateKey, publicKey } = await generateKeyPair('ES256');
const publicJwk = { ...await exportJWK(publicKey), kid: signingKeyId, alg: 'ES256', use: 'sig' };
const originalSupabaseUrl = process.env.SUPABASE_URL;
const jwksServer = createServer((request, response) => {
  if (request.url !== '/auth/v1/.well-known/jwks.json') {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify({ keys: [publicJwk] }));
});

await new Promise((resolve, reject) => {
  jwksServer.once('error', reject);
  jwksServer.listen(0, '127.0.0.1', resolve);
});
const localJwksBase = `http://127.0.0.1:${jwksServer.address().port}`;
process.env.SUPABASE_URL = localJwksBase;

after(async () => {
  await new Promise((resolve, reject) => jwksServer.close((error) => error ? reject(error) : resolve()));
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

async function invoke(route, method, pathname, identity, organizationId, body, params, key) {
  const headers = {
    Authorization: `Bearer ${await signedToken(identity.authUserId)}`,
    'Content-Type': 'application/json',
    'X-Organization-Id': organizationId,
  };
  if (key) headers['Idempotency-Key'] = key;
  const response = await route[method](new NextRequest(`http://127.0.0.1${pathname}`, {
    method,
    headers,
    body: JSON.stringify(body),
  }), params ? { params: Promise.resolve(params) } : undefined);
  return { status: response.status, body: await response.json() };
}

async function createIdentity(client, organizationId, facilityId, grants, label) {
  const identity = { authUserId: id(), appUserId: id(), staffId: id(), roleId: id() };
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [identity.appUserId, identity.authUserId, `amb-life-${identity.appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,$5,$6,'active')`,
    [identity.staffId, organizationId, identity.appUserId, `AL-${identity.staffId.slice(0, 8)}`, 'Synthetic', label],
  );
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,$4,true,false)`,
    [identity.roleId, organizationId, `al-${identity.roleId.slice(0, 8)}`, `Synthetic Ambulance ${label} role`],
  );
  const granted = await client.query(
    `INSERT INTO hms.role_permissions(role_id,permission_id)
     SELECT $1,p.id FROM hms.permissions p WHERE p.code=ANY($2::text[])`,
    [identity.roleId, grants],
  );
  assert.equal(granted.rowCount, grants.length, 'clean-install replay must provide the exact Ambulance permissions');
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active,facility_id)
     VALUES($1,$2,true,$3)`,
    [identity.appUserId, identity.roleId, facilityId],
  );
  return identity;
}

async function snapshot(client, organizationIds, facilityIds, fixtureIds) {
  const requests = await client.query(`
    SELECT to_jsonb(r) AS row FROM hms.ambulance_requests r
    WHERE r.id=ANY($1::uuid[]) ORDER BY r.id
  `, [fixtureIds.requestIds]);
  const ambulances = await client.query(`
    SELECT to_jsonb(a) AS row FROM hms.ambulances a
    WHERE a.id=ANY($1::uuid[]) ORDER BY a.id
  `, [fixtureIds.ambulanceIds]);
  const crew = await client.query(`
    SELECT to_jsonb(c) AS row FROM hms.ambulance_crew_assignments c
    WHERE c.ambulance_id=ANY($1::uuid[]) ORDER BY c.id
  `, [fixtureIds.ambulanceIds]);
  const checks = await client.query(`
    SELECT to_jsonb(c) AS row FROM hms.ambulance_checks c
    WHERE c.ambulance_id=ANY($1::uuid[]) ORDER BY c.id
  `, [fixtureIds.ambulanceIds]);
  const dispatches = await client.query(`
    SELECT to_jsonb(d) AS row FROM hms.ambulance_dispatches d
    WHERE d.ambulance_request_id=ANY($1::uuid[]) ORDER BY d.id
  `, [fixtureIds.requestIds]);
  const trips = await client.query(`
    SELECT to_jsonb(t) AS row FROM hms.ambulance_transports t
    JOIN hms.ambulance_dispatches d ON d.id=t.ambulance_dispatch_id
    WHERE d.ambulance_request_id=ANY($1::uuid[]) ORDER BY t.id
  `, [fixtureIds.requestIds]);
  const handovers = await client.query(`
    SELECT to_jsonb(h) AS row FROM hms.ambulance_handovers h
    JOIN hms.ambulance_transports t ON t.id=h.ambulance_transport_id
    JOIN hms.ambulance_dispatches d ON d.id=t.ambulance_dispatch_id
    WHERE d.ambulance_request_id=ANY($1::uuid[]) ORDER BY h.id
  `, [fixtureIds.requestIds]);
  const audits = await client.query(`
    SELECT organization_id,user_id,action,entity_type,entity_id,old_values,new_values,request_id
    FROM hms.audit_logs WHERE organization_id=ANY($1::uuid[])
    ORDER BY organization_id,occurred_at,id
  `, [organizationIds]);
  const actionRequests = await client.query(`
    SELECT organization_id,facility_id,actor_user_id,operation,idempotency_key,status,resource_type,resource_id
    FROM hms.ambulance_action_requests WHERE organization_id=ANY($1::uuid[])
    ORDER BY organization_id,operation,idempotency_key
  `, [organizationIds]);
  const sequences = await client.query(`
    SELECT organization_id,facility_id,sequence_key,prefix,next_value,padding
    FROM hms.number_sequences
    WHERE organization_id=ANY($1::uuid[]) AND facility_id=ANY($2::uuid[])
      AND sequence_key IN ('AMBULANCE-REQUEST','AMBULANCE-DISPATCH')
    ORDER BY organization_id,facility_id,sequence_key
  `, [organizationIds, facilityIds]);
  return {
    requests: requests.rows,
    ambulances: ambulances.rows,
    crew: crew.rows,
    checks: checks.rows,
    dispatches: dispatches.rows,
    trips: trips.rows,
    handovers: handovers.rows,
    audits: audits.rows,
    actionRequests: actionRequests.rows,
    sequences: sequences.rows,
  };
}

test('authenticated Ambulance request, dispatch, trip, handover, and completion lifecycle persists safely', {
  skip: !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL
    && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const seedDiscovery = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const artifact = await readFile(new URL(`../${seedDiscovery.manifest.baseline.schemaArtifact}`, import.meta.url));
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalCaFile = process.env.DATABASE_CA_FILE;
  const originalAckPolicy = process.env.AMBULANCE_REQUIRE_RECEIVER_ACK_FOR_COMPLETION;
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
      const caFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(caFile)) process.env.DATABASE_CA_FILE = caFile;
      else delete process.env.DATABASE_CA_FILE;
      if (previousPool !== undefined) delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const requestRoute = await import('../src/app/api/v1/ambulance-requests/route.ts');
        const dispatchRoute = await import('../src/app/api/v1/ambulance-requests/[requestId]/dispatch/route.ts');
        const ambulanceRoute = await import('../src/app/api/v1/ambulances/route.ts');
        const crewRoute = await import('../src/app/api/v1/ambulances/[ambulanceId]/crew/route.ts');
        const checksRoute = await import('../src/app/api/v1/ambulances/[ambulanceId]/checks/route.ts');
        const tripRoute = await import('../src/app/api/v1/ambulance-transports/[tripId]/route.ts');
        const handoverRoute = await import('../src/app/api/v1/ambulance-transports/[tripId]/handovers/route.ts');
        const acknowledgeRoute = await import('../src/app/api/v1/ambulance-transports/[tripId]/handovers/[handoverId]/acknowledge/route.ts');

        const organizationA = id();
        const organizationB = id();
        const facilityA = id();
        const facilityB = id();
        const departmentA = id();
        const patientId = id();
        const encounterId = id();
        const organizationName = `Synthetic Ambulance lifecycle ${organizationA}`;
        await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2),($3,$4)', [
          organizationA, organizationName, organizationB, `Synthetic Ambulance tenant ${organizationB}`,
        ]);
        await client.query(`
          INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES
            ($1,$2,$3,'Synthetic Ambulance facility',true),
            ($4,$5,$6,'Synthetic foreign Ambulance facility',true)
        `, [facilityA, organizationA, `AL-${facilityA.slice(0, 8)}`, facilityB, organizationB, `AL-${facilityB.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.departments(id,facility_id,code,name) VALUES($1,$2,$3,'Synthetic Ambulance operations')
        `, [departmentA, facilityA, `ALD-${departmentA.slice(0, 8)}`]);

        const operator = await createIdentity(client, organizationA, facilityA, ['ambulance.create', 'ambulance.update'], 'Operator');
        const receiver = await createIdentity(client, organizationA, facilityA, ['ambulance.update'], 'Receiver');
        const createOnly = await createIdentity(client, organizationA, facilityA, ['ambulance.create'], 'Create only');
        const foreignActor = await createIdentity(client, organizationB, facilityB, ['ambulance.update'], 'Foreign tenant');
        await client.query('INSERT INTO hms.staff_department_assignments(staff_id,department_id,active) VALUES($1,$2,true)', [operator.staffId, departmentA]);
        await client.query(`
          INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name)
          VALUES($1,$2,$3,'Synthetic','Ambulance Patient')
        `, [patientId, organizationA, `AL-MRN-${patientId}`]);
        await client.query(`
          INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status)
          VALUES($1,$2,$3,$4,'emergency','active')
        `, [encounterId, facilityA, patientId, `AL-ENC-${encounterId}`]);

        process.env.AMBULANCE_REQUIRE_RECEIVER_ACK_FOR_COMPLETION = 'true';
        let keyNumber = 0;
        const key = (name) => `ambulance-api-${++keyNumber}-${name}`;
        const createVehicle = await invoke(
          ambulanceRoute, 'POST', '/api/v1/ambulances', operator, organizationA,
          { facilityId: facilityA, ambulanceCode: `AL-AMB-${id()}`, vehicleType: 'ambulance', oxygenAvailable: true },
          undefined, key('vehicle'),
        );
        assert.equal(createVehicle.status, 201);
        assert.equal(createVehicle.body.success, true);
        const vehicle = createVehicle.body.data;
        assert.equal(vehicle.status, 'available');

        const crewAssignment = await invoke(
          crewRoute, 'POST', `/api/v1/ambulances/${vehicle.id}/crew`, operator, organizationA,
          { expectedVersion: 1, staffId: operator.staffId, role: 'Driver', isLead: true },
          { ambulanceId: vehicle.id }, key('crew'),
        );
        assert.equal(crewAssignment.status, 201);
        assert.equal(crewAssignment.body.success, true);
        assert.equal(crewAssignment.body.data.status, 'active');

        const requestBody = {
          facilityId: facilityA,
          patientId,
          encounterId,
          requestSource: 'emergency',
          transportType: 'interfacility',
          priority: 'urgent',
          reason: 'Synthetic authenticated lifecycle verification',
          pickupLocation: 'Synthetic pickup location',
          destinationFacilityId: facilityA,
          destinationLocation: 'Synthetic receiving department',
        };
        const requestResponse = await invoke(
          requestRoute, 'POST', '/api/v1/ambulance-requests', operator, organizationA,
          requestBody, undefined, key('request'),
        );
        assert.equal(requestResponse.status, 201);
        assert.equal(requestResponse.body.success, true);
        const request = requestResponse.body.data;
        assert.equal(request.status, 'requested');

        const dispatchResponse = await invoke(
          dispatchRoute, 'POST', `/api/v1/ambulance-requests/${request.id}/dispatch`, operator, organizationA,
          { ambulanceId: vehicle.id, expectedVersion: 1, ambulanceExpectedVersion: 2 },
          { requestId: request.id }, key('dispatch'),
        );
        assert.equal(dispatchResponse.status, 201);
        assert.equal(dispatchResponse.body.success, true);
        const dispatch = dispatchResponse.body.data;
        assert.equal(dispatch.status, 'assigned');
        assert.equal(dispatch.resourceType, 'ambulance_dispatch');
        assert.ok(dispatch.relatedId, 'dispatch response links its planned trip');
        const tripId = dispatch.relatedId;

        const failedCheck = await invoke(
          checksRoute, 'POST', `/api/v1/ambulances/${vehicle.id}/checks`, operator, organizationA,
          { expectedVersion: 3, checkType: 'pre_departure', passed: false, problemsFound: 'Synthetic failed vehicle check' },
          { ambulanceId: vehicle.id }, key('failed-check'),
        );
        assert.equal(failedCheck.status, 201);
        assert.equal(failedCheck.body.data.status, 'failed');
        const fixtureIds = { requestIds: [request.id], ambulanceIds: [vehicle.id] };
        const beforeBlockedStart = await snapshot(client, [organizationA, organizationB], [facilityA, facilityB], fixtureIds);
        const blockedStart = await invoke(
          tripRoute, 'PATCH', `/api/v1/ambulance-transports/${tripId}`, operator, organizationA,
          { action: 'start', expectedVersion: 1 }, { tripId }, key('blocked-start'),
        );
        assert.equal(blockedStart.status, 409);
        assert.equal(blockedStart.body.success, false);
        assert.match(blockedStart.body.error.message, /latest ambulance check failed/i);
        assert.deepEqual(await snapshot(client, [organizationA, organizationB], [facilityA, facilityB], fixtureIds), beforeBlockedStart,
          'failed pre-departure guard leaves trip, dispatch, request, vehicle, action and audit state unchanged');

        const passingCheck = await invoke(
          checksRoute, 'POST', `/api/v1/ambulances/${vehicle.id}/checks`, operator, organizationA,
          { expectedVersion: 4, checkType: 'pre_departure', passed: true, overallStatus: 'passed' },
          { ambulanceId: vehicle.id }, key('passing-check'),
        );
        assert.equal(passingCheck.status, 201);
        assert.equal(passingCheck.body.data.status, 'recorded');

        const actions = [
          ['start', 'en_route', 'startedAt'],
          ['arrive_pickup', 'at_pickup', 'pickupArrivalAt'],
          ['load_patient', 'patient_loaded', 'patientLoadedAt'],
          ['depart_pickup', 'in_transit', 'departedPickupAt'],
          ['arrive_destination', 'arrived', 'arrivedDestinationAt'],
        ];
        let version = 1;
        for (const [action, expectedStatus] of actions) {
          const transition = await invoke(
            tripRoute, 'PATCH', `/api/v1/ambulance-transports/${tripId}`, operator, organizationA,
            { action, expectedVersion: version }, { tripId }, key(`trip-${action}`),
          );
          assert.equal(transition.status, 200, `${action} transition succeeds`);
          assert.equal(transition.body.success, true);
          assert.equal(transition.body.data.status, expectedStatus);
          assert.equal(transition.body.data.version, ++version);
        }

        const handoverResponse = await invoke(
          handoverRoute, 'POST', `/api/v1/ambulance-transports/${tripId}/handovers`, operator, organizationA,
          {
            expectedTripVersion: version,
            receivingDepartmentId: departmentA,
            receivingFacilityId: facilityA,
            clinicalSummary: 'Synthetic transfer handover',
            pendingActions: 'None',
          }, { tripId }, key('handover'),
        );
        assert.equal(handoverResponse.status, 201);
        assert.equal(handoverResponse.body.success, true);
        const handover = handoverResponse.body.data;
        assert.equal(handover.status, 'awaiting_acknowledgement');
        assert.equal(handover.relatedId, tripId);
        version += 1;

        const beforeAckCompletionState = await snapshot(client, [organizationA, organizationB], [facilityA, facilityB], fixtureIds);
        const completionBeforeAck = await invoke(
          tripRoute, 'PATCH', `/api/v1/ambulance-transports/${tripId}`, operator, organizationA,
          { action: 'complete', expectedVersion: version }, { tripId }, key('complete-before-ack'),
        );
        assert.equal(completionBeforeAck.status, 409);
        assert.match(completionBeforeAck.body.error.message, /handover must be acknowledged/i);
        assert.deepEqual(beforeAckCompletionState, await snapshot(client, [organizationA, organizationB], [facilityA, facilityB], fixtureIds),
          'completion blocked by the configured acknowledgement guard leaves persisted state unchanged');

        const acknowledgement = await invoke(
          acknowledgeRoute, 'POST', `/api/v1/ambulance-transports/${tripId}/handovers/${handover.id}/acknowledge`, receiver, organizationA,
          { expectedVersion: 1 }, { tripId, handoverId: handover.id }, key('acknowledge'),
        );
        assert.equal(acknowledgement.status, 200);
        assert.equal(acknowledgement.body.success, true);
        assert.equal(acknowledgement.body.data.status, 'acknowledged');
        assert.equal(acknowledgement.body.data.version, 2);

        const completed = await invoke(
          tripRoute, 'PATCH', `/api/v1/ambulance-transports/${tripId}`, operator, organizationA,
          { action: 'complete', expectedVersion: version }, { tripId }, key('complete'),
        );
        assert.equal(completed.status, 200);
        assert.equal(completed.body.data.status, 'completed');
        assert.equal(completed.body.data.version, ++version);

        const createOnlyRequestResponse = await invoke(
          requestRoute, 'POST', '/api/v1/ambulance-requests', createOnly, organizationA,
          { ...requestBody, reason: 'Synthetic request for permission denial' }, undefined, key('permission-request'),
        );
        assert.equal(createOnlyRequestResponse.status, 201);
        const deniedRequestId = createOnlyRequestResponse.body.data.id;
        const allRequestIds = [...fixtureIds.requestIds, deniedRequestId];
        const denialFixture = { ...fixtureIds, requestIds: allRequestIds };

        const beforeMissingPermission = await snapshot(client, [organizationA, organizationB], [facilityA, facilityB], denialFixture);
        const missingPermission = await invoke(
          dispatchRoute, 'POST', `/api/v1/ambulance-requests/${deniedRequestId}/dispatch`, createOnly, organizationA,
          { ambulanceId: vehicle.id, expectedVersion: 1, ambulanceExpectedVersion: version },
          { requestId: deniedRequestId }, key('missing-update'),
        );
        assert.equal(missingPermission.status, 403);
        assert.equal(missingPermission.body.success, false);
        assert.equal(missingPermission.body.error.code, 'ForbiddenError');
        assert.deepEqual(await snapshot(client, [organizationA, organizationB], [facilityA, facilityB], denialFixture), beforeMissingPermission,
          'missing ambulance.update permission leaves transport, vehicle, sequence, action and audit state unchanged');

        const beforeCrossOrganization = await snapshot(client, [organizationA, organizationB], [facilityA, facilityB], denialFixture);
        const crossOrganization = await invoke(
          dispatchRoute, 'POST', `/api/v1/ambulance-requests/${request.id}/dispatch`, foreignActor, organizationB,
          { ambulanceId: vehicle.id, expectedVersion: 1, ambulanceExpectedVersion: version },
          { requestId: request.id }, key('cross-organization'),
        );
        assert.equal(crossOrganization.status, 404);
        assert.equal(crossOrganization.body.success, false);
        assert.equal(crossOrganization.body.error.code, 'NotFoundError');
        assert.deepEqual(await snapshot(client, [organizationA, organizationB], [facilityA, facilityB], denialFixture), beforeCrossOrganization,
          'foreign-organization dispatch leaves both organizations’ records, sequences and audit history unchanged');

        const finalRows = await client.query(`
          SELECT r.id AS request_id,r.facility_id,r.patient_id,r.encounter_id,r.requested_by,r.status AS request_status,
                 p.organization_id AS patient_organization_id,e.patient_id AS encounter_patient_id,e.facility_id AS encounter_facility_id,
                 d.id AS dispatch_id,d.ambulance_id,d.dispatch_staff_id,d.status AS dispatch_status,
                 t.id AS trip_id,t.patient_id AS trip_patient_id,t.status AS trip_status,t.version AS trip_version,
                 t.started_at,t.pickup_arrival_at,t.patient_loaded_at,t.departed_pickup_at,t.arrived_destination_at,
                 t.patient_handover_at,t.completed_at,
                 a.facility_id AS vehicle_facility_id,a.status AS vehicle_status,a.version AS vehicle_version,
                 h.id AS handover_id,h.patient_id AS handover_patient_id,h.handed_over_by,h.received_by,
                 h.receiving_department_id,h.receiving_facility_id,h.acknowledgement,h.version AS handover_version,
                 c.id AS crew_id,c.staff_id AS crew_staff_id,c.role AS crew_role,c.is_lead,c.assigned_until
          FROM hms.ambulance_requests r
          JOIN hms.facilities f ON f.id=r.facility_id
          JOIN hms.patients p ON p.id=r.patient_id AND p.organization_id=f.organization_id
          JOIN hms.encounters e ON e.id=r.encounter_id AND e.patient_id=p.id AND e.facility_id=r.facility_id
          JOIN hms.ambulance_dispatches d ON d.ambulance_request_id=r.id
          JOIN hms.ambulance_transports t ON t.ambulance_dispatch_id=d.id
          JOIN hms.ambulances a ON a.id=d.ambulance_id
          JOIN hms.ambulance_handovers h ON h.ambulance_transport_id=t.id
          JOIN hms.ambulance_crew_assignments c ON c.ambulance_id=a.id AND c.staff_id=$2
          WHERE r.id=$1
        `, [request.id, operator.staffId]);
        assert.equal(finalRows.rowCount, 1);
        const final = finalRows.rows[0];
        assert.equal(final.request_id, request.id);
        assert.equal(final.facility_id, facilityA);
        assert.equal(final.patient_id, patientId);
        assert.equal(final.encounter_id, encounterId);
        assert.equal(final.patient_organization_id, organizationA);
        assert.equal(final.encounter_patient_id, patientId);
        assert.equal(final.encounter_facility_id, facilityA);
        assert.equal(final.requested_by, operator.appUserId);
        assert.equal(final.request_status, 'completed');
        assert.equal(final.dispatch_id, dispatch.id);
        assert.equal(final.ambulance_id, vehicle.id);
        assert.equal(final.vehicle_facility_id, facilityA);
        assert.equal(final.dispatch_staff_id, operator.staffId);
        assert.equal(final.dispatch_status, 'completed');
        assert.equal(final.trip_id, tripId);
        assert.equal(final.trip_patient_id, patientId);
        assert.equal(final.trip_status, 'completed');
        assert.equal(final.trip_version, version);
        for (const timestamp of ['started_at','pickup_arrival_at','patient_loaded_at','departed_pickup_at','arrived_destination_at','patient_handover_at','completed_at']) {
          assert.ok(final[timestamp], `${timestamp} is persisted`);
        }
        assert.equal(final.vehicle_status, 'available');
        assert.equal(final.handover_id, handover.id);
        assert.equal(final.handover_patient_id, patientId);
        assert.equal(final.handed_over_by, operator.staffId);
        assert.equal(final.received_by, receiver.staffId);
        assert.equal(final.receiving_department_id, departmentA);
        assert.equal(final.receiving_facility_id, facilityA);
        assert.equal(final.acknowledgement, true);
        assert.equal(final.handover_version, 2);
        assert.equal(final.crew_staff_id, operator.staffId);
        assert.equal(final.crew_role, 'Driver');
        assert.equal(final.is_lead, true);
        assert.equal(final.assigned_until, null, 'eligible crew remains actively assigned after this transport');

        const persistedChecks = await client.query(`
          SELECT passed,performed_by,check_type FROM hms.ambulance_checks WHERE ambulance_id=$1 ORDER BY check_datetime,id
        `, [vehicle.id]);
        assert.deepEqual(persistedChecks.rows, [
          { passed: false, performed_by: operator.staffId, check_type: 'pre_departure' },
          { passed: true, performed_by: operator.staffId, check_type: 'pre_departure' },
        ]);

        const audit = await client.query(`
          SELECT user_id,organization_id,action,entity_type,entity_id,new_values->>'status' AS status
          FROM hms.audit_logs WHERE organization_id=$1 AND entity_id=ANY($2::uuid[])
          ORDER BY occurred_at,id
        `, [organizationA, [vehicle.id, crewAssignment.body.data.id, request.id, dispatch.id, failedCheck.body.data.id, passingCheck.body.data.id, tripId, handover.id]]);
        const expectedEvents = [
          ['ambulance.create', 'ambulance', vehicle.id, 'available'],
          ['ambulance_crew.assign', 'ambulance_crew_assignment', crewAssignment.body.data.id, 'active'],
          ['ambulance_request.create', 'ambulance_request', request.id, 'requested'],
          ['ambulance_request.dispatch', 'ambulance_dispatch', dispatch.id, 'assigned'],
          ['ambulance_check.create', 'ambulance_check', failedCheck.body.data.id, 'failed'],
          ['ambulance_check.create', 'ambulance_check', passingCheck.body.data.id, 'recorded'],
          ['ambulance_trip.start', 'ambulance_transport', tripId, 'en_route'],
          ['ambulance_trip.arrive_pickup', 'ambulance_transport', tripId, 'at_pickup'],
          ['ambulance_trip.load_patient', 'ambulance_transport', tripId, 'patient_loaded'],
          ['ambulance_trip.depart_pickup', 'ambulance_transport', tripId, 'in_transit'],
          ['ambulance_trip.arrive_destination', 'ambulance_transport', tripId, 'arrived'],
          ['ambulance_handover.create', 'ambulance_handover', handover.id, 'awaiting_acknowledgement'],
          ['ambulance_handover.acknowledge', 'ambulance_handover', handover.id, 'acknowledged'],
          ['ambulance_trip.complete', 'ambulance_transport', tripId, 'completed'],
        ];
        for (const [action, entityType, entityId, status] of expectedEvents) {
          assert.ok(audit.rows.some((row) => row.action === action && row.entity_type === entityType
            && row.entity_id === entityId && row.status === status), `persisted audit contains ${action} for ${entityId}`);
        }
        assert.ok(audit.rows.every((row) => row.organization_id === organizationA),
          'successful workflow audit records are attributed to the owning organization');
        assert.ok(audit.rows.filter((row) => row.action === 'ambulance_handover.acknowledge')
          .every((row) => row.user_id === receiver.appUserId), 'handover acknowledgement audit uses the authenticated receiving actor');
        assert.ok(audit.rows.filter((row) => row.action !== 'ambulance_handover.acknowledge')
          .every((row) => row.user_id === operator.appUserId), 'other lifecycle audit entries use the authenticated operator');
        assert.equal(audit.rows.filter((row) => row.action === 'ambulance_trip.start' && row.entity_id === tripId).length, 1,
          'the rejected failed-check start has no audit effect');

        return {
          requestId: request.id,
          dispatchId: dispatch.id,
          tripId,
          handoverId: handover.id,
          finalStatus: final.trip_status,
          auditEvents: audit.rowCount,
        };
      } finally {
        if (pool) await pool.end().catch(() => {});
        if (previousPool === undefined) delete globalForDatabase.pgPool;
        else globalForDatabase.pgPool = previousPool;
        if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = originalDatabaseUrl;
        if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
        else process.env.DATABASE_CA_FILE = originalCaFile;
        if (originalAckPolicy === undefined) delete process.env.AMBULANCE_REQUIRE_RECEIVER_ACK_FOR_COMPLETION;
        else process.env.AMBULANCE_REQUIRE_RECEIVER_ACK_FOR_COMPLETION = originalAckPolicy;
      }
    } });

    assert.equal(replay.cleaned, true, 'the helper removed the ownership-marked disposable database');
    assert.equal(replay.host, '127.0.0.1');
    assert.equal(replay.port, 5433);
    assert.equal(replay.result.finalStatus, 'completed');
    assert.ok(replay.result.auditEvents >= 14);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (originalAckPolicy === undefined) delete process.env.AMBULANCE_REQUIRE_RECEIVER_ACK_FOR_COMPLETION;
    else process.env.AMBULANCE_REQUIRE_RECEIVER_ACK_FOR_COMPLETION = originalAckPolicy;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
