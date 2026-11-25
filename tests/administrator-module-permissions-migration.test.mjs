// Source-contract test (no database) for
// database/migrations/20261019_administrator_implemented_module_permissions.sql.
//
// - every code the migration creates or grants is actually enforced by server code
//   (no stale or invented codes);
// - every code of the covered modules that server code enforces is covered by the
//   migration or listed as a deliberate exclusion;
// - deliberate exclusions (safety overrides, destructive, cross-tenant, maternity and
//   surgery) are never granted.
//
// Run:
//   node --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/administrator-module-permissions-migration.test.mjs
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';

const root = process.cwd();
const migration = await readFile(path.join(root, 'database/migrations/20261019_administrator_implemented_module_permissions.sql'), 'utf8');

function valuesBlock(table) {
  const start = migration.indexOf(`INSERT INTO ${table}`);
  assert.ok(start >= 0, `missing INSERT INTO ${table}`);
  const end = migration.indexOf(';', start);
  return migration.slice(start, end);
}
const newCodes = [...valuesBlock('admin_module_permissions_new').matchAll(/\(\s*'([a-z0-9_.]+)'/g)].map((m) => m[1]);
const existingCodes = [...valuesBlock('admin_module_permissions_existing').matchAll(/\('([a-z0-9_.]+)'\)/g)].map((m) => m[1]);
const granted = new Set([...newCodes, ...existingCodes]);
// Later permissions given to the Administrator by 20261202_blood_ambulance_gas_access.sql (owner decision 2026-11-25).
const later = await readFile(path.join(root, 'database/migrations/20261202_blood_ambulance_gas_access.sql'), 'utf8');
for (const m of later.matchAll(/\('admin', '([a-z0-9_.]+)'\)/g)) granted.add(m[1]);

const EXCLUDED = new Set([
  'inventory.fefo_override', 'blood_issues.emergency', 'organizations.create',
  'permissions.delete', 'transfer_handovers.delete',
]);
const EXCLUDED_PREFIXES = [
  'anesthesia', 'antenatal', 'deliveries', 'labor', 'newborns', 'postpartum',
  'operating_theatres', 'postop_recoveries', 'preop_assessments', 'surgery_procedures',
];
const COVERED_PREFIXES = [
  'ambulance', 'attendance', 'blood_', 'dietary', 'housekeeping', 'icu_', 'leave_requests',
  'medical_gas', 'gas_cylinder_movements', 'notifications', 'staff_scheduling',
];

async function sourceFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await sourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

async function enforcedCodes() {
  const { PERMISSIONS } = await import(pathToFileURL(path.join(root, 'src/lib/permission-codes.ts')).href);
  const byPath = new Map();
  (function walk(obj, prefix) {
    for (const [key, value] of Object.entries(obj)) {
      const p = prefix ? `${prefix}.${key}` : key;
      if (typeof value === 'string') byPath.set(p, value); else walk(value, p);
    }
  })(PERMISSIONS, '');
  const catalog = new Set(byPath.values());
  const files = [
    ...await sourceFiles(path.join(root, 'src/modules')),
    ...await sourceFiles(path.join(root, 'src/app/api')),
    ...await sourceFiles(path.join(root, 'src/lib')),
  ].filter((file) => !file.endsWith('permission-codes.ts'));
  const used = new Set();
  const notCheck = /\b(audit|idempotent|startIdempotentAction|mutate)\s*\(|action\s*:/;
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    for (const m of source.matchAll(/PERMISSIONS((?:\.[A-Z0-9_]+)+)/g)) {
      const code = byPath.get(m[1].slice(1));
      if (code) used.add(code);
    }
    for (const m of source.matchAll(/['"`]([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)['"`]/g)) {
      const lineStart = source.lastIndexOf('\n', m.index) + 1;
      const lineEnd = source.indexOf('\n', m.index);
      const line = source.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
      if (notCheck.test(line)) continue;
      if (catalog.has(m[1]) || /requirePermission|requireAnyPermission|hasPermission|authorize/.test(line)) used.add(m[1]);
    }
  }
  return used;
}

const enforced = await enforcedCodes();

test('migration lists are non-empty, unique and disjoint', () => {
  assert.ok(newCodes.length > 0 && existingCodes.length > 0);
  assert.equal(new Set(newCodes).size, newCodes.length);
  assert.equal(new Set(existingCodes).size, existingCodes.length);
  for (const code of newCodes) assert.ok(!existingCodes.includes(code), `${code} listed twice`);
});

test('every created or granted code is enforced by server code', () => {
  const stale = [...granted].filter((code) => !enforced.has(code));
  assert.deepEqual(stale, []);
});

test('no excluded code is created or granted', () => {
  for (const code of granted) {
    assert.ok(!EXCLUDED.has(code), `${code} is a deliberate exclusion`);
    assert.ok(!EXCLUDED_PREFIXES.some((prefix) => code.startsWith(`${prefix}.`)), `${code} belongs to an excluded module`);
  }
});

test('every enforced code of the covered modules is granted or deliberately excluded', () => {
  // Covered-module codes the Administrator already held before this migration
  // (snapshot of the live database on 2026-11-17).
  const alreadyGranted = new Set([
    'blood_crossmatches.create', 'blood_crossmatches.read', 'blood_crossmatches.update',
    'blood_donations.create', 'blood_donations.delete', 'blood_donations.read', 'blood_donations.update',
    'blood_donors.create', 'blood_donors.read', 'blood_donors.update',
    'blood_issues.create', 'blood_issues.read', 'blood_issues.update',
    'blood_requests.create', 'blood_requests.read', 'blood_requests.update',
    'blood_units.create', 'blood_units.read', 'blood_units.update',
  ]);
  const uncovered = [...enforced]
    .filter((code) => COVERED_PREFIXES.some((prefix) => code.startsWith(prefix)))
    .filter((code) => !granted.has(code) && !EXCLUDED.has(code) && !alreadyGranted.has(code));
  assert.deepEqual(uncovered, []);
});

test('grants target only the Hargeisa Administrator role and never user roles', () => {
  assert.match(migration, /r\.code = 'admin' AND r\.name = 'Administrator'/);
  assert.match(migration, /r\.is_system_role = false/);
  assert.doesNotMatch(migration, /INSERT INTO hms\.user_roles|UPDATE hms\.|DELETE FROM hms\./);
  assert.match(migration, /^BEGIN;/m);
  assert.match(migration, /^COMMIT;/m);
});
