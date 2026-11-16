import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { fingerprintDatabaseSchema } from '../scripts/hms-schema-fingerprint.mjs';
import {
  applyMigrations,
  discoverCleanInstallSeeds,
  discoverMigrations,
  readBaseline,
  readLedgerState,
  recordCleanInstallBaseline,
  sha256,
  verifyDatabaseIdentity,
} from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skipReason = !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL
  && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created';

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) {
    throw new Error('The approved schema artifact contains an unsupported psql client directive.');
  }
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

function checkViolation(error) {
  return ['23503', '23505', '23514'].includes(error.code);
}

test('20261016 enforces synthetic critical acknowledgement and follow-up constraints on the pinned schema', { skip: skipReason }, async () => {
  const baselineInfo = await readBaseline();
  const seedInfo = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const migration = migrations.find((item) => item.name === '20261016_imaging_critical_follow_up.sql');
  assert.ok(migration, 'the approved forward migration is present');
  const migrationBytes = await readFile(path.join(root, 'database', 'migrations', migration.name));
  assert.equal(sha256(migrationBytes), migration.checksum, 'the executed bytes match migration discovery checksum');
  const actorScopeMigration = migrations.find((item) => item.name === '20261017_imaging_critical_follow_up_actor_scope.sql');
  assert.ok(actorScopeMigration, 'the actor-scope corrective migration is present');
  const actorScopeMigrationBytes = await readFile(path.join(root, 'database', 'migrations', actorScopeMigration.name));
  assert.equal(sha256(actorScopeMigrationBytes), actorScopeMigration.checksum, 'the actor-scope migration bytes match migration discovery checksum');

  const artifactPath = path.resolve(root, seedInfo.manifest.baseline.schemaArtifact);
  const artifactBytes = await readFile(artifactPath);
  assert.equal(sha256(artifactBytes), seedInfo.manifest.baseline.schemaArtifactSha256);
  const schemaSql = stripPgDumpClientDirectives(artifactBytes.toString('utf8'));
  const fixtureIds = Object.fromEntries([
    'orgA', 'orgB', 'userA', 'userB', 'userA2', 'inactiveUserA', 'inactiveStaffUserA',
    'staffA', 'staffB', 'staffA2', 'inactiveUserStaffA', 'inactiveStaffA', 'patientA', 'patientB',
    'facilityA', 'facilityB', 'roleA', 'permissionRead', 'userRoleA', 'reportA', 'reportB',
    'nonCriticalReport', 'cancelledReport', 'actorScopeReport', 'nullableActorReport',
    'legacyNotification', 'legacyAckOne', 'legacyAckTwo',
  ].map((name) => [name, randomUUID()]));

  const replay = await withDisposablePostgres({ action: async ({ client, target, runId }) => {
    const identity = await verifyDatabaseIdentity(client, target);
    assert.equal(identity.database, target.database);
    assert.equal(identity.serverPort, target.port);
    assert.match(identity.serverVersion, /^17\./);
    assert.ok(identity.serverAddress === '127.0.0.1/32' || identity.serverAddress === '::1/128');

    await client.query('BEGIN');
    try { await client.query(schemaSql); await client.query('COMMIT'); }
    catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
    assert.equal(await fingerprintDatabaseSchema(client), baselineInfo.value.baseline.schemaCapture.fingerprintSha256);
    await recordCleanInstallBaseline({
      client,
      baselineInfo,
      target,
      cleanInstallSeeds: seedInfo.seeds,
      provisionerRunId: runId,
    });

    const seeded = await applyMigrations({
      client,
      baselineInfo,
      migrations: [],
      cleanInstallSeeds: seedInfo.seeds,
      targetProjectRef: 'local-test',
    });
    assert.deepEqual(seeded, seedInfo.seeds.map((seed) => seed.name), 'all clean-install prerequisite seeds are recorded before the migration is applied');

    const id = fixtureIds;
    await client.query(`
      INSERT INTO hms.organizations (id,name) VALUES ($1,$2),($3,$4)
    `, [id.orgA,'Synthetic Radiology Org A',id.orgB,'Synthetic Radiology Org B']);
    await client.query(`
      INSERT INTO hms.app_users (id,auth_user_id,username,status) VALUES
        ($1,$1,'synthetic-rad-user-a','active'),
        ($2,$2,'synthetic-rad-user-b','active'),
        ($3,$3,'synthetic-rad-user-a-2','active'),
        ($4,$4,'synthetic-rad-inactive-user','inactive'),
        ($5,$5,'synthetic-rad-user-inactive-staff','active')
    `, [id.userA,id.userB,id.userA2,id.inactiveUserA,id.inactiveStaffUserA]);
    await client.query(`
      INSERT INTO hms.staff (id,organization_id,user_id,first_name,last_name,employment_status) VALUES
        ($1,$2,$3,'Synthetic','Reader A','active'),
        ($4,$5,$6,'Synthetic','Reader B','active'),
        ($7,$2,$8,'Synthetic','Reader A2','active'),
        ($9,$2,$10,'Synthetic','Inactive User Reader','active'),
        ($11,$2,$12,'Synthetic','Inactive Staff Reader','inactive')
    `, [id.staffA,id.orgA,id.userA,id.staffB,id.orgB,id.userB,id.staffA2,id.userA2,id.inactiveUserStaffA,id.inactiveUserA,id.inactiveStaffA,id.inactiveStaffUserA]);
    await client.query(`
      INSERT INTO hms.patients (id,organization_id,medical_record_number,first_name) VALUES
        ($1,$2,'SYN-RAD-MIG-A','Synthetic'),($3,$4,'SYN-RAD-MIG-B','Synthetic')
    `, [id.patientA,id.orgA,id.patientB,id.orgB]);
    await client.query(`
      INSERT INTO hms.facilities (id,organization_id,code,name) VALUES
        ($1,$2,'SYN-RAD-A','Synthetic Radiology Facility A'),($3,$4,'SYN-RAD-B','Synthetic Radiology Facility B')
    `, [id.facilityA,id.orgA,id.facilityB,id.orgB]);
    await client.query(`
      INSERT INTO hms.permissions (id,code,name,module) VALUES ($1,'imaging_reports.read','Read Imaging Reports','imaging')
    `, [id.permissionRead]);
    await client.query(`
      INSERT INTO hms.roles (id,organization_id,code,name,active,is_system_role)
      VALUES ($1,$2,'synthetic_reader','Synthetic Reader',true,false)
    `, [id.roleA,id.orgA]);
    await client.query('INSERT INTO hms.role_permissions (role_id,permission_id) VALUES ($1,$2)', [id.roleA,id.permissionRead]);
    await client.query(`
      INSERT INTO hms.user_roles (id,user_id,role_id,facility_id,active) VALUES ($1,$2,$3,$4,true)
    `, [id.userRoleA,id.userA,id.roleA,id.facilityA]);

    async function createReport({ reportId, orgId, patientId, facilityId, critical, status, suffix }) {
      const requestId = randomUUID(); const orderId = randomUUID(); const studyId = randomUUID();
      await client.query(`INSERT INTO hms.service_requests (id,facility_id,patient_id,request_number,request_type,service_name)
        VALUES ($1,$2,$3,$4,'imaging','Synthetic imaging request')`, [requestId,facilityId,patientId,`SYN-RAD-${suffix}`]);
      await client.query(`INSERT INTO hms.imaging_orders (id,service_request_id,patient_id,organization_id,status)
        VALUES ($1,$2,$3,$4,'ordered')`, [orderId,requestId,patientId,orgId]);
      await client.query(`UPDATE hms.imaging_orders SET status='scheduled',scheduled_at='2040-05-06T10:00:00Z' WHERE id=$1`, [orderId]);
      await client.query(`UPDATE hms.imaging_orders SET status='in_progress' WHERE id=$1`, [orderId]);
      await client.query(`UPDATE hms.imaging_orders SET status='performed',performed_at='2040-05-06T10:30:00Z' WHERE id=$1`, [orderId]);
      await client.query(`INSERT INTO hms.imaging_studies (id,imaging_order_id,patient_id,organization_id,status)
        VALUES ($1,$2,$3,$4,'received')`, [studyId,orderId,patientId,orgId]);
      await client.query(`INSERT INTO hms.imaging_reports
        (id,imaging_order_id,imaging_study_id,patient_id,organization_id,status,is_critical)
        VALUES ($1,$2,$3,$4,$5,'draft',$6)`, [reportId,orderId,studyId,patientId,orgId,critical]);
      await client.query(`UPDATE hms.imaging_studies SET status='in_reporting' WHERE id=$1`, [studyId]);
      await client.query(`UPDATE hms.imaging_reports SET status=$2,issued_at=CASE WHEN $2='preliminary' THEN '2040-05-06T10:45:00Z'::timestamptz ELSE NULL END WHERE id=$1`, [reportId,status]);
    }

    await createReport({ reportId:id.reportA,orgId:id.orgA,patientId:id.patientA,facilityId:id.facilityA,critical:true,status:'preliminary',suffix:'A1' });
    await createReport({ reportId:id.reportB,orgId:id.orgB,patientId:id.patientB,facilityId:id.facilityB,critical:true,status:'preliminary',suffix:'B1' });
    await createReport({ reportId:id.nonCriticalReport,orgId:id.orgA,patientId:id.patientA,facilityId:id.facilityA,critical:false,status:'preliminary',suffix:'A2' });
    await createReport({ reportId:id.cancelledReport,orgId:id.orgA,patientId:id.patientA,facilityId:id.facilityA,critical:true,status:'cancelled',suffix:'A3' });

    await client.query(`INSERT INTO hms.imaging_critical_events
      (id,organization_id,imaging_report_id,event_type,recipient,contact_method,event_note,recorded_by_user_id)
      VALUES
        ($1,$2,$3,'notification_documented','Synthetic duty clinician','phone','Legacy synthetic notification',$4),
        ($5,$2,$3,'acknowledgement_recorded','Legacy synthetic recipient',NULL,'Legacy acknowledgement one',$4),
        ($6,$2,$3,'acknowledgement_recorded','Legacy synthetic recipient',NULL,'Legacy acknowledgement two',$4)`
    , [id.legacyNotification,id.orgA,id.reportA,id.userA,id.legacyAckOne,id.legacyAckTwo]);

    const legacyEventsBefore = (await client.query(`SELECT id,organization_id,imaging_report_id,event_type,recipient,contact_method,event_note,recorded_by_user_id,occurred_at::text AS occurred_at
      FROM hms.imaging_critical_events ORDER BY id`)).rows;
    const rolePermissionsBefore = (await client.query('SELECT role_id,permission_id FROM hms.role_permissions ORDER BY role_id,permission_id')).rows;
    const userRolesBefore = (await client.query('SELECT id,user_id,role_id,facility_id,department_id,active,starts_at,ends_at FROM hms.user_roles ORDER BY id')).rows;
    const auditCountBefore = Number((await client.query('SELECT count(*)::integer AS count FROM hms.audit_logs')).rows[0].count);

    const applied = await applyMigrations({
      client,
      baselineInfo,
      migrations: [migration],
      cleanInstallSeeds: seedInfo.seeds,
      targetProjectRef: 'local-test',
    });
    assert.deepEqual(applied, [migration.name], 'only the requested migration ran after the seed was already recorded');

    const postLedger = await readLedgerState(client,baselineInfo,[migration],'local-test',seedInfo.seeds);
    assert.equal(postLedger.migrationStates.find((row) => row.version === migration.version)?.state,'applied');
    assert.deepEqual(postLedger.rows.filter((row) => row.record_type === 'migration').map((row) => row.migration_name),[migration.name]);

    const legacyEventsAfter = (await client.query(`SELECT id,organization_id,imaging_report_id,event_type,recipient,contact_method,event_note,recorded_by_user_id,occurred_at::text AS occurred_at,notification_event_id
      FROM hms.imaging_critical_events ORDER BY id`)).rows;
    assert.equal(legacyEventsAfter.length,legacyEventsBefore.length);
    assert.deepEqual(legacyEventsAfter.map((row)=>({
      id:row.id,organization_id:row.organization_id,imaging_report_id:row.imaging_report_id,
      event_type:row.event_type,recipient:row.recipient,contact_method:row.contact_method,
      event_note:row.event_note,recorded_by_user_id:row.recorded_by_user_id,occurred_at:row.occurred_at,
    })),legacyEventsBefore);
    assert.ok(legacyEventsAfter.every((row)=>row.notification_event_id===null),'legacy acknowledgement history stays intact and unlinked');
    assert.equal(Number((await client.query('SELECT count(*)::integer AS count FROM hms.audit_logs')).rows[0].count),auditCountBefore);

    const followUps = (await client.query('SELECT organization_id,imaging_report_id,follow_up_status FROM hms.imaging_critical_followups ORDER BY imaging_report_id')).rows;
    assert.deepEqual(followUps.map((row)=>[row.organization_id,row.imaging_report_id,row.follow_up_status]).sort((a,b)=>a[1].localeCompare(b[1])),[
      [id.orgA,id.reportA,'required'],[id.orgB,id.reportB,'required'],
    ].sort((a,b)=>a[1].localeCompare(b[1])),'backfill creates rows only for active critical reports');

    const followUpPermission = await client.query("SELECT p.id,p.name,p.module FROM hms.permissions p WHERE p.code='imaging_reports.follow_up'");
    assert.equal(followUpPermission.rowCount,1);
    assert.deepEqual((await client.query("SELECT rp.role_id FROM hms.role_permissions rp JOIN hms.permissions p ON p.id=rp.permission_id WHERE p.code='imaging_reports.follow_up'")).rows,[],'the migration registers metadata but grants no role');
    assert.deepEqual((await client.query('SELECT role_id,permission_id FROM hms.role_permissions ORDER BY role_id,permission_id')).rows,rolePermissionsBefore);
    assert.deepEqual((await client.query('SELECT id,user_id,role_id,facility_id,department_id,active,starts_at,ends_at FROM hms.user_roles ORDER BY id')).rows,userRolesBefore);

    const insertEvent = (orgId,reportId,eventType,recipient,actorId,notificationId=null) => client.query(`INSERT INTO hms.imaging_critical_events
      (organization_id,imaging_report_id,event_type,notification_event_id,recipient,contact_method,recorded_by_user_id)
      VALUES ($1,$2,$3,$4,$5,CASE WHEN $3='notification_documented' THEN 'phone' ELSE NULL END,$6) RETURNING id`,[orgId,reportId,eventType,notificationId,recipient,actorId]);
    const notificationA = (await insertEvent(id.orgA,id.reportA,'notification_documented','Synthetic new notification',id.userA)).rows[0].id;
    const notificationB = (await insertEvent(id.orgB,id.reportB,'notification_documented','Synthetic organization B notification',id.userB)).rows[0].id;
    await insertEvent(id.orgA,id.reportA,'acknowledgement_recorded','Synthetic new acknowledger',id.userA,notificationA);
    await assert.rejects(insertEvent(id.orgA,id.reportA,'acknowledgement_recorded',' synthetic NEW ACKNOWLEDGER ',id.userA,notificationA),checkViolation,'recipient matching is normalized and unique per notification');
    await assert.rejects(insertEvent(id.orgA,id.reportA,'acknowledgement_recorded','Cross-report synthetic acknowledger',id.userA,notificationB),checkViolation,'notification cannot be linked across reports');
    await assert.rejects(insertEvent(id.orgB,id.reportB,'acknowledgement_recorded','Cross-organization synthetic acknowledger',id.userB,notificationA),checkViolation,'notification cannot be linked across organizations');
    await assert.rejects(insertEvent(id.orgA,id.reportA,'acknowledgement_recorded','Missing-link synthetic acknowledger',id.userA),checkViolation,'new acknowledgement requires a notification link');
    await assert.rejects(insertEvent(id.orgA,id.reportA,'notification_documented','Synthetic invalid notification reference',id.userA,notificationA),checkViolation,'non-acknowledgement events cannot carry a notification link');

    const followUpA = (await client.query('SELECT id FROM hms.imaging_critical_followups WHERE organization_id=$1 AND imaging_report_id=$2',[id.orgA,id.reportA])).rows[0].id;
    const followUpB = (await client.query('SELECT id FROM hms.imaging_critical_followups WHERE organization_id=$1 AND imaging_report_id=$2',[id.orgB,id.reportB])).rows[0].id;
    await client.query(`UPDATE hms.imaging_critical_followups SET follow_up_status='assigned',assigned_to_staff_id=$3,due_at='2040-05-07T10:00:00Z' WHERE id=$1 AND organization_id=$2`,[followUpA,id.orgA,id.staffA]);
    await assert.rejects(client.query('UPDATE hms.imaging_critical_followups SET assigned_to_staff_id=$3 WHERE id=$1 AND organization_id=$2',[followUpA,id.orgA,id.staffB]),checkViolation,'assignment to staff in another organization is rejected');
    await assert.rejects(client.query('UPDATE hms.imaging_critical_followups SET assigned_to_staff_id=$3 WHERE id=$1 AND organization_id=$2',[followUpA,id.orgA,id.inactiveStaffA]),checkViolation,'assignment to inactive staff is rejected');
    await assert.rejects(client.query(`INSERT INTO hms.imaging_critical_followups (organization_id,imaging_report_id,follow_up_status,assigned_to_staff_id) VALUES ($1,$2,'required',$3)`,[id.orgA,id.reportA,id.staffA]),checkViolation,'required state cannot retain an assignee');
    await assert.rejects(client.query(`INSERT INTO hms.imaging_critical_followups (organization_id,imaging_report_id,follow_up_status) VALUES ($1,$2,'assigned')`,[id.orgA,id.reportA]),checkViolation,'assigned state requires an assignee');
    await assert.rejects(client.query(`UPDATE hms.imaging_critical_followups SET follow_up_status='completed' WHERE id=$1 AND organization_id=$2`,[followUpA,id.orgA]),checkViolation,'completion requires timestamp, user, and note');
    await assert.rejects(client.query(`UPDATE hms.imaging_critical_followups SET resolved_at=now(),resolved_by_user_id=$3,resolution_note='Synthetic premature resolution' WHERE id=$1 AND organization_id=$2`,[followUpB,id.orgB,id.userB]),checkViolation,'resolution before completion is rejected');

    await client.query(`UPDATE hms.imaging_critical_followups SET follow_up_status='completed',completed_at='2040-05-06T11:00:00Z',completed_by_user_id=$3,completion_note='Synthetic follow-up completed',updated_by_user_id=$3 WHERE id=$1 AND organization_id=$2`,[followUpA,id.orgA,id.userA]);
    await client.query(`UPDATE hms.imaging_critical_followups SET resolved_at='2040-05-06T11:10:00Z',resolved_by_user_id=$3,resolution_note='Synthetic finding resolution recorded',updated_by_user_id=$3 WHERE id=$1 AND organization_id=$2`,[followUpA,id.orgA,id.userA]);
    await assert.rejects(client.query(`UPDATE hms.imaging_critical_followups SET follow_up_status='required',completed_at=NULL,completed_by_user_id=NULL,completion_note=NULL WHERE id=$1 AND organization_id=$2`,[followUpA,id.orgA]),checkViolation,'a resolved follow-up cannot be reopened without clearing resolution through an explicit workflow');
    await assert.rejects(client.query(`UPDATE hms.imaging_critical_followups SET organization_id=$3 WHERE id=$1 AND organization_id=$2`,[followUpA,id.orgA,id.orgB]),checkViolation,'follow-up organization/report identity is immutable');

    await client.query("UPDATE hms.imaging_reports SET status='cancelled' WHERE id=$1",[id.reportB]);
    await assert.rejects(client.query(`UPDATE hms.imaging_critical_followups SET due_at='2040-05-08T10:00:00Z' WHERE id=$1 AND organization_id=$2`,[followUpB,id.orgB]),checkViolation,'cancelled reports cannot be assigned follow-up');
    await assert.rejects(client.query(`INSERT INTO hms.imaging_critical_followups (organization_id,imaging_report_id,follow_up_status) VALUES ($1,$2,'required')`,[id.orgA,id.nonCriticalReport]),checkViolation,'noncritical reports cannot receive follow-up records');

    await assert.rejects(client.query("UPDATE hms.imaging_critical_events SET event_note='mutated legacy event' WHERE id=$1",[id.legacyAckOne]),checkViolation,'legacy critical audit events remain immutable');

    await createReport({ reportId:id.actorScopeReport,orgId:id.orgA,patientId:id.patientA,facilityId:id.facilityA,critical:true,status:'preliminary',suffix:'ACTOR' });
    await createReport({ reportId:id.nullableActorReport,orgId:id.orgA,patientId:id.patientA,facilityId:id.facilityA,critical:true,status:'preliminary',suffix:'NULL-ACTOR' });
    const correctiveMigrations = [migration,actorScopeMigration];
    const actorMigrationApplied = await applyMigrations({
      client,
      baselineInfo,
      migrations: correctiveMigrations,
      cleanInstallSeeds: seedInfo.seeds,
      targetProjectRef: 'local-test',
    });
    assert.deepEqual(actorMigrationApplied,[actorScopeMigration.name],'only the corrective actor-scope migration ran after 20261016');
    const actorLedger = await readLedgerState(client,baselineInfo,correctiveMigrations,'local-test',seedInfo.seeds);
    assert.deepEqual(actorLedger.migrationStates.filter((row)=>!row.cleanInstallOnly).map((row)=>[row.version,row.state]),[
      [migration.version,'applied'],[actorScopeMigration.version,'applied'],
    ]);

    const actorColumns = ['created_by_user_id','updated_by_user_id','completed_by_user_id','resolved_by_user_id'];
    const invalidActors = [
      ['active staff from another organization',id.userB],
      ['inactive application user',id.inactiveUserA],
      ['active user with inactive staff membership',id.inactiveStaffUserA],
    ];
    const validActorIds = {
      created_by_user_id:id.userA,
      updated_by_user_id:id.userA,
      completed_by_user_id:id.userA,
      resolved_by_user_id:id.userA,
    };
    const insertCompletedFollowUp = (reportId,actors) => client.query(`
      INSERT INTO hms.imaging_critical_followups
        (organization_id,imaging_report_id,follow_up_status,completed_at,completed_by_user_id,completion_note,
         resolved_at,resolved_by_user_id,resolution_note,created_by_user_id,updated_by_user_id)
      VALUES ($1,$2,'completed',now(),$3,'Synthetic completed follow-up',now(),$4,
        'Synthetic finding resolution',$5,$6) RETURNING id
    `,[id.orgA,reportId,actors.completed_by_user_id,actors.resolved_by_user_id,actors.created_by_user_id,actors.updated_by_user_id]);

    for (const column of actorColumns) {
      for (const [label,actorId] of invalidActors) {
        await assert.rejects(
          insertCompletedFollowUp(id.actorScopeReport,{...validActorIds,[column]:actorId}),
          checkViolation,
          `insert rejects ${label} for ${column}`,
        );
      }
    }
    const actorFollowUp = (await insertCompletedFollowUp(id.actorScopeReport,validActorIds)).rows[0];
    for (const column of actorColumns) {
      for (const [label,actorId] of invalidActors) {
        await assert.rejects(
          client.query(`UPDATE hms.imaging_critical_followups SET ${column}=$3 WHERE id=$1 AND organization_id=$2`,[actorFollowUp.id,id.orgA,actorId]),
          checkViolation,
          `actor change rejects ${label} for ${column}`,
        );
      }
      await client.query(`UPDATE hms.imaging_critical_followups SET ${column}=$3 WHERE id=$1 AND organization_id=$2`,[actorFollowUp.id,id.orgA,id.userA2]);
    }
    const acceptedActors = (await client.query(`SELECT created_by_user_id,updated_by_user_id,completed_by_user_id,resolved_by_user_id
      FROM hms.imaging_critical_followups WHERE id=$1`,[actorFollowUp.id])).rows[0];
    assert.deepEqual(acceptedActors,{
      created_by_user_id:id.userA2,
      updated_by_user_id:id.userA2,
      completed_by_user_id:id.userA2,
      resolved_by_user_id:id.userA2,
    },'active staff actors in the same organization are accepted for all actor fields');

    const nullableFollowUp = (await client.query(`INSERT INTO hms.imaging_critical_followups
      (organization_id,imaging_report_id,follow_up_status) VALUES ($1,$2,'required') RETURNING id`,
    [id.orgA,id.nullableActorReport])).rows[0];
    const nullableActors = (await client.query(`SELECT created_by_user_id,updated_by_user_id,completed_by_user_id,resolved_by_user_id
      FROM hms.imaging_critical_followups WHERE id=$1`,[nullableFollowUp.id])).rows[0];
    assert.deepEqual(nullableActors,{
      created_by_user_id:null,
      updated_by_user_id:null,
      completed_by_user_id:null,
      resolved_by_user_id:null,
    },'nullable actor fields remain nullable for a required follow-up');

    await client.query("UPDATE hms.app_users SET status='inactive' WHERE id=$1",[id.userA2]);
    await client.query(`UPDATE hms.imaging_critical_followups SET due_at='2040-05-09T10:00:00Z'
      WHERE id=$1 AND organization_id=$2`,[actorFollowUp.id,id.orgA]);
    assert.equal((await client.query('SELECT due_at FROM hms.imaging_critical_followups WHERE id=$1',[actorFollowUp.id])).rowCount,1,
      'an unrelated update remains allowed when a previously attributed actor later becomes inactive');

    const completed = (await client.query(`SELECT follow_up_status,completed_at,resolved_at,completion_note,resolution_note FROM hms.imaging_critical_followups WHERE id=$1`,[followUpA])).rows[0];
    assert.equal(completed.follow_up_status,'completed');
    assert.ok(completed.completed_at && completed.resolved_at);
    assert.equal(completed.completion_note,'Synthetic follow-up completed');
    assert.equal(completed.resolution_note,'Synthetic finding resolution recorded');
    return { migration: migration.name, actorScopeMigration:actorScopeMigration.name, version: migration.version, ledgerRows: actorLedger.rows.length, legacyEventCount: legacyEventsAfter.length, followUpCount: followUps.length };
  }});

  assert.equal(replay.cleaned,true,'the disposable database was removed even after the database assertions');
  assert.equal(replay.result.migration,'20261016_imaging_critical_follow_up.sql');
  assert.equal(replay.result.actorScopeMigration,'20261017_imaging_critical_follow_up_actor_scope.sql');
  assert.equal(replay.result.legacyEventCount,3);
  assert.equal(replay.result.followUpCount,2);
});
