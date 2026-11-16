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
  orgA: '00000000-0000-4000-8000-000000002101', orgB: '00000000-0000-4000-8000-000000002102',
  facilityA: '00000000-0000-4000-8000-000000002201', facilityB: '00000000-0000-4000-8000-000000002202',
  departmentA: '00000000-0000-4000-8000-000000002301', departmentB: '00000000-0000-4000-8000-000000002302',
  appManager: '00000000-0000-4000-8000-000000002401', appWorkerA: '00000000-0000-4000-8000-000000002402',
  appWorkerB: '00000000-0000-4000-8000-000000002403', appOther: '00000000-0000-4000-8000-000000002404',
  authManager: '00000000-0000-4000-8000-000000002501', authWorkerA: '00000000-0000-4000-8000-000000002502',
  authWorkerB: '00000000-0000-4000-8000-000000002503', authOther: '00000000-0000-4000-8000-000000002504',
  staffManager: '00000000-0000-4000-8000-000000002601', staffWorkerA: '00000000-0000-4000-8000-000000002602',
  staffWorkerB: '00000000-0000-4000-8000-000000002603', staffOther: '00000000-0000-4000-8000-000000002604',
};

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) throw new Error('Unsupported psql directive in approved schema artifact.');
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}
const day = (offset) => { const value = new Date(); value.setUTCDate(value.getUTCDate() + offset); return value.toISOString().slice(0, 10); };

test('Staff scheduling service persists scoped shifts, attendance, correction and leave workflows in PostgreSQL', {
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

      await client.query(`INSERT INTO hms.organizations(id,name,timezone) VALUES($1::uuid,'Scheduling Test A','Africa/Nairobi'),($2::uuid,'Scheduling Test B','Africa/Nairobi')`, [ids.orgA, ids.orgB]);
      await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name) VALUES($1::uuid,$2::uuid,'SSA','Scheduling facility A'),($3::uuid,$4::uuid,'SSB','Scheduling facility B')`, [ids.facilityA, ids.orgA, ids.facilityB, ids.orgB]);
      await client.query(`INSERT INTO hms.departments(id,facility_id,code,name) VALUES($1::uuid,$2::uuid,'OPS','Operations A'),($3::uuid,$4::uuid,'OPS','Operations B')`, [ids.departmentA, ids.facilityA, ids.departmentB, ids.facilityB]);
      await client.query(`INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES
        ($1::uuid,$2::uuid,'ss-manager','active'),($3::uuid,$4::uuid,'ss-worker-a','active'),
        ($5::uuid,$6::uuid,'ss-worker-b','active'),($7::uuid,$8::uuid,'ss-other','active')`,
      [ids.appManager, ids.authManager, ids.appWorkerA, ids.authWorkerA, ids.appWorkerB, ids.authWorkerB, ids.appOther, ids.authOther]);
      await client.query(`INSERT INTO hms.staff(id,organization_id,user_id,first_name,last_name,employment_status) VALUES
        ($1::uuid,$2::uuid,$3::uuid,'Schedule','Manager','active'),($4::uuid,$2::uuid,$5::uuid,'Worker','One','active'),
        ($6::uuid,$2::uuid,$7::uuid,'Worker','Two','active'),($8::uuid,$9::uuid,$10::uuid,'Other','Tenant','active')`,
      [ids.staffManager, ids.orgA, ids.appManager, ids.staffWorkerA, ids.appWorkerA, ids.staffWorkerB, ids.appWorkerB, ids.staffOther, ids.orgB, ids.appOther]);
      await client.query(`INSERT INTO hms.staff_department_assignments(staff_id,department_id,starts_at,active,is_primary)
        VALUES($1::uuid,$3::uuid,'2020-01-01',true,true),($2::uuid,$3::uuid,'2020-01-01',true,true),($4::uuid,$5::uuid,'2020-01-01',true,true)`,
      [ids.staffWorkerA, ids.staffWorkerB, ids.departmentA, ids.staffOther, ids.departmentB]);

      process.env.DATABASE_URL = targetUrl;
      const database = await import('../src/lib/database.ts');
      pool = database.pool;
      const service = await import('../src/modules/staff-scheduling/staff-scheduling.service.ts');
      const manager = { organizationId: ids.orgA, userId: ids.authManager };
      const workerB = { organizationId: ids.orgA, userId: ids.authWorkerB };

      const shiftDate = day(15);
      const shiftInput = { facilityId: ids.facilityA, departmentId: ids.departmentA, staffId: ids.staffWorkerA, shiftDate, startTime: '08:00', endTime: '16:00', shiftType: 'synthetic test shift' };
      const shift = await service.createShift(manager, shiftInput, 'ss-create-shift-01');
      const shiftReplay = await service.createShift(manager, shiftInput, 'ss-create-shift-01');
      assert.equal(shiftReplay.id, shift.id, 'same idempotency key replays the original shift');
      await assert.rejects(service.createShift(manager, { ...shiftInput, shiftType: 'different shift payload' }, 'ss-create-shift-01'), { statusCode: 409 });
      assert.equal(shift.organizationId, ids.orgA);
      assert.equal(shift.facilityId, ids.facilityA);
      assert.equal(shift.departmentId, ids.departmentA);
      await assert.rejects(service.createShift(manager, { ...shiftInput, staffId: ids.staffOther }, 'ss-cross-org-01'), { statusCode: 404 });
      await assert.rejects(service.createShift(manager, { ...shiftInput, facilityId: ids.facilityB, departmentId: ids.departmentB }, 'ss-cross-fac-01'), { statusCode: 404 });
      const createdActor = await client.query('SELECT created_by_staff_id,created_by_user_id FROM hms.staff_shifts WHERE id=$1::uuid', [shift.id]);
      assert.deepEqual(createdActor.rows[0], { created_by_staff_id: ids.staffManager, created_by_user_id: ids.appManager });

      await assert.rejects(service.createShift(manager, { ...shiftInput, startTime: '12:00', endTime: '20:00' }, 'ss-overlap-deny-01'), { statusCode: 409 });
      const overlap = await service.createShift(manager, { ...shiftInput, startTime: '12:00', endTime: '20:00', confirmOverlap: true }, 'ss-overlap-confirm-01');
      assert.equal(overlap.overlapDecision, 'confirmed_overlap');
      const cancelled = await service.shiftAction(manager, overlap.id, 'cancel', { expectedVersion: 1, reason: 'synthetic test cancellation' }, 'ss-cancel-shift-01');
      assert.equal(cancelled.workflowStatus, 'cancelled');

      const missedInput = { ...shiftInput, shiftDate: day(16), startTime: '08:00', endTime: '16:00' };
      const missedShift = await service.createShift(manager, missedInput, 'ss-create-missed-01');
      const missed = await service.shiftAction(manager, missedShift.id, 'mark_missed', { expectedVersion: 1, reason: 'synthetic missed-shift test' }, 'ss-mark-missed-01');
      assert.equal(missed.workflowStatus, 'missed');

      const rescheduled = await service.shiftAction(manager, shift.id, 'reschedule', { expectedVersion: 1, shiftDate: day(17), startTime: '09:00', endTime: '17:00', reason: 'synthetic reschedule' }, 'ss-reschedule-01');
      await assert.rejects(service.shiftAction(manager, shift.id, 'reschedule', { expectedVersion: 1, shiftDate: day(18), startTime: '09:00', endTime: '17:00' }, 'ss-stale-reschedule-01'), { statusCode: 409 });
      const reassigned = await service.shiftAction(manager, shift.id, 'reassign', { expectedVersion: rescheduled.version, staffId: ids.staffWorkerB, reason: 'synthetic valid staff reassignment' }, 'ss-reassign-01');
      assert.equal(reassigned.staffId, ids.staffWorkerB);
      const races = await Promise.allSettled([
        service.shiftAction(manager, shift.id, 'reschedule', { expectedVersion: reassigned.version, shiftDate: day(19), startTime: '09:00', endTime: '17:00', reason: 'concurrent reschedule A' }, 'ss-reschedule-race-a'),
        service.shiftAction(manager, shift.id, 'reschedule', { expectedVersion: reassigned.version, shiftDate: day(20), startTime: '09:00', endTime: '17:00', reason: 'concurrent reschedule B' }, 'ss-reschedule-race-b'),
      ]);
      assert.equal(races.filter((entry) => entry.status === 'fulfilled').length, 1);
      assert.equal(races.find((entry) => entry.status === 'rejected').reason.statusCode, 409);
      const finalShift = races.find((entry) => entry.status === 'fulfilled').value;
      const clockIn = await service.clock(workerB, 'clock_in', { shiftId: shift.id, expectedVersion: finalShift.version }, 'ss-clock-in-01');
      const clockInReplay = await service.clock(workerB, 'clock_in', { shiftId: shift.id, expectedVersion: finalShift.version }, 'ss-clock-in-01');
      assert.equal(clockInReplay.attendance.id, clockIn.attendance.id, 'clock-in retry replays the original attendance');
      await assert.rejects(service.clock(workerB, 'clock_in', { shiftId: shift.id, expectedVersion: finalShift.version + 1 }, 'ss-clock-in-01'), { statusCode: 409 });
      assert.equal(clockIn.attendance.staffId, ids.staffWorkerB, 'clock-in staff identity is server-derived from the authenticated user');
      const clockOut = await service.clock(workerB, 'clock_out', { shiftId: shift.id, expectedVersion: clockIn.shift.version }, 'ss-clock-out-01');
      assert.equal(clockOut.attendance.workflowStatus, 'closed');
      assert.equal(clockOut.shift.workflowStatus, 'completed');
      const checkOut = new Date(clockOut.attendance.checkOutAt);
      checkOut.setMinutes(checkOut.getMinutes() + 2);
      const correctionInput = { expectedVersion: clockOut.attendance.version, reason: 'synthetic attendance correction', requestedCheckOutAt: checkOut.toISOString() };
      const correction = await service.requestAttendanceCorrection(workerB, clockOut.attendance.id, correctionInput, 'ss-correction-request-01');
      const correctionReplay = await service.requestAttendanceCorrection(workerB, clockOut.attendance.id, correctionInput, 'ss-correction-request-01');
      assert.equal(correctionReplay.id, correction.id);
      await assert.rejects(service.requestAttendanceCorrection(workerB, clockOut.attendance.id, { ...correctionInput, reason: 'changed correction' }, 'ss-correction-request-01'), { statusCode: 409 });
      const approvedCorrection = await service.reviewAttendanceCorrection(manager, correction.id, 'approve', { expectedVersion: 1, reason: 'synthetic review approval' }, 'ss-correction-approve-01');
      assert.equal(approvedCorrection.correction.status, 'approved');
      assert.equal(approvedCorrection.attendance.workflowStatus, 'corrected');
      await assert.rejects(client.query('UPDATE hms.staff_attendance_events SET event_type=\'clock_out\' WHERE attendance_id=$1::uuid', [clockOut.attendance.id]), /append-only|immutable/i);
      await assert.rejects(client.query('DELETE FROM hms.staff_scheduling_history WHERE entity_id=$1::uuid', [shift.id]), /append-only|immutable/i);

      const leaveStart = day(30);
      const leaveInput = { facilityId: ids.facilityA, leaveType: 'synthetic test leave', startDate: leaveStart, endDate: day(31), reason: 'synthetic leave workflow' };
      const leave = await service.createLeaveRequest(workerB, leaveInput, 'ss-leave-create-01');
      const leaveReplay = await service.createLeaveRequest(workerB, leaveInput, 'ss-leave-create-01');
      assert.equal(leaveReplay.id, leave.id);
      await assert.rejects(service.createLeaveRequest(workerB, { ...leaveInput, reason: 'changed leave payload' }, 'ss-leave-create-01'), { statusCode: 409 });
      await assert.rejects(service.createLeaveRequest(manager, { ...leaveInput, facilityId: ids.facilityB }, 'ss-leave-cross-fac'), { statusCode: 404 });
      const reviewedLeave = await service.leaveAction(manager, leave.id, 'review', { expectedVersion: 1 }, 'ss-leave-review-01');
      await assert.rejects(service.leaveAction(manager, leave.id, 'approve', { expectedVersion: 1 }, 'ss-leave-stale-01'), { statusCode: 409 });
      const approvedLeave = await service.leaveAction(manager, leave.id, 'approve', { expectedVersion: reviewedLeave.version }, 'ss-leave-approve-01');
      assert.equal(approvedLeave.workflowStatus, 'approved');
      const rejectInput = { ...leaveInput, startDate: day(33), endDate: day(33) };
      const rejectedLeave = await service.createLeaveRequest(workerB, rejectInput, 'ss-leave-reject-create');
      assert.equal((await service.leaveAction(manager, rejectedLeave.id, 'reject', { expectedVersion: 1, reason: 'synthetic rejection' }, 'ss-leave-reject-01')).workflowStatus, 'rejected');
      const cancelInput = { ...leaveInput, startDate: day(36), endDate: day(36) };
      const cancellableLeave = await service.createLeaveRequest(workerB, cancelInput, 'ss-leave-cancel-create');
      assert.equal((await service.leaveAction(workerB, cancellableLeave.id, 'cancel', { expectedVersion: 1 }, 'ss-leave-cancel-01')).workflowStatus, 'cancelled');

      const audit = await client.query(`SELECT action,user_id FROM hms.audit_logs WHERE organization_id=$1::uuid AND entity_type IN ('staff_shift','attendance','attendance_correction','leave_request') ORDER BY occurred_at,id`, [ids.orgA]);
      assert.ok(audit.rows.some((row) => row.action === 'attendance.clock_in'));
      assert.ok(audit.rows.some((row) => row.action === 'attendance.correction_approve'));
      assert.ok(audit.rows.some((row) => row.action === 'leave_requests.approve'));
      assert.ok(audit.rows.every((row) => [ids.appManager, ids.appWorkerA, ids.appWorkerB].includes(row.user_id)));
      const history = await client.query(`SELECT count(*)::int AS count,bool_and(actor_user_id IN ($2::uuid,$3::uuid,$4::uuid)) AS attributed FROM hms.staff_scheduling_history WHERE organization_id=$1::uuid`, [ids.orgA, ids.appManager, ids.appWorkerA, ids.appWorkerB]);
      assert.ok(history.rows[0].count >= 15);
      assert.equal(history.rows[0].attributed, true);
      const actions = await client.query(`SELECT count(*)::int AS count,bool_and(status='completed') AS completed FROM hms.staff_scheduling_action_requests WHERE organization_id=$1::uuid`, [ids.orgA]);
      assert.ok(actions.rows[0].count >= 15);
      assert.equal(actions.rows[0].completed, true);
      return { database: target.database, auditCount: audit.rowCount, historyCount: history.rows[0].count, actionCount: actions.rows[0].count };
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
