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

async function rejectsInSavepoint(client, sql, params = [], codes = ['23503', '23514', '23505', '55000']) {
  await client.query('SAVEPOINT expected_failure');
  let failure;
  try { await client.query(sql, params); } catch (error) { failure = error; }
  await client.query('ROLLBACK TO SAVEPOINT expected_failure');
  await client.query('RELEASE SAVEPOINT expected_failure');
  assert.ok(failure, 'expected the database to reject this operation');
  assert.ok(codes.includes(failure.code), `unexpected PostgreSQL error code: ${failure.code}: ${failure.message}`);
}

test('ICU workflow mutations and tenant/history guards (disposable PostgreSQL, all data rolled back)', {
  skip: !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const discovery = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const artifact = await readFile(new URL(`../${discovery.manifest.baseline.schemaArtifact}`, import.meta.url));
  const replay = await withDisposablePostgres({ action: async ({ client, target, runId }) => {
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

    const identity = await client.query(`SELECT current_database() AS db,inet_server_port() AS port,inet_server_addr()::text AS address`);
    assert.equal(identity.rows[0].db, target.database);
    assert.equal(identity.rows[0].port, 5433);
    assert.ok(identity.rows[0].address === '127.0.0.1' || identity.rows[0].address === '127.0.0.1/32');
    const feature = await client.query(`SELECT count(*)::int AS count FROM information_schema.columns WHERE table_schema='hms' AND table_name='icu_stays' AND column_name='version'`);
    assert.equal(feature.rows[0].count, 1, 'ICU integrity migration is installed on the disposable test database');

    await client.query('BEGIN');
    let inTransaction = true;
    try {
    const orgA=id(), orgB=id(), facilityA=id(), facilityB=id(), patientA=id(), patientB=id();
    const userA=id(), userB=id(), authA=id(), authB=id(), staffA=id(), staffB=id();
    const encounterA=id(), encounterB=id(), admissionA=id(), admissionB=id();
    const unitA=id(), unitB=id(), wardA=id(), wardB=id(), physicalA=id(), physicalA2=id(), physicalB=id();
    const bedA=id(), bedA2=id(), bedB=id(), stayA=id(), stayB=id(), cancelStay=id(), awaitingStay=id();
    const ventilator=id(), badRequestId=id(), goodRequestId=id(), staffAssignmentId=id();

    await client.query(`INSERT INTO hms.organizations(id,name) VALUES ($1,$2),($3,$4)`, [orgA,`ICU synthetic ${orgA}`,orgB,`ICU synthetic ${orgB}`]);
    await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name) VALUES ($1,$2,$3,'ICU A'),($4,$5,$6,'ICU B')`, [facilityA,orgA,`ICU-${facilityA.slice(0,8)}`,facilityB,orgB,`ICU-${facilityB.slice(0,8)}`]);
    await client.query(`INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name) VALUES ($1,$2,$3,'Patient A'),($4,$5,$6,'Patient B')`, [patientA,orgA,`ICU-${patientA}`,patientB,orgB,`ICU-${patientB}`]);
    await client.query(`INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES ($1,$2,$3,'active'),($4,$5,$6,'active')`, [userA,authA,`icu-${userA.slice(0,8)}`,userB,authB,`icu-${userB.slice(0,8)}`]);
    await client.query(`INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,employment_status) VALUES ($1,$2,$3,$4,'Actor A','active'),($5,$6,$7,$8,'Actor B','active')`, [staffA,orgA,userA,`ICU-${staffA.slice(0,8)}`,staffB,orgB,userB,`ICU-${staffB.slice(0,8)}`]);
    await client.query(`INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status) VALUES ($1,$2,$3,$4,'inpatient','in_progress'),($5,$6,$7,$8,'inpatient','in_progress')`, [encounterA,facilityA,patientA,`ICU-${encounterA}`,encounterB,facilityB,patientB,`ICU-${encounterB}`]);
    await client.query(`INSERT INTO hms.admissions(id,encounter_id,patient_id,admission_number,admitted_by_staff_id,admitted_at,status,metadata) VALUES ($1,$2,$3,$4,$5,now(),'admitted','{}'::jsonb),($6,$7,$8,$9,$10,now(),'admitted','{}'::jsonb)`, [admissionA,encounterA,patientA,`ICU-${admissionA}`,staffA,admissionB,encounterB,patientB,`ICU-${admissionB}`,staffB]);
    await client.query(`INSERT INTO hms.icu_units(id,facility_id,code,name,capacity,is_active) VALUES ($1,$2,$3,'Unit A',4,true),($4,$5,$6,'Unit B',4,true)`, [unitA,facilityA,`U-${unitA.slice(0,8)}`,unitB,facilityB,`U-${unitB.slice(0,8)}`]);
    await client.query(`INSERT INTO hms.wards(id,facility_id,code,name,ward_type) VALUES ($1,$2,$3,'Ward A','icu'),($4,$5,$6,'Ward B','icu')`, [wardA,facilityA,`W-${wardA.slice(0,8)}`,wardB,facilityB,`W-${wardB.slice(0,8)}`]);
    await client.query(`INSERT INTO hms.beds(id,ward_id,bed_number,bed_type,operational_status,active) VALUES ($1,$2,$3,'icu','available',true),($4,$5,$6,'icu','available',true),($7,$8,$9,'icu','available',true)`, [physicalA,wardA,`A-${physicalA.slice(0,6)}`,physicalA2,wardA,`A-${physicalA2.slice(0,6)}`,physicalB,wardB,`B-${physicalB.slice(0,6)}`]);
    await client.query(`INSERT INTO hms.icu_beds(id,icu_unit_id,bed_id,bed_number,status,is_active) VALUES ($1,$2,$3,$4,'available',true),($5,$6,$7,$8,'available',true),($9,$10,$11,$12,'available',true)`, [bedA,unitA,physicalA,`A-${bedA.slice(0,6)}`,bedA2,unitA,physicalA2,`A-${bedA2.slice(0,6)}`,bedB,unitB,physicalB,`B-${bedB.slice(0,6)}`]);
    await client.query(`INSERT INTO hms.icu_stays(id,facility_id,patient_id,encounter_id,admission_id,icu_unit_id,stay_number,admission_datetime,status,version,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,now(),'planned',1,$8),($9,$10,$11,$12,$13,$14,$15,now(),'planned',1,$16),($17,$2,$3,$4,$5,$6,$18,now(),'planned',1,$8)`, [stayA,facilityA,patientA,encounterA,admissionA,unitA,`A-${stayA}`,userA,stayB,facilityB,patientB,encounterB,admissionB,unitB,`B-${stayB}`,userB,cancelStay,`C-${cancelStay}`]);
    await client.query(`INSERT INTO hms.icu_stays(id,facility_id,patient_id,encounter_id,icu_unit_id,stay_number,admission_datetime,status,version,created_by) VALUES ($1,$2,$3,$4,$5,$6,now(),'planned',1,$7)`, [awaitingStay,facilityA,patientA,encounterA,unitA,`P-${awaitingStay}`,userA]);

    const plannedWithoutAdmission = await client.query(`SELECT status,version,admission_id FROM hms.icu_stays WHERE id=$1`, [awaitingStay]);
    assert.deepEqual(plannedWithoutAdmission.rows[0], { status: 'planned', version: 1, admission_id: null });
    await client.query(`UPDATE hms.icu_stays SET status='awaiting_admission',version=version+1 WHERE id=$1`, [awaitingStay]);
    const awaitingWithoutAdmission = await client.query(`SELECT status,version,admission_id FROM hms.icu_stays WHERE id=$1`, [awaitingStay]);
    assert.deepEqual(awaitingWithoutAdmission.rows[0], { status: 'awaiting_admission', version: 2, admission_id: null });
    await rejectsInSavepoint(client, `UPDATE hms.icu_stays SET status='active',version=version+1 WHERE id=$1`, [awaitingStay]);

    await rejectsInSavepoint(client, `INSERT INTO hms.icu_stays(facility_id,patient_id,encounter_id,admission_id,icu_unit_id,stay_number,admission_datetime,status,version,created_by) VALUES ($1,$2,$3,$4,$5,$6,now(),'planned',1,$7)`, [facilityA,patientB,encounterB,admissionB,unitA,`bad-${id()}`,userA]);
    await rejectsInSavepoint(client, `UPDATE hms.icu_stays SET status='discharged',discharge_datetime=now(),discharge_reason='test',discharge_destination='home',version=version+1 WHERE id=$1`, [stayA]);
    await rejectsInSavepoint(client, `INSERT INTO hms.icu_bed_assignments(icu_stay_id,icu_bed_id,assigned_by) VALUES ($1,$2,$3)`, [stayA,bedB,userA]);
    await rejectsInSavepoint(client, `INSERT INTO hms.icu_monitoring_records(icu_stay_id,patient_id,recorded_by,heart_rate) VALUES ($1,$2,$3,80)`, [stayA,patientB,staffA]);
    await rejectsInSavepoint(client, `INSERT INTO hms.icu_assessments(icu_stay_id,patient_id,assessed_by,assessment_datetime,assessment_status,finalized_at,finalized_by) VALUES ($1,$2,$3,now(),'draft',now(),$4)`, [stayA,patientA,staffB,staffB]);

    await client.query(`UPDATE hms.icu_stays SET status='awaiting_admission',version=version+1 WHERE id=$1`, [stayA]);
    await client.query(`UPDATE hms.icu_stays SET status='admitted',version=version+1 WHERE id=$1`, [stayA]);
    await client.query(`UPDATE hms.icu_stays SET status='active',version=version+1 WHERE id=$1`, [stayA]);
    const assignmentOne=id(), assignmentTwo=id();
    await client.query(`INSERT INTO hms.icu_bed_assignments(id,icu_stay_id,icu_bed_id,assigned_by,reason) VALUES ($1,$2,$3,$4,'initial')`, [assignmentOne,stayA,bedA,userA]);
    await client.query(`UPDATE hms.icu_stays SET icu_bed_id=$2,version=version+1 WHERE id=$1`, [stayA,bedA]);
    await client.query(`UPDATE hms.icu_bed_assignments SET released_at=now(),released_by=$2 WHERE id=$1`, [assignmentOne,userA]);
    await client.query(`INSERT INTO hms.icu_bed_assignments(id,icu_stay_id,icu_bed_id,assigned_by,reason) VALUES ($1,$2,$3,$4,'transfer')`, [assignmentTwo,stayA,bedA2,userA]);
    await client.query(`UPDATE hms.icu_stays SET icu_bed_id=$2,version=version+1 WHERE id=$1`, [stayA,bedA2]);
    await rejectsInSavepoint(client, `INSERT INTO hms.icu_bed_assignments(icu_stay_id,icu_bed_id,assigned_by) VALUES ($1,$2,$3)`, [stayA,bedA2,userA]);

    const monitoringId=id();
    await client.query(`INSERT INTO hms.icu_monitoring_records(id,icu_stay_id,patient_id,recorded_at,recorded_by,heart_rate) VALUES ($1,$2,$3,now(),$4,88)`, [monitoringId,stayA,patientA,staffA]);
    await client.query(`INSERT INTO hms.icu_monitoring_records(icu_stay_id,patient_id,recorded_at,recorded_by,heart_rate,supersedes_id,correction_reason) VALUES ($1,$2,now(),$3,89,$4,'corrected monitor entry')`, [stayA,patientA,staffA,monitoringId]);
    await rejectsInSavepoint(client, `UPDATE hms.icu_monitoring_records SET heart_rate=90 WHERE id=$1`, [monitoringId]);

    const assessmentId=id();
    await client.query(`INSERT INTO hms.icu_assessments(id,icu_stay_id,patient_id,assessment_datetime,assessment_type,assessed_by,assessment_summary) VALUES ($1,$2,$3,now(),'initial',$4,'stable')`, [assessmentId,stayA,patientA,staffA]);
    await client.query(`UPDATE hms.icu_assessments SET assessment_summary='draft update',clinical_plan='continue support',assessment_type='follow-up' WHERE id=$1 AND icu_stay_id=$2 AND assessment_status='draft'`, [assessmentId,stayA]);
    const updatedDraft = await client.query(`SELECT assessment_summary,clinical_plan,assessment_type,assessment_status FROM hms.icu_assessments WHERE id=$1`, [assessmentId]);
    assert.deepEqual(updatedDraft.rows[0], { assessment_summary: 'draft update', clinical_plan: 'continue support', assessment_type: 'follow-up', assessment_status: 'draft' });
    const wrongStayUpdate = await client.query(`UPDATE hms.icu_assessments SET assessment_summary='cross-stay write' WHERE id=$1 AND icu_stay_id=$2 AND assessment_status='draft' RETURNING id`, [assessmentId,stayB]);
    assert.equal(wrongStayUpdate.rowCount, 0, 'an assessment cannot be updated through another ICU stay');
    const afterWrongStayUpdate = await client.query(`SELECT assessment_summary FROM hms.icu_assessments WHERE id=$1`, [assessmentId]);
    assert.equal(afterWrongStayUpdate.rows[0].assessment_summary, 'draft update');
    await client.query(`UPDATE hms.icu_assessments SET assessment_status='finalized',finalized_at=now(),finalized_by=$2 WHERE id=$1`, [assessmentId,staffA]);
    await rejectsInSavepoint(client, `UPDATE hms.icu_assessments SET assessment_summary='silently changed' WHERE id=$1`, [assessmentId]);
    await client.query(`INSERT INTO hms.icu_assessments(icu_stay_id,patient_id,assessment_datetime,assessment_type,assessed_by,assessment_status,supersedes_id,correction_reason) VALUES ($1,$2,now(),'correction',$3,'draft',$4,'corrected assessment')`, [stayA,patientA,staffA,assessmentId]);

    const fluidId=id();
    await client.query(`INSERT INTO hms.icu_fluid_records(id,icu_stay_id,patient_id,record_datetime,record_type,amount,unit,recorded_by) VALUES ($1,$2,$3,now(),'output',250,'ml',$4)`, [fluidId,stayA,patientA,staffA]);
    await client.query(`INSERT INTO hms.icu_fluid_records(icu_stay_id,patient_id,record_datetime,record_type,amount,unit,recorded_by,supersedes_id,correction_reason) VALUES ($1,$2,now(),'output',200,'ml',$3,$4,'corrected fluid value')`, [stayA,patientA,staffA,fluidId]);
    await rejectsInSavepoint(client, `DELETE FROM hms.icu_fluid_records WHERE id=$1`, [fluidId]);

    const roundId=id(), eventId=id(), handoverId=id(), summaryId=id();
    await client.query(`INSERT INTO hms.icu_rounds(id,icu_stay_id,patient_id,round_datetime,lead_staff_id,clinical_summary) VALUES ($1,$2,$3,now(),$4,'round note')`, [roundId,stayA,patientA,staffA]);
    await rejectsInSavepoint(client, `UPDATE hms.icu_rounds SET clinical_summary='edited' WHERE id=$1`, [roundId]);
    await client.query(`INSERT INTO hms.icu_clinical_events(id,icu_stay_id,patient_id,event_datetime,event_type,staff_id) VALUES ($1,$2,$3,now(),'event',$4)`, [eventId,stayA,patientA,staffA]);
    await rejectsInSavepoint(client, `UPDATE hms.icu_clinical_events SET event_type='edited' WHERE id=$1`, [eventId]);
    await client.query(`INSERT INTO hms.icu_handovers(id,icu_stay_id,patient_id,handover_datetime,from_staff_id,to_staff_id,clinical_summary) VALUES ($1,$2,$3,now(),$4,$4,'handover')`, [handoverId,stayA,patientA,staffA]);
    await client.query(`UPDATE hms.icu_handovers SET acknowledged_at=now(),acknowledged_by_staff_id=$2 WHERE id=$1`, [handoverId,staffA]);
    const acknowledgedHandover = await client.query(`SELECT acknowledged_at,acknowledged_by_staff_id,clinical_summary FROM hms.icu_handovers WHERE id=$1`, [handoverId]);
    assert.equal(acknowledgedHandover.rows[0].acknowledged_by_staff_id, staffA);
    assert.equal(acknowledgedHandover.rows[0].clinical_summary, 'handover');
    await rejectsInSavepoint(client, `UPDATE hms.icu_handovers SET acknowledged_at=now(),acknowledged_by_staff_id=$2 WHERE id=$1`, [handoverId,staffA]);
    await rejectsInSavepoint(client, `UPDATE hms.icu_handovers SET clinical_summary='edited' WHERE id=$1`, [handoverId]);
    await client.query(`INSERT INTO hms.icu_discharge_summaries(id,icu_stay_id,patient_id,summary_datetime,prepared_by,admission_summary,destination) VALUES ($1,$2,$3,now(),$4,'course','home')`, [summaryId,stayA,patientA,staffA]);
    await rejectsInSavepoint(client, `UPDATE hms.icu_discharge_summaries SET admission_summary='edited' WHERE id=$1`, [summaryId]);

    await client.query(`INSERT INTO hms.ventilators(id,facility_id,equipment_code,status) VALUES ($1,$2,$3,'available')`, [ventilator,facilityA,`V-${ventilator.slice(0,8)}`]);
    const ventilatorAssignment=id();
    await client.query(`INSERT INTO hms.ventilator_assignments(id,ventilator_id,icu_stay_id,patient_id,assigned_by,reason,notes) VALUES ($1,$2,$3,$4,$5,'respiratory support','initial device note')`, [ventilatorAssignment,ventilator,stayA,patientA,staffA]);
    await rejectsInSavepoint(client, `INSERT INTO hms.ventilator_assignments(ventilator_id,icu_stay_id,patient_id,assigned_by,reason) VALUES ($1,$2,$3,$4,'duplicate active assignment')`, [ventilator,stayA,patientA,staffA], ['23505']);
    await client.query(`UPDATE hms.ventilators SET current_icu_bed_id=$2 WHERE id=$1`, [ventilator,bedA2]);
    await rejectsInSavepoint(client, `INSERT INTO hms.ventilator_assignments(ventilator_id,icu_stay_id,patient_id,assigned_by,reason) VALUES ($1,$2,$3,$4,'cross-tenant')`, [ventilator,stayB,patientB,staffB]);
    const settingId=id();
    await client.query(`INSERT INTO hms.ventilator_settings(id,ventilator_assignment_id,recorded_at,recorded_by,mode,fio2) VALUES ($1,$2,now(),$3,'assist-control',0.4)`, [settingId,ventilatorAssignment,staffA]);
    await client.query(`INSERT INTO hms.ventilator_settings(ventilator_assignment_id,recorded_at,recorded_by,mode,fio2,supersedes_id,correction_reason) VALUES ($1,now(),$2,'assist-control',0.45,$3,'corrected setting')`, [ventilatorAssignment,staffA,settingId]);
    await rejectsInSavepoint(client, `UPDATE hms.ventilator_settings SET fio2=0.5 WHERE id=$1`, [settingId]);
    const ventEventId=id();
    await client.query(`INSERT INTO hms.ventilator_events(id,ventilator_assignment_id,event_datetime,event_type,staff_id) VALUES ($1,$2,now(),'alarm',$3)`, [ventEventId,ventilatorAssignment,staffA]);
    await client.query(`INSERT INTO hms.ventilator_events(ventilator_assignment_id,event_datetime,event_type,staff_id,supersedes_id,correction_reason) VALUES ($1,now(),'alarm',$2,$3,'corrected event')`, [ventilatorAssignment,staffA,ventEventId]);
    await rejectsInSavepoint(client, `UPDATE hms.ventilator_events SET event_type='edited' WHERE id=$1`, [ventEventId]);
    await client.query(`UPDATE hms.ventilator_assignments SET released_at=now(),released_by=$2,notes=concat_ws(E'\\n',NULLIF(notes,''),'Release reason: device returned') WHERE id=$1`, [ventilatorAssignment,staffA]);
    const releasedVentilatorAssignment = await client.query(`SELECT released_by,notes FROM hms.ventilator_assignments WHERE id=$1`, [ventilatorAssignment]);
    assert.equal(releasedVentilatorAssignment.rows[0].released_by, staffA);
    assert.equal(releasedVentilatorAssignment.rows[0].notes, 'initial device note\nRelease reason: device returned');
    await client.query(`UPDATE hms.ventilators SET current_icu_bed_id=NULL,status='available' WHERE id=$1`, [ventilator]);

    await client.query(`INSERT INTO hms.icu_stay_staff_assignments(id,icu_stay_id,staff_id,role,assigned_by_user_id,assigned_by_staff_id,reason) VALUES ($1,$2,$3,'primary nurse',$4,$3,'care team')`, [staffAssignmentId,stayA,staffA,userA]);
    await rejectsInSavepoint(client, `INSERT INTO hms.icu_stay_staff_assignments(icu_stay_id,staff_id,role,assigned_by_user_id,assigned_by_staff_id,reason) VALUES ($1,$2,'role',$3,$4,'cross tenant')`, [stayA,staffB,userA,staffB]);
    await client.query(`UPDATE hms.icu_stay_staff_assignments SET ends_at=now() WHERE id=$1`, [staffAssignmentId]);
    await rejectsInSavepoint(client, `UPDATE hms.icu_stay_staff_assignments SET reason='second close' WHERE id=$1`, [staffAssignmentId]);

    await client.query(`INSERT INTO hms.icu_action_requests(id,organization_id,actor_user_id,operation,idempotency_key,request_hash) VALUES ($1,$2,$3,'stay.activate',$4,repeat('a',64))`, [goodRequestId,orgA,userA,`key-${goodRequestId}`]);
    await client.query(`UPDATE hms.icu_action_requests SET status='completed',outcome=$2::jsonb,resource_type='icu_stay',resource_id=$3,completed_at=now() WHERE id=$1`, [goodRequestId,JSON.stringify({id:stayA,status:'active'}),stayA]);
    await rejectsInSavepoint(client, `UPDATE hms.icu_action_requests SET outcome='{}'::jsonb WHERE id=$1`, [goodRequestId]);
    await rejectsInSavepoint(client, `INSERT INTO hms.icu_action_requests(id,organization_id,actor_user_id,operation,idempotency_key,request_hash) VALUES ($1,$2,$3,'stay.activate',$4,repeat('b',64))`, [badRequestId,orgA,userA,`key-${goodRequestId}`]);
    await rejectsInSavepoint(client, `INSERT INTO hms.icu_action_requests(organization_id,actor_user_id,operation,idempotency_key,request_hash) VALUES ($1,$2,'stay.cancel',$3,repeat('c',64))`, [orgA,userB,`tenant-${badRequestId}`]);

    await client.query(`UPDATE hms.icu_bed_assignments SET released_at=now(),released_by=$2 WHERE id=$1`, [assignmentTwo,userA]);
    await client.query(`UPDATE hms.icu_beds SET status='available' WHERE id=$1`, [bedA2]);
    await client.query(`UPDATE hms.icu_stays SET icu_bed_id=NULL,version=version+1 WHERE id=$1`, [stayA]);
    await client.query(`UPDATE hms.icu_stays SET status='discharge_pending',version=version+1 WHERE id=$1`, [stayA]);
    await client.query(`UPDATE hms.icu_stays SET status='discharged',discharge_datetime=now(),discharge_reason='completed treatment',discharge_destination='home',version=version+1 WHERE id=$1`, [stayA]);
    await rejectsInSavepoint(client, `UPDATE hms.icu_stays SET status='active',version=version+1 WHERE id=$1`, [stayA]);
    await client.query(`UPDATE hms.icu_stays SET status='cancelled',cancellation_reason='duplicate request',version=version+1 WHERE id=$1`, [cancelStay]);
    await client.query('SET CONSTRAINTS ALL IMMEDIATE');
    } finally {
      if (inTransaction) {
        await client.query('ROLLBACK');
        inTransaction = false;
      }
    }
    return { database: identity.rows[0].db, port: identity.rows[0].port, address: identity.rows[0].address };
  } });

  assert.equal(replay.cleaned, true, 'the helper removed the ownership-marked disposable database');
  assert.equal(replay.host, '127.0.0.1');
  assert.equal(replay.port, 5433);
  assert.equal(replay.result.database, replay.database);
  assert.equal(replay.result.port, replay.port);
  assert.ok(replay.result.address === '127.0.0.1' || replay.result.address === '127.0.0.1/32');
});
