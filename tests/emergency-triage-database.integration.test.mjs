import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  applyMigrations,
  discoverCleanInstallSeeds,
  discoverMigrations,
  readBaseline,
  recordCleanInstallBaseline,
} from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

const id = () => randomUUID();

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) {
    throw new Error('Unsupported psql directive in approved schema artifact.');
  }
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

async function rejectsInSavepoint(client, sql, params = [], acceptedCodes = ['23503', '23514', '23505', '55000']) {
  await client.query('SAVEPOINT expected_failure');
  let failure;
  try { await client.query(sql, params); } catch (error) { failure = error; }
  await client.query('ROLLBACK TO SAVEPOINT expected_failure');
  await client.query('RELEASE SAVEPOINT expected_failure');
  assert.ok(failure, 'expected the database to reject this operation');
  assert.ok(acceptedCodes.includes(failure.code), `unexpected PostgreSQL error code: ${failure.code}: ${failure.message}`);
}

test('Emergency/Triage disposable database invariants (synthetic rows; transaction always rolled back)', {
  skip: !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const discovery = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const artifact = await readFile(new URL(`../${discovery.manifest.baseline.schemaArtifact}`, import.meta.url));
  const replay = await withDisposablePostgres({ action: async ({ client, target, runId, adminIdentity }) => {
    await client.query('BEGIN');
    try {
      await client.query(stripPgDumpClientDirectives(artifact.toString('utf8')));
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    }
    await recordCleanInstallBaseline({ client, baselineInfo, target, cleanInstallSeeds: discovery.seeds, provisionerRunId: runId });
    await applyMigrations({ client, baselineInfo, migrations, cleanInstallSeeds: discovery.seeds, targetProjectRef: 'local-test' });

    const identity = await client.query(`
      SELECT current_database() AS db, current_user AS usr, inet_server_port() AS port,
             current_setting('server_version_num')::integer AS version_num,
             inet_server_addr()::text AS server_addr
    `);
    const server = identity.rows[0];
    assert.equal(server.db, target.database);
    assert.equal(server.usr, adminIdentity.user);
    assert.equal(server.port, 5433);
    assert.ok(server.version_num >= 170000 && server.version_num < 180000);
    assert.ok(server.server_addr === '127.0.0.1' || server.server_addr === '127.0.0.1/32');

    await client.query('BEGIN');
    let transactionOpen = true;
    try {
    const orgA = id(); const orgB = id();
    const facilityA = id(); const facilityB = id();
    const patientA = id(); const patientB = id();
    const userA = id(); const staffA = id(); const staffB = id();
    const encounterA = id(); const encounterB = id();
    const authA = id();
    await client.query(`INSERT INTO hms.organizations(id,name) VALUES ($1,'Synthetic Emergency A'),($2,'Synthetic Emergency B')`, [orgA, orgB]);
    await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name) VALUES ($1,$2,$3,'Synthetic A'),($4,$5,$6,'Synthetic B')`, [facilityA,orgA,`ET-${facilityA.slice(0,8)}`,facilityB,orgB,`ET-${facilityB.slice(0,8)}`]);
    await client.query(`INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name) VALUES ($1,$2,$3,'Synthetic A'),($4,$5,$6,'Synthetic B')`, [patientA,orgA,`ET-${patientA}`,patientB,orgB,`ET-${patientB}`]);
    await client.query(`INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES ($1,$2,$3,'active')`, [userA,authA,`et-${userA.slice(0,8)}`]);
    await client.query(`INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,employment_status) VALUES ($1,$2,$3,$4,'Synthetic Actor','active'),($5,$6,NULL,$7,'Synthetic Other','active')`, [staffA,orgA,userA,`ET-${staffA.slice(0,8)}`,staffB,orgB,`ET-${staffB.slice(0,8)}`]);
    await client.query(`INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status) VALUES ($1,$2,$3,$4,'emergency','in_progress'),($5,$6,$7,$8,'emergency','in_progress')`, [encounterA,facilityA,patientA,`ET-${encounterA}`,encounterB,facilityB,patientB,`ET-${encounterB}`]);

    await rejectsInSavepoint(client, `INSERT INTO hms.emergency_events(encounter_id,patient_id,event_type) VALUES ($1,$2,'synthetic')`, [encounterA,patientB]);
    await rejectsInSavepoint(client, `INSERT INTO hms.emergency_events(encounter_id,patient_id,event_type,lead_staff_id) VALUES ($1,$2,'synthetic',$3)`, [encounterA,patientA,staffB]);

    const eventId = id();
    await client.query(`INSERT INTO hms.emergency_events(id,encounter_id,patient_id,event_type,lead_staff_id) VALUES ($1,$2,$3,'synthetic arrival',$4)`, [eventId,encounterA,patientA,staffA]);
    await rejectsInSavepoint(client, `INSERT INTO hms.triage_assessments(patient_id,encounter_id,emergency_event_id,assessed_by_staff_id,assessment_status,assessment_type,revision_sequence,pain_score) VALUES ($1,$2,$3,$4,'draft','initial',1,2)`, [patientB,encounterB,eventId,staffB]);
    await rejectsInSavepoint(client, `INSERT INTO hms.triage_assessments(patient_id,encounter_id,emergency_event_id,assessed_by_staff_id,assessment_status,assessment_type,revision_sequence,pain_score) VALUES ($1,$2,$3,$4,'draft','initial',1,11)`, [patientA,encounterA,eventId,staffA]);
    await rejectsInSavepoint(client, `INSERT INTO hms.triage_assessments(patient_id,encounter_id,emergency_event_id,assessed_by_staff_id,assessment_status,assessment_type,revision_sequence,acuity_level) VALUES ($1,$2,$3,$4,'draft','initial',1,6)`, [patientA,encounterA,eventId,staffA]);

    const triageId = id();
    await client.query(`INSERT INTO hms.triage_assessments(id,patient_id,encounter_id,emergency_event_id,assessed_by_staff_id,assessment_status,assessment_type,revision_sequence,acuity_level,pain_score,arrival_mode_code,consciousness_code,chief_complaint) VALUES ($1,$2,$3,$4,$5,'draft','initial',1,3,4,'walk_in','alert','Synthetic complaint')`, [triageId,patientA,encounterA,eventId,staffA]);
    await client.query(`UPDATE hms.triage_assessments SET assessment_status='finalized',finalized_at=now(),version=version+1 WHERE id=$1`, [triageId]);
    await rejectsInSavepoint(client, `UPDATE hms.triage_assessments SET chief_complaint='changed' WHERE id=$1`, [triageId]);
    await client.query(`INSERT INTO hms.triage_assessment_history(triage_assessment_id,emergency_event_id,patient_id,encounter_id,sequence_number,action_type,new_snapshot,actor_user_id,actor_staff_id) VALUES ($1,$2,$3,$4,1,'draft_created','{}'::jsonb,$5,$6)`, [triageId,eventId,patientA,encounterA,userA,staffA]);
    await rejectsInSavepoint(client, `UPDATE hms.triage_assessment_history SET reason='mutated' WHERE triage_assessment_id=$1`, [triageId], ['55000']);
    await rejectsInSavepoint(client, `DELETE FROM hms.triage_assessments WHERE id=$1`, [triageId], ['23503']);

    await client.query(`UPDATE hms.emergency_events SET workflow_status='triaged',version=version+1 WHERE id=$1`, [eventId]);
    await rejectsInSavepoint(client, `UPDATE hms.emergency_events SET workflow_status='closed',disposition='discharged',closed_at=now() WHERE id=$1`, [eventId]);
    await rejectsInSavepoint(client, `UPDATE hms.emergency_events SET workflow_status='cancelled',cancellation_reason='late cancellation' WHERE id=$1`, [eventId]);
    await client.query(`UPDATE hms.emergency_events SET workflow_status='disposition_pending',requested_disposition='LAMA',disposition_reason='Synthetic informed refusal',version=version+1 WHERE id=$1`, [eventId]);
    await client.query(`UPDATE hms.emergency_events SET workflow_status='closed',requested_disposition=NULL,disposition='LAMA',closed_at=now(),version=version+1 WHERE id=$1`, [eventId]);
    await rejectsInSavepoint(client, `UPDATE hms.emergency_events SET summary='after close' WHERE id=$1`, [eventId]);

    const lwbsId = id();
    await client.query(`INSERT INTO hms.emergency_events(id,encounter_id,patient_id,event_type) VALUES ($1,$2,$3,'synthetic LWBS')`, [lwbsId,encounterA,patientA]);
    await client.query(`UPDATE hms.emergency_events SET workflow_status='disposition_pending',requested_disposition='LWBS',disposition_reason='Synthetic departure before triage' WHERE id=$1`, [lwbsId]);
    await client.query(`UPDATE hms.emergency_events SET workflow_status='closed',requested_disposition=NULL,disposition='LWBS',closed_at=now() WHERE id=$1`, [lwbsId]);

    for (const [disposition, domain] of [['admitted','admissions'],['transferred','transfers'],['discharged','discharges']]) {
      const targetEvent = id(); const actionId = id(); const resourceId = id();
      await client.query(`INSERT INTO hms.emergency_events(id,encounter_id,patient_id,event_type) VALUES ($1,$2,$3,$4)`, [targetEvent,encounterA,patientA,`synthetic ${disposition}`]);
      await client.query(`UPDATE hms.emergency_events SET workflow_status='disposition_pending',requested_disposition=$2 WHERE id=$1`, [targetEvent,disposition]);
      await client.query(`INSERT INTO hms.emergency_action_requests(id,organization_id,encounter_id,emergency_event_id,patient_id,operation,idempotency_key,request_hash,status,destination_domain,destination_resource_id,result_resource_type,result_resource_id,actor_user_id,completed_at) VALUES ($1,$2,$3,$4,$5,'disposition',$6,repeat('a',64),'acknowledged',$7,$8,'emergency_event',$4,$9,now())`, [actionId,orgA,encounterA,targetEvent,patientA,`ET-${actionId}`,domain,resourceId,userA]);
      await client.query(`UPDATE hms.emergency_events SET workflow_status='closed',requested_disposition=NULL,disposition=$2,closed_at=now() WHERE id=$1`, [targetEvent,disposition]);
    }

    const deceasedEvent = id();
    await client.query(`UPDATE hms.patients SET deceased=true,deceased_at=now() WHERE id=$1`, [patientA]);
    await client.query(`INSERT INTO hms.emergency_events(id,encounter_id,patient_id,event_type) VALUES ($1,$2,$3,'synthetic deceased')`, [deceasedEvent,encounterA,patientA]);
    await client.query(`UPDATE hms.emergency_events SET workflow_status='disposition_pending',requested_disposition='deceased' WHERE id=$1`, [deceasedEvent]);
    await client.query(`UPDATE hms.emergency_events SET workflow_status='closed',requested_disposition=NULL,disposition='deceased',closed_at=now() WHERE id=$1`, [deceasedEvent]);

    const cancelId = id();
    await client.query(`INSERT INTO hms.emergency_events(id,encounter_id,patient_id,event_type) VALUES ($1,$2,$3,'synthetic cancellation')`, [cancelId,encounterA,patientA]);
    await client.query(`UPDATE hms.emergency_events SET workflow_status='cancelled',cancellation_reason='Synthetic duplicate registration' WHERE id=$1`, [cancelId]);

    const ledgerId = id();
    await client.query(`INSERT INTO hms.emergency_action_requests(id,organization_id,encounter_id,emergency_event_id,patient_id,operation,idempotency_key,request_hash,actor_user_id) VALUES ($1,$2,$3,$4,$5,'transition',$6,repeat('b',64),$7)`, [ledgerId,orgA,encounterA,eventId,patientA,`ET-${ledgerId}`,userA]);
    await rejectsInSavepoint(client, `INSERT INTO hms.emergency_action_requests(organization_id,encounter_id,emergency_event_id,patient_id,operation,idempotency_key,request_hash,actor_user_id) VALUES ($1,$2,$3,$4,'transition',$5,repeat('c',64),$6)`, [orgA,encounterA,eventId,patientA,`ET-${ledgerId}`,userA], ['23505']);
    } finally {
      if (transactionOpen) {
        await client.query('ROLLBACK');
        transactionOpen = false;
      }
    }
    return { database: server.db, user: server.usr, port: server.port, versionNum: server.version_num, serverAddress: server.server_addr };
  } });

  assert.equal(replay.cleaned, true, 'the helper removed the ownership-marked disposable database');
  assert.equal(replay.host, '127.0.0.1');
  assert.equal(replay.port, 5433);
  assert.equal(replay.result.database, replay.database);
  assert.equal(replay.result.port, replay.port);
  assert.ok(replay.result.versionNum >= 170000 && replay.result.versionNum < 180000);
  assert.ok(replay.result.serverAddress === '127.0.0.1' || replay.result.serverAddress === '127.0.0.1/32');
});
