// Source-contract test (no database) for 20261021_audit_log_immutability.sql and for
// application code: audit_logs is append-only, with no bypass, and the app never
// updates or deletes audit rows.
//
// Run:
//   node --test tests/audit-log-immutability-migration.test.mjs
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

const migration = await readFile('database/migrations/20261021_audit_log_immutability.sql', 'utf8');

test('row triggers reject UPDATE and DELETE; a statement trigger rejects TRUNCATE', () => {
  assert.match(migration, /BEFORE UPDATE OR DELETE ON hms\.audit_logs\s+FOR EACH ROW EXECUTE FUNCTION hms\.reject_audit_log_change\(\)/);
  assert.match(migration, /BEFORE TRUNCATE ON hms\.audit_logs\s+FOR EACH STATEMENT EXECUTE FUNCTION hms\.reject_audit_log_change\(\)/);
  assert.doesNotMatch(migration, /BEFORE INSERT/);
});

test('the guard has no session-setting bypass and a pinned search_path', () => {
  assert.doesNotMatch(migration, /current_setting/i);
  assert.match(migration, /SET search_path = pg_catalog/);
  assert.match(migration, /RAISE EXCEPTION 'hms\.audit_logs is append-only/);
});

test('the migration verifies both triggers are enabled before commit', () => {
  assert.match(migration, /tgenabled = 'O'/);
  assert.match(migration, /^BEGIN;/m);
  assert.match(migration, /^COMMIT;/m);
});

test('application code never updates, deletes or truncates audit rows', async () => {
  async function files(dir) {
    const out = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...await files(full));
      else if (/\.(ts|tsx|mjs|js)$/.test(entry.name)) out.push(full);
    }
    return out;
  }
  const offenders = [];
  for (const file of await files('src')) {
    if (/(UPDATE|DELETE\s+FROM|TRUNCATE(\s+TABLE)?)\s+hms\.audit_logs/i.test(await readFile(file, 'utf8'))) offenders.push(file);
  }
  assert.deepEqual(offenders, []);
});
