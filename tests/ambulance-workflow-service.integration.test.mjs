import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { applyMigrations, discoverCleanInstallSeeds, discoverMigrations, readBaseline, recordCleanInstallBaseline } from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

const id = () => randomUUID();

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) throw new Error('Unsupported psql directive in approved schema artifact.');
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

test('Ambulance service lifecycle, tenant isolation, idempotency, handover and shared-transfer integration', {
  skip: !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const discovery = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const artifact = await readFile(new URL(`../${discovery.manifest.baseline.schemaArtifact}`, import.meta.url));
  const replay = await withDisposablePostgres({ action: async ({ client, target, targetUrl, runId }) => {
    await client.query('BEGIN');
    try { await client.query(stripPgDumpClientDirectives(artifact.toString('utf8'))); await client.query('COMMIT'); }
    catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
    await recordCleanInstallBaseline({ client, baselineInfo, target, cleanInstallSeeds: discovery.seeds, provisionerRunId: runId });
    await applyMigrations({ client, baselineInfo, migrations, cleanInstallSeeds: discovery.seeds, targetProjectRef: 'local-test' });

    const org = id(), otherOrg = id(), facility = id(), facility2 = id(), otherFacility = id();
    const authId = id(), userId = id(), staffId = id(), otherAuthId = id(), otherUserId = id(), otherStaffId = id();
    const department = id(), receiveDepartment = id(), patient = id(), encounter = id(), transfer = id();
    await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2),($3,$4)', [org, `Ambulance integration ${org}`, otherOrg, `Ambulance other tenant ${otherOrg}`]);
    await client.query('INSERT INTO hms.facilities(id,organization_id,code,name) VALUES($1,$2,$3,$4),($5,$2,$6,$7),($8,$9,$10,$11)', [facility, org, `AMB-${facility.slice(0, 8)}`, 'Ambulance source', facility2, `AMB2-${facility2.slice(0, 7)}`, 'Ambulance receiver', otherFacility, otherOrg, `AMBX-${otherFacility.slice(0, 7)}`, 'Ambulance other tenant']);
    await client.query('INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1,$2,$3,\'active\'),($4,$5,$6,\'active\')', [userId, authId, `ambulance-${userId.slice(0, 8)}`, otherUserId, otherAuthId, `ambulance-${otherUserId.slice(0, 8)}`]);
    await client.query('INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status) VALUES($1,$2,$3,$4,\'Integration\',\'Actor\',\'active\'),($5,$6,$7,$8,\'Other\',\'Actor\',\'active\')', [staffId, org, userId, `A-${staffId.slice(0, 8)}`, otherStaffId, otherOrg, otherUserId, `X-${otherStaffId.slice(0, 8)}`]);
    await client.query('INSERT INTO hms.departments(id,facility_id,code,name) VALUES($1,$2,$3,$4),($5,$6,$7,$8)', [department, facility, `AD-${department.slice(0, 6)}`, 'Transport', receiveDepartment, facility2, `AR-${receiveDepartment.slice(0, 6)}`, 'Receiving']);
    await client.query('INSERT INTO hms.staff_department_assignments(staff_id,department_id,active) VALUES($1,$2,true)', [staffId, department]);
    await client.query('INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name) VALUES($1,$2,$3,\'Integration\',\'Patient\')', [patient, org, `MRN-${patient}`]);
    await client.query('INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status) VALUES($1,$2,$3,$4,\'transfer\',\'active\')', [encounter, facility, patient, `ENC-${encounter}`]);
    await client.query(`INSERT INTO hms.patient_transfers(id,facility_id,patient_id,encounter_id,transfer_number,transfer_type,from_facility_id,to_facility_id,requested_by_staff_id,reason,status,accepted_by_staff_id,accepted_at)
      VALUES($1,$2,$3,$4,$5,'interfacility',$2,$6,$7,'Synthetic integration transfer','accepted',$7,now())`, [transfer, facility, patient, encounter, `PT-${transfer}`, facility2, staffId]);

    process.env.DATABASE_URL = targetUrl;
    process.env.DATABASE_CA_FILE = path.resolve('.local-certs/prod-ca-2021.crt');
    const { pool } = await import('../src/lib/database.ts');
    const ambulance = await import('../src/modules/ambulance/ambulance.service.ts');
    const scope = { organizationId: org, authUserId: authId };
    const otherScope = { organizationId: otherOrg, authUserId: otherAuthId };
    const auth = { userId: authId, organizationId: org };
    const priorAckPolicy = process.env.AMBULANCE_REQUIRE_RECEIVER_ACK_FOR_COMPLETION;
    let sequence = 0;
    const key = (label) => `ambulance-it-${++sequence}-${label}`;
    const advanceSharedTransferFixture = async (status) => {
      const timestampColumn = { departed: 'departed_at', arrived: 'arrived_at', completed: 'completed_at' }[status];
      const timestampSet = timestampColumn ? `, ${timestampColumn}=now()` : '';
      const updated = await client.query(`UPDATE hms.patient_transfers SET status=$2,updated_at=now()${timestampSet} WHERE id=$1 RETURNING status`, [transfer, status]);
      assert.equal(updated.rows[0]?.status, status, 'the shared transfer workflow fixture advances before its ambulance milestone');
    };
    const makeAmbulance = async (code) => ambulance.createAmbulance(scope, key(`create-${code}`), { facilityId: facility, ambulanceCode: code, oxygenAvailable: true });

    try {
      const idemKey = key('same-create');
      const createBody = { facilityId: facility, ambulanceCode: `AMB-${id()}`, oxygenAvailable: true };
      const created = await ambulance.createAmbulance(scope, idemKey, createBody);
      assert.deepEqual(await ambulance.createAmbulance(scope, idemKey, createBody), created, 'matching idempotency retry replays its completed result');
      await assert.rejects(ambulance.createAmbulance(scope, idemKey, { ...createBody, ambulanceCode: `AMB-${id()}` }), (error) => error.statusCode === 409, 'conflicting key reuse is rejected');
      const ambulanceId = created.id;
      const initial = await ambulance.getAmbulance(org, ambulanceId);
      assert.equal(initial.version, 1);
      await assert.rejects(ambulance.updateAmbulance(scope, ambulanceId, facility, key('bad-status'), { expectedVersion: 1, status: 'rolling maybe' }), (error) => error.statusCode === 400);
      await assert.rejects(ambulance.updateAmbulance(scope, ambulanceId, facility, key('stale-vehicle'), { expectedVersion: 9, status: 'maintenance' }), (error) => error.statusCode === 409);
      const maintained = await ambulance.updateAmbulance(scope, ambulanceId, facility, key('maintenance'), { expectedVersion: 1, status: 'maintenance' });
      assert.equal(maintained.version, 2);
      await assert.rejects(ambulance.updateAmbulance(otherScope, ambulanceId, facility, key('cross-org'), { expectedVersion: 2, status: 'out_of_service' }), (error) => error.statusCode === 404);
      await assert.rejects(ambulance.updateAmbulance(scope, ambulanceId, facility2, key('cross-facility'), { expectedVersion: 2, status: 'out_of_service' }), (error) => error.statusCode === 404);
      const active = await ambulance.updateAmbulance(scope, ambulanceId, facility, key('back-available'), { expectedVersion: 2, status: 'available' });
      assert.equal(active.version, 3);

      const secondAmbulance = await makeAmbulance(`AMB-${id()}`);
      await makeAmbulance(`AMB-${id()}`);
      const page = await ambulance.searchAmbulances(auth, new URLSearchParams({ facilityId: facility, limit: '1', offset: '1' }));
      assert.equal(page.data.length, 1);
      assert.equal(page.meta.total, 3);
      assert.equal(page.meta.page, 2);

      const crew = await ambulance.assignCrew(scope, ambulanceId, facility, key('crew'), { expectedVersion: 3, staffId, role: 'Driver', isLead: true });
      assert.equal(crew.version, 1);
      let fleetRow = await ambulance.getAmbulance(org, ambulanceId);
      assert.equal(fleetRow.version, 4, 'crew assignment advances its parent vehicle version');
      const requests = [];
      for (let i = 0; i < 2; i += 1) {
        requests.push(await ambulance.createRequest(scope, key(`race-request-${i}`), { facilityId: facility, reason: `Concurrent dispatch ${i}` }));
      }
      const competing = await Promise.allSettled(requests.map((request) => ambulance.dispatchRequest(scope, request.id, facility, key(`race-dispatch-${request.id}`), { ambulanceId, expectedVersion: 1, ambulanceExpectedVersion: fleetRow.version })));
      assert.equal(competing.filter((result) => result.status === 'fulfilled').length, 1, 'only one concurrent request can claim a vehicle version');
      assert.equal(competing.filter((result) => result.status === 'rejected' && result.reason.statusCode === 409).length, 1);
      const activeDispatchCount = await client.query(`SELECT count(*)::int AS count FROM hms.ambulance_dispatches WHERE ambulance_id=$1 AND status IN ('assigned','dispatched')`, [ambulanceId]);
      assert.equal(activeDispatchCount.rows[0].count, 1, 'partial unique index keeps a single active dispatch per vehicle');

      const linkedRequest = await ambulance.createRequest(scope, key('linked-request'), { facilityId: facility, patientTransferId: transfer, reason: 'Shared transfer workflow' });
      const linkedRequestData = await ambulance.getRequest(org, linkedRequest.id);
      assert.equal(linkedRequestData.patientTransferId, transfer);
      assert.equal(linkedRequestData.requestedBy, userId, 'request attribution is derived from the authenticated actor');
      fleetRow = await ambulance.getAmbulance(org, secondAmbulance.id);
      const crew2 = await ambulance.assignCrew(scope, secondAmbulance.id, facility, key('crew-second'), { expectedVersion: fleetRow.version, staffId, role: 'Driver', isLead: true });
      const currentSecond = await ambulance.getAmbulance(org, secondAmbulance.id);
      const dispatch = await ambulance.dispatchRequest(scope, linkedRequest.id, facility, key('linked-dispatch'), { ambulanceId: secondAmbulance.id, expectedVersion: 1, ambulanceExpectedVersion: currentSecond.version });
      assert.equal(dispatch.resourceType, 'ambulance_dispatch');
      let trip = await ambulance.getTrip(org, dispatch.relatedId);
      const precheckFailure = await ambulance.recordCheck(scope, secondAmbulance.id, facility, key('failed-check'), { expectedVersion: currentSecond.version + 1, checkType: 'pre_departure', passed: false, problemsFound: 'Synthetic tire failure' });
      assert.equal(precheckFailure.status, 'failed');
      const retainedDispatchVehicle = await ambulance.getAmbulance(org, secondAmbulance.id);
      assert.equal(retainedDispatchVehicle.status, 'dispatched', 'failed check does not conflict with the active dispatch state');
      await assert.rejects(ambulance.updateTrip(scope, trip.id, facility, key('unsafe-start'), { action: 'start', expectedVersion: trip.version }), (error) => error.statusCode === 409 && /failed/i.test(error.message), 'failed latest check blocks trip departure');
      const passingCheck = await ambulance.recordCheck(scope, secondAmbulance.id, facility, key('passing-check'), { expectedVersion: retainedDispatchVehicle.version, checkType: 'pre_departure', passed: true, overallStatus: 'passed' });
      assert.equal(passingCheck.version, precheckFailure.version + 1);

      const tripActions = ['start', 'arrive_pickup', 'load_patient', 'depart_pickup', 'arrive_destination'];
      const startReplay = { key: null, body: null };
      for (const action of tripActions) {
        trip = await ambulance.getTrip(org, trip.id);
        if (action === 'depart_pickup') {
          await assert.rejects(ambulance.updateTrip(scope, trip.id, facility, key('shared-transfer-not-departed'), { action, expectedVersion: trip.version }), (error) => error.statusCode === 409);
          const stillAccepted = await client.query('SELECT status FROM hms.patient_transfers WHERE id=$1', [transfer]);
          assert.equal(stillAccepted.rows[0].status, 'accepted', 'Ambulance does not write a shared transfer state owned by its workflow');
          await advanceSharedTransferFixture('departed');
        }
        if (action === 'arrive_destination') await advanceSharedTransferFixture('arrived');
        const actionKey = key(`trip-${action}`);
        const actionBody = { action, expectedVersion: trip.version };
        const result = await ambulance.updateTrip(scope, trip.id, facility, actionKey, actionBody);
        assert.equal(result.version, trip.version + 1);
        if (action === 'start') {
          await assert.rejects(ambulance.updateTrip(scope, trip.id, facility, key('stale-trip-version'), { action: 'arrive_pickup', expectedVersion: trip.version }), (error) => error.statusCode === 409, 'stale trip versions are rejected before lifecycle processing');
          startReplay.key = actionKey;
          startReplay.body = actionBody;
          const failedDuringTrip = await ambulance.recordCheck(scope, secondAmbulance.id, facility, key('active-trip-failed-check'), { expectedVersion: passingCheck.version, checkType: 'in_service', passed: false, problemsFound: 'Synthetic in-service equipment issue' });
          assert.equal(failedDuringTrip.status, 'failed');
          assert.equal((await ambulance.getAmbulance(org, secondAmbulance.id)).status, 'dispatched', 'a failed in-service check does not overwrite the active-dispatch status');
        }
      }
      const sharedAfterArrival = await client.query('SELECT status FROM hms.patient_transfers WHERE id=$1', [transfer]);
      assert.equal(sharedAfterArrival.rows[0].status, 'arrived');
      trip = await ambulance.getTrip(org, trip.id);
      const handover = await ambulance.createHandover(scope, trip.id, facility, key('handover'), { expectedTripVersion: trip.version, receivingDepartmentId: receiveDepartment, clinicalSummary: 'Synthetic arrival handover', pendingActions: 'None' });
      const handoverRows = await ambulance.listHandovers(auth, trip.id);
      assert.equal(handoverRows[0].id, handover.id);
      assert.equal(handoverRows[0].handedOverBy, staffId, 'handover actor is server-derived');
      await assert.rejects(ambulance.acknowledgeHandover(scope, id(), handover.id, facility, key('wrong-parent-handover'), { expectedVersion: 1 }), (error) => error.statusCode === 404, 'nested handover acknowledgement requires the supplied trip to match');
      process.env.AMBULANCE_REQUIRE_RECEIVER_ACK_FOR_COMPLETION = 'true';
      const arrivedTrip = await ambulance.getTrip(org, trip.id);
      await assert.rejects(ambulance.updateTrip(scope, trip.id, facility, key('complete-before-ack'), { action: 'complete', expectedVersion: arrivedTrip.version }), (error) => error.statusCode === 409);
      const ack = await ambulance.acknowledgeHandover(scope, trip.id, handover.id, facility, key('handover-ack'), { expectedVersion: 1 });
      assert.equal(ack.version, 2);
      const acknowledgedHandover = (await ambulance.listHandovers(auth, trip.id))[0];
      assert.equal(acknowledgedHandover.receivedBy, staffId, 'receiver acknowledgement actor is server-derived');
      await advanceSharedTransferFixture('completed');
      const completed = await ambulance.updateTrip(scope, trip.id, facility, key('trip-complete'), { action: 'complete', expectedVersion: arrivedTrip.version });
      assert.equal(completed.status, 'completed');
      const sharedComplete = await client.query('SELECT status FROM hms.patient_transfers WHERE id=$1', [transfer]);
      assert.equal(sharedComplete.rows[0].status, 'completed');
      const released = await ambulance.getAmbulance(org, secondAmbulance.id);
      assert.equal(released.status, 'maintenance', 'an active-trip failure is applied after dispatch resources are released');
      const completedStartReplay = await ambulance.updateTrip(scope, trip.id, facility, startReplay.key, startReplay.body);
      assert.equal(completedStartReplay.status, 'en_route', 'a completed idempotent response replays after the trip has progressed');
      assert.equal(completedStartReplay.version, 2);

      const audit = await client.query(`SELECT user_id,organization_id,entity_type,entity_id,action FROM hms.audit_logs WHERE organization_id=$1 AND entity_id=ANY($2::uuid[]) ORDER BY occurred_at`, [org, [ambulanceId, crew.id, dispatch.id, trip.id, handover.id, transfer]]);
      assert.ok(audit.rows.length >= 7, 'ambulance service mutations write audit events while the shared transfer remains owned by its existing workflow');
      assert.ok(audit.rows.every((row) => row.user_id === userId && row.organization_id === org), 'audit actor and organization come from the authenticated server scope');
      assert.ok(audit.rows.some((row) => row.entity_type === 'ambulance_handover' && row.entity_id === handover.id));
      const isolated = await ambulance.searchAmbulances({ organizationId: otherOrg }, new URLSearchParams({ facilityId: facility, limit: '25', offset: '0' }));
      assert.equal(isolated.data.length, 0, 'another organization cannot list this facility fleet');
      const secondCrew = (await ambulance.listCrew(auth, secondAmbulance.id)).find((row) => row.id === crew2.id);
      await ambulance.endCrewAssignment(scope, secondCrew.id, facility, key('crew-end'), { expectedVersion: secondCrew.version, ambulanceExpectedVersion: released.version });
      return { successfulConcurrentDispatches: 1, tripStatus: completed.status, transferStatus: sharedComplete.rows[0].status, auditRows: audit.rowCount };
    } finally {
      if (priorAckPolicy === undefined) delete process.env.AMBULANCE_REQUIRE_RECEIVER_ACK_FOR_COMPLETION;
      else process.env.AMBULANCE_REQUIRE_RECEIVER_ACK_FOR_COMPLETION = priorAckPolicy;
      await pool.end();
    }
  }});
  assert.equal(replay.cleaned, true);
  assert.equal(replay.result.successfulConcurrentDispatches, 1);
  assert.equal(replay.result.tripStatus, 'completed');
  assert.equal(replay.result.transferStatus, 'completed');
});
