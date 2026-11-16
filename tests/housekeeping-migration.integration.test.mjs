import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { discoverCleanInstallSeeds, readBaseline, verifyDatabaseIdentity } from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

function stripPgDumpClientDirectives(source) {
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

test('Housekeeping migration applies to the pinned baseline with its documented composite-scope prerequisites', {
  skip: !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const seedDiscovery = await discoverCleanInstallSeeds({ baselineInfo });
  const artifactUrl = new URL(`../${seedDiscovery.manifest.baseline.schemaArtifact}`, import.meta.url);
  const baselineSql = stripPgDumpClientDirectives((await readFile(artifactUrl)).toString('utf8'));
  const migrationSql = (await readFile(new URL('../database/migrations/20261008_housekeeping_workflow.sql', import.meta.url))).toString('utf8');

  const replay = await withDisposablePostgres({ action: async ({ client, target }) => {
    const identity = await verifyDatabaseIdentity(client, target);
    assert.ok(identity.serverAddress === '127.0.0.1/32' || identity.serverAddress === '::1/128');
    await client.query('BEGIN');
    try { await client.query(baselineSql); await client.query('COMMIT'); }
    catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }

    // These composite keys are prerequisites supplied by the next schema workflow migration.
    await client.query(`
      CREATE UNIQUE INDEX housekeeping_test_facility_scope_uq ON hms.facilities(id, organization_id);
      CREATE UNIQUE INDEX housekeeping_test_department_scope_uq ON hms.departments(id, facility_id);
      CREATE UNIQUE INDEX housekeeping_test_location_scope_uq ON hms.locations(id, facility_id);
      CREATE UNIQUE INDEX housekeeping_test_staff_scope_uq ON hms.staff(id, organization_id);
      CREATE UNIQUE INDEX housekeeping_test_staff_actor_scope_uq ON hms.staff(id, organization_id, user_id);
    `);
    await client.query(migrationSql);

    const objects = await client.query(`
      SELECT
        (SELECT count(*)::integer FROM pg_tables WHERE schemaname='hms' AND tablename = ANY($1::text[])) AS tables,
        (SELECT count(*)::integer FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
          JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='hms' AND NOT t.tgisinternal
          AND t.tgname IN ('housekeeping_tasks_guard','housekeeping_task_events_append_only',
            'housekeeping_task_event_required','housekeeping_action_requests_guard')) AS triggers,
        (SELECT count(*)::integer FROM hms.permissions WHERE code LIKE 'housekeeping.%') AS permissions,
        (SELECT count(*)::integer FROM hms.role_permissions rp JOIN hms.permissions p ON p.id=rp.permission_id
          WHERE p.code LIKE 'housekeeping.%') AS grants
    `, [['housekeeping_action_requests', 'housekeeping_tasks', 'housekeeping_task_events']]);
    assert.deepEqual(objects.rows[0], { tables: 3, triggers: 4, permissions: 7, grants: 0 });
    return { tables: objects.rows[0].tables, triggers: objects.rows[0].triggers };
  }});

  assert.equal(replay.cleaned, true, 'only the run-owned disposable database was removed');
  assert.deepEqual(replay.result, { tables: 3, triggers: 4 });
});
