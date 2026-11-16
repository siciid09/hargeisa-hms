import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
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

const id = () => randomUUID();
const databaseAvailable = Boolean(process.env.HMS_MIGRATION_TEST_PROVISIONING_URL);

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) {
    throw new Error('The approved schema artifact contains an unsupported psql client directive.');
  }
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

test('Notifications V1 enforces scope, idempotency, read lifecycle, and audit on PostgreSQL 17', {
  skip: !databaseAvailable && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no disposable database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const seedDiscovery = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const artifact = await readFile(new URL(`../${seedDiscovery.manifest.baseline.schemaArtifact}`, import.meta.url));
  assert.equal(sha256(artifact), seedDiscovery.manifest.baseline.schemaArtifactSha256);
  const priorDatabaseUrl = process.env.DATABASE_URL;
  const priorCaFile = process.env.DATABASE_CA_FILE;
  let pool;

  try {
    const replay = await withDisposablePostgres({ action: async ({ client, target, targetUrl, runId }) => {
      await client.query('BEGIN');
      try { await client.query(stripPgDumpClientDirectives(artifact.toString('utf8'))); await client.query('COMMIT'); }
      catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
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

      const orgA = id(), orgB = id();
      const facilityA = id(), facilityA2 = id(), facilityB = id();
      const departmentA = id(), departmentA2 = id(), departmentB = id();
      const appActor = id(), authActor = id(), staffActor = id();
      const appRecipient = id(), authRecipient = id(), staffRecipient = id();
      const appOther = id(), authOther = id(), staffOther = id();
      const appExternal = id(), authExternal = id(), staffExternal = id();
      const createRole = id(), recipientRole = id();

      await client.query(`INSERT INTO hms.organizations(id,name) VALUES ($1,'Notifications synthetic A'),($2,'Notifications synthetic B')`, [orgA, orgB]);
      await client.query(`
        INSERT INTO hms.facilities(id,organization_id,code,name) VALUES
          ($1,$2,$3,'Notifications facility A'),($4,$2,$5,'Notifications facility A2'),($6,$7,$8,'Notifications facility B')
      `, [facilityA, orgA, `NFA-${facilityA.slice(0, 7)}`, facilityA2, `NFA2-${facilityA2.slice(0, 6)}`, facilityB, orgB, `NFB-${facilityB.slice(0, 7)}`]);
      await client.query(`
        INSERT INTO hms.departments(id,facility_id,code,name) VALUES
          ($1,$2,$3,'Notifications department A'),($4,$2,$5,'Notifications department A2'),($6,$7,$8,'Notifications department B')
      `, [departmentA, facilityA, `NDA-${departmentA.slice(0, 6)}`, departmentA2, `NDA2-${departmentA2.slice(0, 5)}`, departmentB, facilityB, `NDB-${departmentB.slice(0, 6)}`]);
      await client.query(`
        INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES
          ($1,$2,$3,'active'),($4,$5,$6,'active'),($7,$8,$9,'active'),($10,$11,$12,'active')
      `, [appActor, authActor, `notification-actor-${appActor.slice(0, 7)}`, appRecipient, authRecipient, `notification-recipient-${appRecipient.slice(0, 7)}`, appOther, authOther, `notification-other-${appOther.slice(0, 7)}`, appExternal, authExternal, `notification-external-${appExternal.slice(0, 7)}`]);
      await client.query(`
        INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status) VALUES
          ($1,$2,$3,$4,'Notification','Actor','active'),($5,$2,$6,$7,'Notification','Recipient','active'),
          ($8,$2,$9,$10,'Notification','Other','active'),($11,$12,$13,$14,'Notification','External','active')
      `, [staffActor, orgA, appActor, `NA-${staffActor.slice(0, 7)}`, staffRecipient, appRecipient, `NR-${staffRecipient.slice(0, 7)}`, staffOther, appOther, `NO-${staffOther.slice(0, 7)}`, staffExternal, orgB, appExternal, `NE-${staffExternal.slice(0, 7)}`]);
      await client.query(`INSERT INTO hms.staff_department_assignments(staff_id,department_id,active) VALUES ($1,$2,true)`, [staffRecipient, departmentA]);

      await client.query(`
        INSERT INTO hms.roles(id,organization_id,code,name,active) VALUES
          ($1,$2,$3,'Notifications Create Scoped',true),($4,$2,$5,'Notifications Recipient Scoped',true)
      `, [createRole, orgA, `notifications-create-${createRole.slice(0, 6)}`, recipientRole, `notifications-recipient-${recipientRole.slice(0, 6)}`]);
      await client.query(`
        INSERT INTO hms.role_permissions(role_id,permission_id)
        SELECT $1::uuid,id FROM hms.permissions WHERE code='notifications.create'
        UNION ALL
        SELECT $2::uuid,id FROM hms.permissions WHERE code IN ('notifications.read','notifications.update')
      `, [createRole, recipientRole]);
      await client.query(`
        INSERT INTO hms.user_roles(user_id,role_id,facility_id,department_id,active) VALUES
          ($1,$2,$3,$4,true),($5,$6,$3,$4,true)
      `, [appActor, createRole, facilityA, departmentA, appRecipient, recipientRole]);

      process.env.DATABASE_URL = targetUrl;
      process.env.DATABASE_CA_FILE = path.resolve('.local-certs/prod-ca-2021.crt');
      const database = await import('../src/lib/database.ts');
      pool = database.pool;
      try {
      const notifications = await import('../src/modules/notifications/notifications.service.ts');
      const { checkPermissionService } = await import('../src/modules/rbac/authorization.service.ts');
      const actorAuth = { userId: authActor, organizationId: orgA, organizationName: 'Notifications synthetic A', role: 'notifications-create', roleName: 'Notifications Create Scoped' };
      const recipientAuth = { userId: authRecipient, organizationId: orgA, organizationName: 'Notifications synthetic A', role: 'notifications-recipient', roleName: 'Notifications Recipient Scoped' };
      const otherAuth = { userId: authOther, organizationId: orgA, organizationName: 'Notifications synthetic A', role: 'none', roleName: 'None' };
      const externalAuth = { userId: authExternal, organizationId: orgB, organizationName: 'Notifications synthetic B', role: 'none', roleName: 'None' };

      const allowedCreate = await checkPermissionService({ auth: actorAuth, permission: 'notifications.create', facilityId: facilityA, departmentId: departmentA });
      const deniedCreateOtherFacility = await checkPermissionService({ auth: actorAuth, permission: 'notifications.create', facilityId: facilityA2, departmentId: departmentA2 });
      const allowedRead = await checkPermissionService({ auth: recipientAuth, permission: 'notifications.read', facilityId: facilityA, departmentId: departmentA });
      const deniedReadOtherDepartment = await checkPermissionService({ auth: recipientAuth, permission: 'notifications.read', facilityId: facilityA, departmentId: departmentA2 });
      const deniedReadOtherOrganization = await checkPermissionService({ auth: recipientAuth, permission: 'notifications.read', facilityId: facilityB });
      assert.equal(allowedCreate.allowed, true, 'creator has the catalogued notification creation permission in the assigned scope');
      assert.equal(deniedCreateOtherFacility.allowed, false, 'creator cannot create notifications in another facility/department');
      assert.equal(allowedRead.allowed, true, 'recipient has the read permission in the assigned scope');
      assert.equal(deniedReadOtherDepartment.allowed, false, 'recipient cannot read another department scope');
      assert.equal(deniedReadOtherOrganization.allowed, false, 'recipient cannot read another organization scope');

      const input = {
        recipientUserId: appRecipient,
        facilityId: facilityA,
        departmentId: departmentA,
        notificationType: 'appointments.reminder',
        priority: 'high',
        title: 'Upcoming appointment',
        body: 'A scheduled appointment is approaching.',
        sourceDomain: 'appointments',
        sourceEntityType: 'appointment',
        sourceEntityId: id(),
        actionPath: '/appointments',
        actionLabel: 'Open appointments',
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      };
      const created = await notifications.createNotification(actorAuth, input, 'notification-create-one');
      assert.equal(created.replayed, false);
      assert.equal(created.notification.status, 'unread');
      assert.equal(created.notification.readAt, null);
      assert.equal(created.notification.facilityId, facilityA);
      assert.equal(created.notification.recipientDepartmentId, departmentA);
      assert.equal(created.notification.title, input.title);

      const retried = await notifications.createNotification(actorAuth, input, 'notification-create-one');
      assert.equal(retried.replayed, true, 'same key and same payload returns the stored notification');
      assert.equal(retried.notification.id, created.notification.id);
      await assert.rejects(
        notifications.createNotification(actorAuth, { ...input, title: 'Changed payload' }, 'notification-create-one'),
        (error) => error.statusCode === 409 && /different notification/.test(error.message),
      );

      const concurrentInput = { ...input, title: 'Concurrent retry test', sourceEntityId: id() };
      const concurrentResults = await Promise.all([
        notifications.createNotification(actorAuth, concurrentInput, 'notification-concurrent-key'),
        notifications.createNotification(actorAuth, concurrentInput, 'notification-concurrent-key'),
      ]);
      assert.equal(concurrentResults[0].notification.id, concurrentResults[1].notification.id, 'concurrent retries create one notification');
      assert.equal(concurrentResults.filter((result) => !result.replayed).length, 1);

      const foreignFacilityInput = { ...input, facilityId: facilityB, departmentId: departmentB, sourceEntityId: id() };
      await assert.rejects(notifications.createNotification(actorAuth, foreignFacilityInput, 'notification-cross-org'), (error) => error.statusCode === 400);
      const unassignedDepartmentInput = { ...input, departmentId: departmentA2, sourceEntityId: id() };
      await assert.rejects(notifications.createNotification(actorAuth, unassignedDepartmentInput, 'notification-unassigned-department'), (error) => error.statusCode === 400);
      const departmentScope = await notifications.getNotificationScope(recipientAuth, created.notification.id);
      assert.deepEqual(departmentScope, { facilityId: facilityA, departmentId: departmentA });
      assert.equal(await notifications.getNotificationScope(otherAuth, created.notification.id), null, 'same-organization account cannot resolve another recipient notification');
      assert.equal(await notifications.getNotificationScope(externalAuth, created.notification.id), null, 'another organization cannot resolve the notification');
      await assert.rejects(notifications.getNotification(otherAuth, created.notification.id), (error) => error.statusCode === 404);
      await assert.rejects(notifications.markNotificationRead(otherAuth, created.notification.id), (error) => error.statusCode === 404);
      await assert.rejects(notifications.getNotification(externalAuth, created.notification.id), (error) => error.statusCode === 404);

      const scopes = await notifications.listNotificationScopeCandidates(recipientAuth);
      assert.deepEqual(scopes, [{ facilityId: facilityA, departmentId: departmentA }]);
      const inbox = await notifications.listNotifications(recipientAuth, scopes, { limit: 10, offset: 0 });
      assert.equal(inbox.total, 2);
      assert.equal(inbox.unreadCount, 2);
      assert.equal(inbox.items.length, 2);
      const unreadInbox = await notifications.listNotifications(recipientAuth, scopes, { limit: 10, offset: 0, status: 'unread' });
      assert.equal(unreadInbox.total, 2);
      assert.ok(unreadInbox.items.every((notification) => notification.status === 'unread'));
      assert.equal(await notifications.unreadNotificationCount(recipientAuth, scopes), 2);
      const otherInbox = await notifications.listNotifications(otherAuth, [], { limit: 10, offset: 0 });
      assert.equal(otherInbox.total, 0);

      const read = await notifications.markNotificationRead(recipientAuth, created.notification.id);
      assert.equal(read.status, 'read');
      assert.ok(read.readAt, 'database generates the read timestamp');
      assert.ok(Math.abs(Date.now() - Date.parse(read.readAt)) < 10000);
      assert.equal(read.version, created.notification.version + 1);
      const repeatedRead = await notifications.markNotificationRead(recipientAuth, created.notification.id);
      assert.equal(repeatedRead.readAt, read.readAt, 'repeated read action does not replace the server timestamp');
      assert.equal(repeatedRead.version, read.version);
      assert.equal(await notifications.unreadNotificationCount(recipientAuth, scopes), 1);
      const readInbox = await notifications.listNotifications(recipientAuth, scopes, { limit: 10, offset: 0, status: 'read' });
      assert.equal(readInbox.total, 1);
      assert.equal(readInbox.unreadCount, 1, 'the unread badge remains global to authorized scopes when history is filtered');
      assert.equal(readInbox.items[0].id, created.notification.id);

      const audit = await pool.query(`
        SELECT action, entity_id, user_id
        FROM hms.audit_logs
        WHERE organization_id = $1 AND entity_type = 'notification'
          AND entity_id = ANY($2::uuid[])
        ORDER BY action, entity_id
      `, [orgA, [created.notification.id, concurrentResults[0].notification.id]]);
      assert.equal(audit.rows.filter((row) => row.action === 'notification.created').length, 2, 'creation and retry share the original audit event');
      assert.equal(audit.rows.filter((row) => row.action === 'notification.read').length, 1, 'read transition is audited once');
      assert.ok(audit.rows.filter((row) => row.action === 'notification.created').every((row) => row.user_id === appActor), 'audit actor is resolved from the authenticated account');
      assert.ok(audit.rows.filter((row) => row.action === 'notification.read').every((row) => row.user_id === appRecipient), 'read audit actor is the authenticated recipient');

      await assert.rejects(
        pool.query(`UPDATE hms.notifications SET title='Edited by direct update' WHERE id=$1`, [created.notification.id]),
        (error) => error.code === '55000',
      );
      await assert.rejects(
        pool.query(`
          INSERT INTO hms.notifications(organization_id,facility_id,recipient_user_id,recipient_staff_id,
            recipient_department_id,notification_type,title,body,priority,status)
          VALUES($1,$2,$3,$4,$5,'test.invalid','Invalid priority test','body','critical','unread')
        `, [orgA, facilityA, appRecipient, staffRecipient, departmentA]),
        (error) => error.code === '23514',
      );
      await assert.rejects(
        pool.query(`
          INSERT INTO hms.notifications(organization_id,facility_id,recipient_user_id,recipient_staff_id,
            recipient_department_id,notification_type,title,body,priority,status)
          VALUES($1,$2,$3,$4,$5,'test.invalid','Mismatched recipient test','body','normal','unread')
        `, [orgA, facilityA, appRecipient, staffOther, departmentA]),
        (error) => error.code === '23503',
      );

      const verified = await pool.query(`
        SELECT
          (SELECT count(*)::integer FROM hms.notifications WHERE organization_id=$1 AND status='unread') AS unread,
          (SELECT count(*)::integer FROM hms.notifications_action_requests WHERE organization_id=$1 AND status='completed') AS completed_requests,
          (SELECT count(*)::integer FROM hms.audit_logs WHERE organization_id=$1 AND entity_type='notification') AS audit_events
      `, [orgA]);
      assert.deepEqual(verified.rows[0], { unread: 1, completed_requests: 2, audit_events: 3 });
      return { target: target.database, port: target.port, runId };
      } finally {
        if (pool) await pool.end().catch(() => {});
        pool = undefined;
      }
    } });
    assert.equal(replay.cleaned, true);
    assert.equal(replay.port, 5433);
    assert.match(replay.database, /^hms_migration_runner_test_/);
  } finally {
    if (pool) await pool.end();
    if (priorDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = priorDatabaseUrl;
    if (priorCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = priorCaFile;
  }
});
