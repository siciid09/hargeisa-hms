// Source-contract test (no database): every SQL template in src/modules that aliases
// hms.staff as `s` must only reference real hms.staff columns. Regression for the
// Staff Scheduling 500s caused by `s.staff_number` (the column is employee_number).
// Column list comes from the committed baseline schema capture; columns added by later
// forward migrations can be listed in ADDED_LATER.
//
// Run:
//   node --test tests/staff-column-references.test.mjs
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

const root = process.cwd();
const capture = JSON.parse((await readFile(path.join(root, 'tests/reports/hms-live-schema-capture-2026-09-30.json'), 'utf8')).replace(/^﻿/, ''));
const ADDED_LATER = [];
const STAFF_COLUMNS = new Set([
  ...capture.inventory.columns.filter((column) => column.table === 'staff').map((column) => column.name),
  ...ADDED_LATER,
]);

async function sourceFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await sourceFiles(full));
    else if (/\.ts$/.test(entry.name)) out.push(full);
  }
  return out;
}

test('baseline capture lists hms.staff columns', () => {
  assert.ok(STAFF_COLUMNS.has('employee_number'));
  assert.ok(!STAFF_COLUMNS.has('staff_number'));
});

test('queries aliasing hms.staff as s reference only existing columns', async () => {
  const problems = [];
  for (const file of await sourceFiles(path.join(root, 'src/modules'))) {
    const source = await readFile(file, 'utf8');
    for (const literal of source.matchAll(/`([^`]*)`/g)) {
      const sql = literal[1];
      if (!/\bhms\.staff\s+(?:AS\s+)?s\b(?!\.)/i.test(sql)) continue;
      // Skip templates that also bind `s` to another relation.
      if ((sql.match(/\bhms\.[a-z_]+\s+(?:AS\s+)?s\b(?!\.)/gi) ?? []).length > 1) continue;
      for (const ref of sql.matchAll(/(?<![a-z0-9_.])s\.([a-z_][a-z0-9_]*)/g)) {
        if (ref[1] === '*') continue;
        if (!STAFF_COLUMNS.has(ref[1])) problems.push(`${path.relative(root, file)}: s.${ref[1]}`);
      }
    }
  }
  assert.deepEqual([...new Set(problems)], []);
});
