// Dashboard metric rules (no database): what each headline number counts.
//
// Run:
//   node --experimental-test-module-mocks --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/dashboard-accuracy.test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';

process.env.SUPABASE_URL ??= 'http://127.0.0.1:1';
const sourceUrl = (relativePath) => pathToFileURL(path.resolve(process.cwd(), relativePath)).href;
const ORG = 'a1000000-0000-4000-8000-0000000000a1';
const calls = [];
mock.module(sourceUrl('src/lib/database.ts'), {
  namedExports: { query: async (text, values) => { calls.push({ text, values }); return { rows: [] }; }, transaction: async (fn) => fn({}) },
});
const repo = await import('../src/modules/dashboard/dashboard.repository.ts');
const all = { todayAppointments: true, activePatients: true, activeStaff: true, providers: true, departments: true, facilities: true };
const perms = { patients: true, staff: true, departments: true };
const section = (sql, alias) => sql.slice(0, sql.indexOf(`AS ${alias}`)).split('CASE WHEN').pop();

test("today's appointments exclude cancelled, keep rescheduled/completed/no-show", async () => {
  calls.length = 0;
  await repo.getDashboardMetrics(ORG, all);
  const today = section(calls[0].text, '"todayAppointments"');
  assert.match(today, /LOWER\(a\.status\) <> 'cancelled' AND a\.cancelled_at IS NULL/);
  assert.doesNotMatch(today, /rescheduled|no_show|completed/);
});

test('active staff uses the canonical employment rule (case, whitespace, termination date)', async () => {
  calls.length = 0;
  await repo.getDashboardMetrics(ORG, all);
  const staff = section(calls[0].text, '"activeStaff"');
  assert.match(staff, /lower\(btrim\(s\.employment_status\)\) = 'active'/);
  assert.match(staff, /termination_date/);
});

test('departments and facilities count active records only', async () => {
  calls.length = 0;
  await repo.getDashboardMetrics(ORG, all);
  assert.match(section(calls[0].text, 'departments'), /d\.active AND f\.active/);
  assert.match(section(calls[0].text, 'facilities'), /f\.active/);
});

test('schedule lists agree with the count; upcoming excludes finished visits', async () => {
  calls.length = 0;
  await repo.getTodaySchedule(ORG, perms);
  await repo.getUpcomingAppointments(ORG, perms);
  assert.ok(calls[0].text.includes(repo.LIVE_APPOINTMENT_SQL));
  assert.ok(calls[1].text.includes(repo.LIVE_APPOINTMENT_SQL));
  assert.match(calls[1].text, /NOT IN \('completed', 'no_show'\)/);
  for (const c of calls) assert.equal(c.values[0], ORG);
});
