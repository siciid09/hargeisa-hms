import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canTransitionNursingTask, isValidFluidEntry, clampNursingPage } from '../src/modules/nursing/nursing-workflow.rules.mjs';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('Nursing task lifecycle does not allow terminal reversal or skipping the start state', () => {
  assert.equal(canTransitionNursingTask('pending','in_progress'),true);
  assert.equal(canTransitionNursingTask('in_progress','completed'),true);
  assert.equal(canTransitionNursingTask('pending','completed'),false);
  assert.equal(canTransitionNursingTask('completed','pending'),false);
  assert.equal(canTransitionNursingTask('cancelled','in_progress'),false);
});

test('general-ward fluid rules enforce direction, supported category, and nonnegative amount', () => {
  assert.equal(isValidFluidEntry('intake','oral',250),true);
  assert.equal(isValidFluidEntry('output','urine',300),true);
  assert.equal(isValidFluidEntry('intake','urine',1),false);
  assert.equal(isValidFluidEntry('output','iv',1),false);
  assert.equal(isValidFluidEntry('output','other',-1),false);
  assert.equal(isValidFluidEntry('output','other',Infinity),false);
});

test('Nursing list pagination is bounded and deterministic', () => {
  assert.deepEqual(clampNursingPage('1000','-4'),{limit:100,offset:0});
  assert.deepEqual(clampNursingPage('bad','bad'),{limit:50,offset:0});
});

test('critical Nursing writes derive actors and place audit writes in the same transaction', async () => {
  const workflow = await read('../src/modules/nursing/nursing-workflow.service.ts');
  const records = await read('../src/modules/nursing/nursing-records.service.ts');
  const ledger = await read('../src/modules/nursing/nursing-ledger.service.ts');
  const documentation = await read('../src/modules/nursing/nursing-documentation.service.ts');
  assert.match(workflow,/u\.auth_user_id=\$1/);
  assert.match(workflow,/s\.organization_id=\$2/);
  for (const source of [workflow,records,ledger,documentation]) {
    assert.match(source,/return transaction\(async\s*\(?client\)?\s*=>/);
    assert.match(source,/writeNursingAudit\(client,/);
  }
  assert.match(workflow,/FOR UPDATE OF nt/);
  assert.match(records,/FOR UPDATE OF ma/);
  assert.match(ledger,/FOR UPDATE OF f/);
});

test('Nursing permissions and organization context are checked at API boundaries', async () => {
  const controller = await read('../src/modules/nursing/nursing.controller.ts');
  assert.match(controller,/PERMISSIONS\.NURSING_WORKSPACE\.READ/);
  assert.match(controller,/PERMISSIONS\.NURSING_TASKS\.ASSIGN/);
  assert.match(controller,/PERMISSIONS\.NURSING_NOTES\.FINALIZE/);
  assert.match(controller,/auth\.organizationId/);
  assert.match(controller,/auth\.userId/);
});

test('legacy shared note and handover endpoints cannot bypass audited Nursing endpoints', async () => {
  const notes = await read('../src/modules/clinical-notes/clinical-note.service.ts');
  const handovers = await read('../src/modules/clinical-handovers/clinical-handover.controller.ts');
  assert.match(notes,/startsWith\('nursing'\)[\s\S]+ForbiddenError/);
  assert.match(handovers,/startsWith\('nursing'\)[\s\S]+ForbiddenError/);
});

test('schema migration is guarded, additive, tenant checked, and does not enable RLS', async () => {
  const sql = await read('../database/migrations/20260928_nursing_workflow.sql');
  assert.match(sql,/BEGIN;\s*SET LOCAL lock_timeout/);
  assert.match(sql,/unrecognized status/);
  assert.match(sql,/cross-patient or cross-organization relationship/);
  assert.match(sql,/nursing_tasks_admission_fkey/);
  assert.match(sql,/medication_administrations_request_schedule_key/);
  assert.match(sql,/nursing_task_events_scope_guard/);
  assert.match(sql,/nursing_wound_revisions/);
  assert.match(sql,/_immutable_guard/);
  assert.match(sql,/REJECT|reject_nursing_history_mutation/i);
  assert.doesNotMatch(sql,/\bDROP\s+(TABLE|COLUMN|TRIGGER|FUNCTION)\b/i);
  assert.doesNotMatch(sql,/ENABLE\s+ROW\s+LEVEL\s+SECURITY/i);
  assert.doesNotMatch(sql,/CREATE\s+POLICY/i);
});

test('Nursing role assignments remain a separate migration with role and user-role fingerprints', async () => {
  const sql = await read('../database/migrations/20260928_nursing_rbac_assignments.sql');
  assert.match(sql,/nursing_role_permissions_before/);
  assert.match(sql,/nursing_user_roles_before/);
  assert.match(sql,/Hargeisa Group Hospital/);
  assert.match(sql,/Senior Doctor/);
  assert.match(sql,/Laboratory role/);
  assert.match(sql,/42 reviewed actions/);
  assert.doesNotMatch(sql,/INSERT\s+INTO\s+hms\.user_roles|UPDATE\s+hms\.user_roles|DELETE\s+FROM\s+hms\.user_roles/i);
});
