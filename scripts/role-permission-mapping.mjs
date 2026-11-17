// Expands database/role-permission-mapping.json into { roleCode: [permissionCodes] } and,
// with --summary, prints a per-role table. Used by the migration contract test and to
// review the mapping. Pure: no database access.
//
//   node scripts/role-permission-mapping.mjs --summary
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function loadRoleMapping(file = path.join(ROOT, 'database/role-permission-mapping.json')) {
  const spec = JSON.parse(await readFile(file, 'utf8'));
  if (spec.formatVersion !== 1) throw new Error('Unsupported role mapping format.');
  const roles = {};
  for (const [code, role] of Object.entries(spec.roles)) {
    const codes = new Set();
    for (const group of role.groups) {
      if (!spec.groups[group]) throw new Error(`Role ${code} references unknown group ${group}.`);
      for (const permission of spec.groups[group]) codes.add(permission);
    }
    for (const permission of role.permissions) codes.add(permission);
    for (const permission of codes) {
      if (/\.delete$/.test(permission)) throw new Error(`Role ${code} must not receive ${permission}.`);
      if (/^(roles|permissions|users|organizations)\./.test(permission)) throw new Error(`Role ${code} must not receive administration permission ${permission}.`);
    }
    roles[code] = { name: role.name, create: role.create, description: role.description ?? null, permissions: [...codes].sort() };
  }
  return roles;
}

function moduleOf(code) {
  const prefix = code.split('.')[0];
  const groups = [
    ['Patients & visits', /^(patients|encounters|encounter_|appointments|queues|queue_entries|provider_schedules|referrals|triage)/],
    ['Clinical record', /^(allergies|conditions|clinical_notes|observations|procedures|care_plan|clinical_handovers)/],
    ['Orders & results', /^(lab_|specimens|imaging_|service_requests)/],
    ['Medication', /^(medication|medications)/],
    ['Nursing', /^(nursing_|intake_output|wounds)/],
    ['Inpatient', /^(admissions|bed_assignments|beds|wards|rooms|locations|discharges|patient_transfers|icu_)/],
    ['Blood bank', /^blood_/],
    ['Emergency', /^emergency_/],
    ['Pharmacy stock', /^(inventory_|stock_)/],
    ['Billing & insurance', /^(billing|claims|patient_coverages|payers|insurance_)/],
    ['Support services', /^(dietary|housekeeping)/],
    ['Directory & alerts', /^(staff|departments|facilities|notifications)/],
  ];
  return (groups.find(([, re]) => re.test(prefix)) ?? ['Other'])[0];
}

export function summarize(roles) {
  return Object.entries(roles).map(([code, role]) => {
    const write = role.permissions.filter((p) => !/\.read$/.test(p));
    const modules = new Map();
    for (const p of role.permissions) {
      const m = moduleOf(p);
      const entry = modules.get(m) ?? { read: false, write: false };
      if (/\.read$/.test(p)) entry.read = true; else entry.write = true;
      modules.set(m, entry);
    }
    return { code, name: role.name, isNew: role.create, total: role.permissions.length, write: write.length,
      modules: [...modules.entries()].map(([m, e]) => `${m}${e.write ? '' : ' (view)'}`).join(', ') };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const roles = await loadRoleMapping();
  if (process.argv.includes('--json')) console.log(JSON.stringify(roles));
  else for (const row of summarize(roles)) console.log(`${row.code}${row.isNew ? ' (new)' : ''} | ${row.total} perms (${row.write} write) | ${row.modules}`);
}
