import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const seedPath = path.join(root, 'database/clean-install-seeds/20260930_hargeisa_rbac_replay_prerequisites.sql');

test('Patient Visit read permissions are canonical catalog-only clean-install entries with a pinned seed checksum', async () => {
  const [permissionSource, seedBytes, manifestBytes] = await Promise.all([
    readFile(path.join(root, 'src/lib/permission-codes.ts'), 'utf8'),
    readFile(seedPath),
    readFile(path.join(root, 'database/clean-install-seeds/manifest.json')),
  ]);
  const seed = seedBytes.toString('utf8');
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const required = [
    { scope: 'PATIENTS', code: 'patients.read', name: 'Read Patients', module: 'patients' },
    { scope: 'APPOINTMENTS', code: 'appointments.read', name: 'Read Appointments', module: 'appointments' },
    { scope: 'ENCOUNTERS', code: 'encounters.read', name: 'Read Encounters', module: 'encounters' },
    { scope: 'LAB_RESULTS', code: 'lab_results.read', name: 'Read Laboratory Results', module: 'laboratory' },
  ];

  for (const permission of required) {
    assert.match(
      permissionSource,
      new RegExp(`${permission.scope}:\\s*\\{\\s*READ:\\s*'${permission.code.replace('.', '\\.')}\'`),
      `${permission.code} must remain the canonical application READ code`,
    );
  }

  const expectedBlock = seed.match(/expected_permission_codes CONSTANT text\[\] := ARRAY\[([\s\S]*?)\];/i)?.[1];
  assert.ok(expectedBlock, 'seed must declare its exact expected permission catalog');
  const expectedCodes = new Set([...expectedBlock.matchAll(/'([^']+)'/g)].map((match) => match[1]));
  for (const permission of required) {
    assert.ok(expectedCodes.has(permission.code), `${permission.code} must be in the seed postcondition list`);
    const row = new RegExp(
      `\\('${permission.code.replace('.', '\\.')}',\\s*'${permission.name}',\\s*'${permission.module}',\\s*'Synthetic clean-install migration prerequisite'\\)`,
    );
    assert.match(seed, row, `${permission.code} must have the expected catalog metadata`);
  }

  const addedCodes = ['appointments.read', 'lab_results.read'];
  for (const arrayName of ['required_admin_grants', 'required_verifier_grants']) {
    const block = seed.match(new RegExp(`${arrayName} CONSTANT text\\[\\] := ARRAY\\[([\\s\\S]*?)\\];`, 'i'))?.[1];
    assert.ok(block, `seed must retain its ${arrayName} grant list`);
    for (const code of addedCodes) {
      assert.doesNotMatch(block, new RegExp(`'${code.replace('.', '\\.')}\\s*'`), `${code} is catalog-only, not a seed role grant`);
    }
  }
  assert.doesNotMatch(seed, /INSERT\s+INTO\s+hms\.user_roles/i, 'clean-install prerequisite seed must not assign users to roles');

  const seedManifestEntry = manifest.seeds.find((entry) => entry.filename === path.basename(seedPath));
  assert.ok(seedManifestEntry, 'manifest must include this seed');
  const actualHash = createHash('sha256').update(seedBytes).digest('hex');
  assert.equal(seedManifestEntry.sha256, actualHash, 'manifest checksum must match the exact seed bytes');
});
