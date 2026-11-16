import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  applyMigrations, discoverCleanInstallSeeds, discoverMigrations, readBaseline,
  recordCleanInstallBaseline, sha256,
} from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

const configured = Boolean(process.env.HMS_MIGRATION_TEST_PROVISIONING_URL);
const ids = {
  orgA: '00000000-0000-4000-8000-000000003101', orgB: '00000000-0000-4000-8000-000000003102',
  facilityA: '00000000-0000-4000-8000-000000003201', facilityB: '00000000-0000-4000-8000-000000003202',
  departmentA: '00000000-0000-4000-8000-000000003301', departmentB: '00000000-0000-4000-8000-000000003302',
  appManager: '00000000-0000-4000-8000-000000003401', appWorkerA: '00000000-0000-4000-8000-000000003402',
  appWorkerB: '00000000-0000-4000-8000-000000003403', appOther: '00000000-0000-4000-8000-000000003404',
  authManager: '00000000-0000-4000-8000-000000003501', authWorkerA: '00000000-0000-4000-8000-000000003502',
  authWorkerB: '00000000-0000-4000-8000-000000003503', authOther: '00000000-0000-4000-8000-000000003504',
  staffManager: '00000000-0000-4000-8000-000000003601', staffWorkerA: '00000000-0000-4000-8000-000000003602',
  staffWorkerB: '00000000-0000-4000-8000-000000003603', staffOther: '00000000-0000-4000-8000-000000003604',
  executionRole: '00000000-0000-4000-8000-000000003701',
};

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) throw new Error('Unsupported psql directive in approved schema artifact.');
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

test('Housekeeping service persists scoped task lifecycle, rework, cancellation and history in PostgreSQL', {
  skip: !configured && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const seedInfo = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const artifact = await readFile(new URL(`../${seedInfo.manifest.baseline.schemaArtifact}`, import.meta.url));
  assert.equal(sha256(artifact), seedInfo.manifest.baseline.schemaArtifactSha256);

  const replay = await withDisposablePostgres({ action: async ({ client, targetUrl, target, runId, adminIdentity }) => {
    assert.match(adminIdentity.serverVersion, /^17\./, 'workflow runs against local PostgreSQL 17');
    const previousDatabaseUrl = process.env.DATABASE_URL;
    let pool;
    try {
      await client.query('BEGIN');
      try { await client.query(stripPgDumpClientDirectives(artifact.toString('utf8'))); await client.query('COMMIT'); }
      catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
      await recordCleanInstallBaseline({ client, baselineInfo, target, cleanInstallSeeds: seedInfo.seeds, provisionerRunId: runId });
      await applyMigrations({ client, baselineInfo, migrations, cleanInstallSeeds: seedInfo.seeds, targetProjectRef: 'local-test' });

      await client.query(`INSERT INTO hms.organizations(id,name,timezone) VALUES($1::uuid,'Housekeeping Test A','Africa/Nairobi'),($2::uuid,'Housekeeping Test B','Africa/Nairobi')`, [ids.orgA, ids.orgB]);
      await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name) VALUES($1::uuid,$2::uuid,'HKA','Housekeeping facility A'),($3::uuid,$4::uuid,'HKB','Housekeeping facility B')`, [ids.facilityA, ids.orgA, ids.facilityB, ids.orgB]);
      await client.query(`INSERT INTO hms.departments(id,facility_id,code,name) VALUES($1::uuid,$2::uuid,'CLEAN','Cleaning A'),($3::uuid,$4::uuid,'CLEAN','Cleaning B')`, [ids.departmentA, ids.facilityA, ids.departmentB, ids.facilityB]);
      await client.query(`INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES
        ($1::uuid,$2::uuid,'hk-manager','active'),($3::uuid,$4::uuid,'hk-worker-a','active'),
        ($5::uuid,$6::uuid,'hk-worker-b','active'),($7::uuid,$8::uuid,'hk-other','active')`,
      [ids.appManager, ids.authManager, ids.appWorkerA, ids.authWorkerA, ids.appWorkerB, ids.authWorkerB, ids.appOther, ids.authOther]);
      await client.query(`INSERT INTO hms.staff(id,organization_id,user_id,first_name,last_name,employment_status) VALUES
        ($1::uuid,$2::uuid,$3::uuid,'Housekeeping','Manager','active'),($4::uuid,$2::uuid,$5::uuid,'Cleaning','One','active'),
        ($6::uuid,$2::uuid,$7::uuid,'Cleaning','Two','active'),($8::uuid,$9::uuid,$10::uuid,'Other','Tenant','active')`,
      [ids.staffManager, ids.orgA, ids.appManager, ids.staffWorkerA, ids.appWorkerA, ids.staffWorkerB, ids.appWorkerB, ids.staffOther, ids.orgB, ids.appOther]);
      await client.query(`INSERT INTO hms.staff_department_assignments(staff_id,department_id,starts_at,active,is_primary)
        VALUES($1::uuid,$3::uuid,'2020-01-01',true,true),($2::uuid,$3::uuid,'2020-01-01',true,true),($4::uuid,$5::uuid,'2020-01-01',true,true)`,
      [ids.staffWorkerA, ids.staffWorkerB, ids.departmentA, ids.staffOther, ids.departmentB]);
      await client.query(`INSERT INTO hms.roles(id,organization_id,code,name,active) VALUES($1::uuid,$2::uuid,'housekeeping-test-executor','Disposable Housekeeping Executor',true)`, [ids.executionRole, ids.orgA]);
      await client.query(`INSERT INTO hms.role_permissions(role_id,permission_id) SELECT $1::uuid,id FROM hms.permissions WHERE code='housekeeping.execute'`, [ids.executionRole]);
      await client.query(`INSERT INTO hms.user_roles(user_id,role_id,facility_id,department_id,active) VALUES($1::uuid,$3::uuid,$4::uuid,$5::uuid,true),($2::uuid,$3::uuid,$4::uuid,$5::uuid,true)`,
        [ids.appWorkerA, ids.appWorkerB, ids.executionRole, ids.facilityA, ids.departmentA]);

      process.env.DATABASE_URL = targetUrl;
      const database = await import('../src/lib/database.ts');
      pool = database.pool;
      const service = await import('../src/modules/housekeeping/housekeeping.service.ts');
      const { parseCreateTaskInput } = await import('../src/modules/housekeeping/housekeeping.validation.ts');
      const manager = { organizationId: ids.orgA, userId: ids.authManager };
      const workerA = { organizationId: ids.orgA, userId: ids.authWorkerA };
      const workerB = { organizationId: ids.orgA, userId: ids.authWorkerB };

      const rawTask = { facilityId: ids.facilityA, departmentId: ids.departmentA, taskType: 'routine_cleaning', title: 'Synthetic cleaning task', description: 'Disposable integration workflow record', priority: 'standard' };
      const taskInput = parseCreateTaskInput(rawTask);
      const task = await service.createTask(manager, taskInput, 'hk-create-task-01');
      const replayedTask = await service.createTask(manager, taskInput, 'hk-create-task-01');
      assert.equal(replayedTask.id, task.id, 'same idempotency key replays the original task');
      await assert.rejects(service.createTask(manager, parseCreateTaskInput({ ...rawTask, title: 'Changed payload' }), 'hk-create-task-01'), { statusCode: 409 });
      await assert.rejects(service.createTask(manager, parseCreateTaskInput({ ...rawTask, facilityId: ids.facilityB, departmentId: ids.departmentB }), 'hk-cross-facility-01'), { statusCode: 404 });
      assert.equal(task.status, 'requested');
      const createdBy = await client.query(`SELECT requested_by_staff_id,requested_by_user_id,organization_id,facility_id FROM hms.housekeeping_tasks WHERE id=$1::uuid`, [task.id]);
      assert.deepEqual(createdBy.rows[0], { requested_by_staff_id: ids.staffManager, requested_by_user_id: ids.appManager, organization_id: ids.orgA, facility_id: ids.facilityA });

      const scheduleInput = { expectedVersion: 1, scheduledAt: new Date(Date.now() + 86_400_000).toISOString() };
      const scheduled = await service.scheduleTask(manager, task.id, scheduleInput, 'hk-schedule-task-01');
      await assert.rejects(service.scheduleTask(manager, task.id, { ...scheduleInput, scheduledAt: new Date(Date.now() + 172_800_000).toISOString() }, 'hk-stale-schedule-01'), { statusCode: 409 });
      const assigned = await service.assignTask(manager, task.id, { expectedVersion: scheduled.version, staffId: ids.staffWorkerA }, 'hk-assign-task-01');
      const assignedReplay = await service.assignTask(manager, task.id, { expectedVersion: scheduled.version, staffId: ids.staffWorkerA }, 'hk-assign-task-01');
      assert.equal(assignedReplay.id, assigned.id);
      await assert.rejects(service.assignTask(manager, task.id, { expectedVersion: scheduled.version, staffId: ids.staffWorkerB }, 'hk-assign-task-01'), { statusCode: 409 });
      const reassigned = await service.reassignTask(manager, task.id, { expectedVersion: assigned.version, staffId: ids.staffWorkerB }, 'hk-reassign-task-01');
      assert.equal(reassigned.assignedStaffId, ids.staffWorkerB);
      const started = await service.startTask(workerB, task.id, { expectedVersion: reassigned.version }, 'hk-start-task-01');
      assert.equal(started.status, 'in_progress');
      const completed = await service.completeTask(workerB, task.id, { expectedVersion: started.version, completionNote: 'Synthetic cleaning completed' }, 'hk-complete-task-01');
      assert.equal(completed.status, 'completed');
      const rework = await service.returnTaskForRework(manager, task.id, { expectedVersion: completed.version, reason: 'Synthetic follow-up requested' }, 'hk-rework-task-01');
      assert.equal(rework.status, 'returned_for_rework');
      const reassignedForRework = await service.assignTask(manager, task.id, { expectedVersion: rework.version, staffId: ids.staffWorkerA }, 'hk-assign-rework-01');
      const restarted = await service.startTask(workerA, task.id, { expectedVersion: reassignedForRework.version }, 'hk-restart-task-01');
      const completedAgain = await service.completeTask(workerA, task.id, { expectedVersion: restarted.version, completionNote: 'Synthetic rework completed' }, 'hk-complete-rework-01');
      const verified = await service.verifyTask(manager, task.id, { expectedVersion: completedAgain.version }, 'hk-verify-task-01');
      assert.equal(verified.status, 'verified');
      const state = await client.query('SELECT status,version,requested_by_staff_id,assigned_staff_id,verified_by_staff_id,verified_by_user_id FROM hms.housekeeping_tasks WHERE id=$1::uuid', [task.id]);
      assert.deepEqual(state.rows[0], { status: 'verified', version: verified.version, requested_by_staff_id: ids.staffManager, assigned_staff_id: ids.staffWorkerA, verified_by_staff_id: ids.staffManager, verified_by_user_id: ids.appManager });
      await assert.rejects(client.query('UPDATE hms.housekeeping_task_events SET action=\'requested\' WHERE task_id=$1::uuid', [task.id]), /append-only|immutable/i);
      await assert.rejects(client.query('DELETE FROM hms.housekeeping_task_events WHERE task_id=$1::uuid', [task.id]), /append-only|immutable/i);

      const cancelTask = await service.createTask(manager, parseCreateTaskInput({ ...rawTask, title: 'Synthetic cancellable task' }), 'hk-create-cancel-01');
      const cancelled = await service.cancelTask(manager, cancelTask.id, { expectedVersion: 1, reason: 'Synthetic cancellation test' }, 'hk-cancel-task-01');
      assert.equal(cancelled.status, 'cancelled');
      const events = await client.query(`SELECT action,actor_user_id FROM hms.housekeeping_task_events WHERE organization_id=$1::uuid AND task_id=$2::uuid ORDER BY task_version`, [ids.orgA, task.id]);
      assert.deepEqual(events.rows.map((row) => row.action), ['requested', 'scheduled', 'assigned', 'reassigned', 'started', 'completed', 'returned_for_rework', 'assigned', 'started', 'completed', 'verified']);
      assert.ok(events.rows.every((row) => [ids.appManager, ids.appWorkerA, ids.appWorkerB].includes(row.actor_user_id)));
      const audit = await client.query(`SELECT action,user_id FROM hms.audit_logs WHERE organization_id=$1::uuid AND entity_type='housekeeping_task' ORDER BY occurred_at,id`, [ids.orgA]);
      assert.ok(audit.rows.some((row) => row.action === 'housekeeping.verified'));
      assert.ok(audit.rows.some((row) => row.action === 'housekeeping.cancelled'));
      assert.ok(audit.rows.every((row) => [ids.appManager, ids.appWorkerA, ids.appWorkerB].includes(row.user_id)));
      const requests = await client.query(`SELECT count(*)::int AS count,bool_and(request_status='completed') AS completed FROM hms.housekeeping_action_requests WHERE organization_id=$1::uuid`, [ids.orgA]);
      assert.ok(requests.rows[0].count >= 12);
      assert.equal(requests.rows[0].completed, true);
      return { database: target.database, auditCount: audit.rowCount, eventCount: events.rowCount, actionCount: requests.rows[0].count };
    } finally {
      if (pool) await pool.end();
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
    }
  } });
  assert.equal(replay.cleaned, true);
  assert.match(replay.database, /^hms_migration_runner_test_/);
  assert.ok(replay.result.auditCount > 0);
});
