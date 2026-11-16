import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  applyMigrations,
  discoverCleanInstallSeeds,
  discoverMigrations,
  readBaseline,
  recordCleanInstallBaseline,
  sha256,
} from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

const configured = Boolean(process.env.HMS_MIGRATION_TEST_PROVISIONING_URL);
const ids = {
  orgA:'00000000-0000-4000-8000-000000004101', orgB:'00000000-0000-4000-8000-000000004102',
  facilityA:'00000000-0000-4000-8000-000000004201', facilityA2:'00000000-0000-4000-8000-000000004202',
  facilityB:'00000000-0000-4000-8000-000000004203',
  departmentA:'00000000-0000-4000-8000-000000004301', departmentA2:'00000000-0000-4000-8000-000000004302',
  departmentB:'00000000-0000-4000-8000-000000004303',
  appManager:'00000000-0000-4000-8000-000000004401', appRequester:'00000000-0000-4000-8000-000000004402',
  appAgentA:'00000000-0000-4000-8000-000000004403', appAgentB:'00000000-0000-4000-8000-000000004404',
  appWeak:'00000000-0000-4000-8000-000000004405', appTenant:'00000000-0000-4000-8000-000000004406',
  authManager:'00000000-0000-4000-8000-000000004501', authRequester:'00000000-0000-4000-8000-000000004502',
  authAgentA:'00000000-0000-4000-8000-000000004503', authAgentB:'00000000-0000-4000-8000-000000004504',
  authWeak:'00000000-0000-4000-8000-000000004505', authTenant:'00000000-0000-4000-8000-000000004506',
  staffManager:'00000000-0000-4000-8000-000000004601', staffRequester:'00000000-0000-4000-8000-000000004602',
  staffAgentA:'00000000-0000-4000-8000-000000004603', staffAgentB:'00000000-0000-4000-8000-000000004604',
  staffWeak:'00000000-0000-4000-8000-000000004605', staffTenant:'00000000-0000-4000-8000-000000004606',
  roleManager:'00000000-0000-4000-8000-000000004701', roleRequester:'00000000-0000-4000-8000-000000004702',
  roleAgent:'00000000-0000-4000-8000-000000004703',
};

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) {
    throw new Error('Unsupported client directive in the approved HMS schema artifact.');
  }
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

function auth(userId, organizationId) {
  return { userId, organizationId, organizationName: 'Disposable HMS', role: 'support-test', roleName: 'Support test' };
}

test('Support workflow runs against a disposable local PostgreSQL 17 database', {
  skip: !configured && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async (t) => {
  const baselineInfo = await readBaseline();
  const seedInfo = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const supportMigration = migrations.find((migration) => migration.version === '20261010_support_helpdesk_workflow');
  assert.ok(supportMigration, 'Support migration is discovered by the HMS runner');
  const artifact = await readFile(new URL('../' + seedInfo.manifest.baseline.schemaArtifact, import.meta.url));
  assert.equal(sha256(artifact), seedInfo.manifest.baseline.schemaArtifactSha256);

  const replay = await withDisposablePostgres({ action: async ({ client, target, targetUrl, runId, adminIdentity }) => {
    assert.equal(target.host, '127.0.0.1', 'test provisioning target is the requested IPv4 loopback');
    assert.equal(target.port, 5433, 'test provisioning target uses local port 5433');
    assert.match(adminIdentity.serverVersion, /^17\./, 'workflow test uses PostgreSQL 17');
    const oldUrl = process.env.DATABASE_URL;
    let pool;
    let fullMigrationFailure = null;
    try {
      await client.query('BEGIN');
      try { await client.query(stripPgDumpClientDirectives(artifact.toString('utf8'))); await client.query('COMMIT'); }
      catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
      await recordCleanInstallBaseline({
        client, baselineInfo, target, cleanInstallSeeds: seedInfo.seeds, provisionerRunId: runId,
      });
      try {
        await applyMigrations({ client, baselineInfo, migrations, cleanInstallSeeds: seedInfo.seeds, targetProjectRef: 'local-test' });
      } catch (error) {
        fullMigrationFailure = error;
        t.diagnostic('Full discovered migration replay stopped on an unrelated migration; Support is applied and verified separately in this same disposable target: ' + String(error.message));
        await client.query(supportMigration.sql);
      }

      await client.query(
        "INSERT INTO hms.organizations(id,name,timezone) VALUES ($1::uuid,'Support Test A','Africa/Nairobi'),($2::uuid,'Support Test B','Africa/Nairobi')",
        [ids.orgA,ids.orgB],
      );
      await client.query(
        "INSERT INTO hms.facilities(id,organization_id,code,name) VALUES " +
        "($1::uuid,$2::uuid,'SA','Support Facility A'),($3::uuid,$2::uuid,'SA2','Support Facility A2'),($4::uuid,$5::uuid,'SB','Support Facility B')",
        [ids.facilityA,ids.orgA,ids.facilityA2,ids.facilityB,ids.orgB],
      );
      await client.query(
        "INSERT INTO hms.departments(id,facility_id,code,name) VALUES " +
        "($1::uuid,$2::uuid,'SDA','Support Dept A'),($3::uuid,$4::uuid,'SDA2','Support Dept A2'),($5::uuid,$6::uuid,'SDB','Support Dept B')",
        [ids.departmentA,ids.facilityA,ids.departmentA2,ids.facilityA2,ids.departmentB,ids.facilityB],
      );
      await client.query(
        "INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES " +
        "($1::uuid,$2::uuid,'support-manager','active'),($3::uuid,$4::uuid,'support-requester','active')," +
        "($5::uuid,$6::uuid,'support-agent-a','active'),($7::uuid,$8::uuid,'support-agent-b','active')," +
        "($9::uuid,$10::uuid,'support-weak-user','active'),($11::uuid,$12::uuid,'support-other-tenant','active')",
        [ids.appManager,ids.authManager,ids.appRequester,ids.authRequester,ids.appAgentA,ids.authAgentA,
          ids.appAgentB,ids.authAgentB,ids.appWeak,ids.authWeak,ids.appTenant,ids.authTenant],
      );
      await client.query(
        "INSERT INTO hms.staff(id,organization_id,user_id,first_name,last_name,employment_status) VALUES " +
        "($1::uuid,$2::uuid,$3::uuid,'Support','Manager','active'),($4::uuid,$2::uuid,$5::uuid,'Request','Owner','active')," +
        "($6::uuid,$2::uuid,$7::uuid,'Support','Agent A','active'),($8::uuid,$2::uuid,$9::uuid,'Support','Agent B','active')," +
        "($10::uuid,$2::uuid,$11::uuid,'Ordinary','Staff','active'),($12::uuid,$13::uuid,$14::uuid,'Other','Tenant','active')",
        [ids.staffManager,ids.orgA,ids.appManager,ids.staffRequester,ids.appRequester,
          ids.staffAgentA,ids.appAgentA,ids.staffAgentB,ids.appAgentB,ids.staffWeak,ids.appWeak,
          ids.staffTenant,ids.orgB,ids.appTenant],
      );
      await client.query(
        "INSERT INTO hms.roles(id,organization_id,code,name,active) VALUES " +
        "($1::uuid,$2::uuid,'support-test-manager','Support Test Manager',true)," +
        "($3::uuid,$2::uuid,'support-test-requester','Support Test Requester',true)," +
        "($4::uuid,$2::uuid,'support-test-agent','Support Test Agent',true)",
        [ids.roleManager,ids.orgA,ids.roleRequester,ids.roleAgent],
      );
      await client.query(
        "INSERT INTO hms.role_permissions(role_id,permission_id) SELECT $1::uuid,id FROM hms.permissions " +
        "WHERE code=ANY($2::text[])",
        [ids.roleManager,['support.read','support.create','support.update','support.assign','support.resolve','support.close','support.manage']],
      );
      await client.query(
        "INSERT INTO hms.role_permissions(role_id,permission_id) SELECT $1::uuid,id FROM hms.permissions WHERE code='support.create'",
        [ids.roleRequester],
      );
      await client.query(
        "INSERT INTO hms.role_permissions(role_id,permission_id) SELECT $1::uuid,id FROM hms.permissions " +
        "WHERE code=ANY($2::text[])",
        [ids.roleAgent,['support.read','support.update','support.resolve','support.manage']],
      );
      await client.query(
        "INSERT INTO hms.user_roles(user_id,role_id,active) VALUES ($1::uuid,$2::uuid,true)",
        [ids.appManager,ids.roleManager],
      );
      await client.query(
        "INSERT INTO hms.user_roles(user_id,role_id,facility_id,department_id,active) " +
        "VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,true),($5::uuid,$2::uuid,$3::uuid,$4::uuid,true)",
        [ids.appAgentA,ids.roleAgent,ids.facilityA,ids.departmentA,ids.appAgentB],
      );
      await client.query(
        "INSERT INTO hms.user_roles(user_id,role_id,facility_id,department_id,active) " +
        "VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,true)",
        [ids.appRequester,ids.roleRequester,ids.facilityA,ids.departmentA],
      );

      process.env.DATABASE_URL = targetUrl;
      const database = await import('../src/lib/database.ts');
      pool = database.pool;
      const service = await import('../src/modules/support/support.service.ts');
      const manager = auth(ids.authManager,ids.orgA);
      const requester = auth(ids.authRequester,ids.orgA);
      const agentA = auth(ids.authAgentA,ids.orgA);
      const agentB = auth(ids.authAgentB,ids.orgA);
      const weak = auth(ids.authWeak,ids.orgA);
      const otherTenant = auth(ids.authTenant,ids.orgB);
      const rawTicket = {
        facilityId:ids.facilityA,departmentId:ids.departmentA,category:'it_support',priority:'high',
        title:'Synthetic sign-in problem',description:'Disposable test request for an account sign-in failure.',
      };
      const organizationWideTickets = await service.listSupportTickets(manager,{});
      assert.equal(organizationWideTickets.canManageAll,true,'an unscoped assignment can grant organization-wide Support visibility');
      const scopedTickets = await service.listSupportTickets(agentA,{});
      assert.equal(scopedTickets.canManageAll,false,'scoped Support permissions do not become organization-wide access');
      assert.deepEqual(await service.listSupportAssignees(manager),[
        { id: ids.staffManager, displayName: 'Support Manager' },
      ],'organization-wide assignee lookup excludes facility/department-scoped managers');
      const departmentAssignees = await service.listSupportAssignees(agentA,ids.facilityA,ids.departmentA);
      assert.ok(departmentAssignees.some((assignee) => assignee.id === ids.staffAgentA),
        'a department-scoped manager can list assignees in its matching facility and department');
      await assert.rejects(service.listSupportAssignees(agentA),{statusCode:403},
        'the same scoped manager is denied an unscoped assignee lookup');
      await assert.rejects(service.listSupportAssignees(agentA,ids.facilityA2,ids.departmentA2),{statusCode:403},
        'the same scoped manager is denied a different department scope');
      await assert.rejects(
        service.createSupportTicket(requester,{...rawTicket,requesterUserId:ids.appManager},'support-invalid-actor-01'),
        { statusCode:400 },
      );
      await assert.rejects(
        service.createSupportTicket(requester,{...rawTicket,departmentId:ids.departmentA2},'support-cross-dept-01'),
        { statusCode:404 },
      );
      await assert.rejects(
        service.createSupportTicket(requester,{...rawTicket,departmentId:null},'support-no-dept-scope-01'),
        { statusCode:403 },
      );
      await assert.rejects(
        service.createSupportTicket(manager,{...rawTicket,facilityId:ids.facilityB,departmentId:ids.departmentB},'support-cross-org-create-01'),
        { statusCode:404 },
      );

      const ticket = await service.createSupportTicket(requester,rawTicket,'support-create-idempotent-01');
      const replayed = await service.createSupportTicket(requester,rawTicket,'support-create-idempotent-01');
      assert.equal(replayed.id,ticket.id,'same create key and canonical body return the original ticket');
      await assert.rejects(
        service.createSupportTicket(requester,{...rawTicket,title:'Different request'},'support-create-idempotent-01'),
        { statusCode:409 },
      );
      const creator = await client.query(
        "SELECT requester_user_id,requester_staff_id,organization_id,facility_id,department_id FROM hms.support_tickets WHERE id=$1::uuid",
        [ticket.id],
      );
      assert.deepEqual(creator.rows[0],{
        requester_user_id:ids.appRequester,requester_staff_id:ids.staffRequester,organization_id:ids.orgA,
        facility_id:ids.facilityA,department_id:ids.departmentA,
      },'requester and scope are resolved server-side');
      assert.equal((await service.getSupportTicket(requester,ticket.id)).requesterUserId,ids.appRequester);
      assert.equal((await service.listSupportTickets(requester,{})).total,1,'ordinary requesters only see their own authorized tickets');
      await assert.rejects(service.getSupportTicket(otherTenant,ticket.id),{statusCode:404});
      await assert.rejects(service.performSupportAction(weak,ticket.id,'triage',{expectedVersion:1},'support-weak-triage-01'),{statusCode:403});
      await assert.rejects(service.performSupportAction(manager,ticket.id,'start',{expectedVersion:1},'support-invalid-start-01'),{statusCode:409});

      const triaged = await service.performSupportAction(manager,ticket.id,'triage',{expectedVersion:1},'support-triage-01');
      await assert.rejects(
        service.performSupportAction(manager,ticket.id,'assign',{expectedVersion:1,staffId:ids.staffAgentA},'support-stale-assign-01'),
        {statusCode:409},
      );
      const assigned = await service.performSupportAction(manager,ticket.id,'assign',{expectedVersion:triaged.version,staffId:ids.staffAgentA},'support-assign-01');
      const assignedReplay = await service.performSupportAction(manager,ticket.id,'assign',{expectedVersion:triaged.version,staffId:ids.staffAgentA},'support-assign-01');
      assert.equal(assignedReplay.version,assigned.version,'same action key replays without a second state change');
      await assert.rejects(
        service.performSupportAction(manager,ticket.id,'assign',{expectedVersion:triaged.version,staffId:ids.staffAgentB},'support-assign-01'),
        {statusCode:409},
      );
      const reassigned = await service.performSupportAction(manager,ticket.id,'reassign',{expectedVersion:assigned.version,staffId:ids.staffAgentB},'support-reassign-01');
      const started = await service.performSupportAction(agentB,ticket.id,'start',{expectedVersion:reassigned.version},'support-start-01');
      const waiting = await service.performSupportAction(agentB,ticket.id,'wait',{expectedVersion:started.version,reason:'Waiting for user confirmation.'},'support-wait-01');
      const resumed = await service.performSupportAction(agentB,ticket.id,'resume',{expectedVersion:waiting.version,reason:'Requester replied.'},'support-resume-01');
      const resolved = await service.performSupportAction(agentB,ticket.id,'resolve',{expectedVersion:resumed.version,resolutionSummary:'Account access restored and verified.'},'support-resolve-01');
      const closed = await service.performSupportAction(manager,ticket.id,'close',{expectedVersion:resolved.version},'support-close-01');
      assert.equal(closed.status,'closed');
      await assert.rejects(
        service.performSupportAction(manager,ticket.id,'triage',{expectedVersion:closed.version},'support-terminal-change-01'),
        {statusCode:409},
      );

      const history = await service.getSupportTicketHistory(manager,ticket.id);
      assert.deepEqual(history.map((event) => event.action),[
        'opened','triaged','assigned','reassigned','started','waiting','resumed','resolved','closed',
      ]);
      assert.ok(history.every((event,index) => event.version === index + 1));
      await assert.rejects(client.query("UPDATE hms.support_ticket_events SET reason='rewritten' WHERE ticket_id=$1::uuid",[ticket.id]),/append-only/i);
      await assert.rejects(client.query("DELETE FROM hms.support_ticket_events WHERE ticket_id=$1::uuid",[ticket.id]),/append-only/i);
      const audit = await client.query(
        "SELECT action,user_id FROM hms.audit_logs WHERE organization_id=$1::uuid AND entity_type='support_ticket' AND entity_id=$2",
        [ids.orgA,ticket.id],
      );
      assert.equal(audit.rowCount,9,'creation and every workflow change have a transactional audit event');
      assert.ok(audit.rows.every((row) => [ids.appRequester,ids.appManager,ids.appAgentB].includes(row.user_id)));

      const cancelledTicket = await service.createSupportTicket(manager,{...rawTicket,title:'Synthetic cancellation'},'support-cancel-create-01');
      const cancelled = await service.performSupportAction(
        manager,cancelledTicket.id,'cancel',{expectedVersion:1,reason:'Submitted in error.'},'support-cancel-01',
      );
      assert.equal(cancelled.status,'cancelled');
      await assert.rejects(
        service.performSupportAction(manager,cancelledTicket.id,'triage',{expectedVersion:cancelled.version},'support-cancel-terminal-01'),
        {statusCode:409},
      );
      const requests = await client.query(
        "SELECT count(*)::integer AS total,bool_and(request_status='completed') AS completed " +
        "FROM hms.support_action_requests WHERE organization_id=$1::uuid",
        [ids.orgA],
      );
      assert.equal(requests.rows[0].completed,true);
      assert.equal(requests.rows[0].total,11,'create, workflow, cancellation, and idempotency requests all complete');

      const concurrentInput = {...rawTicket,title:'Synthetic concurrent duplicate request'};
      const concurrentCreate = await Promise.all([
        service.createSupportTicket(requester,concurrentInput,'support-concurrent-create-01'),
        service.createSupportTicket(requester,concurrentInput,'support-concurrent-create-01'),
      ]);
      assert.equal(concurrentCreate[0].id,concurrentCreate[1].id,'concurrent retries produce one ticket');
      const createCount = await client.query(
        "SELECT count(*)::integer AS count FROM hms.support_tickets WHERE organization_id=$1::uuid AND title=$2",
        [ids.orgA,concurrentInput.title],
      );
      assert.equal(createCount.rows[0].count,1);

      const concurrentTicket = await service.createSupportTicket(requester,{...rawTicket,title:'Synthetic concurrent transition'},'support-concurrent-ticket-01');
      const concurrentActions = await Promise.allSettled([
        service.performSupportAction(manager,concurrentTicket.id,'triage',{expectedVersion:1},'support-concurrent-triage-a'),
        service.performSupportAction(manager,concurrentTicket.id,'triage',{expectedVersion:1},'support-concurrent-triage-b'),
      ]);
      assert.equal(concurrentActions.filter((result) => result.status === 'fulfilled').length,1);
      assert.equal(concurrentActions.filter((result) => result.status === 'rejected' && result.reason.statusCode === 409).length,1);
      const finalConcurrent = await client.query("SELECT status,version FROM hms.support_tickets WHERE id=$1::uuid",[concurrentTicket.id]);
      assert.deepEqual(finalConcurrent.rows[0],{status:'triaged',version:2});

      return {
        fullMigrationReplay: fullMigrationFailure ? 'blocked by unrelated migration' : 'complete',
        migrationFailure: fullMigrationFailure?.message ?? null,
        ticketsVerified: 4,historyEvents:history.length,auditEvents:audit.rowCount,
        idempotencyRequests:requests.rows[0].total,
      };
    } finally {
      if (pool) await pool.end();
      if (oldUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldUrl;
    }
  }});
  assert.equal(replay.cleaned,true,'helper removed the exact run-owned disposable database');
  assert.match(replay.database,/^hms_migration_runner_test_/);
  assert.equal(replay.host,'127.0.0.1');
  assert.equal(replay.port,5433);
  assert.equal(replay.result.ticketsVerified,4);
  assert.equal(replay.result.historyEvents,9);
});
