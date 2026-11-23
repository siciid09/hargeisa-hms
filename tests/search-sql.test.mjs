// B8: one search rule for every search box. Name words match any part of the full name (so "moh"
// finds Mohamed/Mohumed and "mohamed ahmed" finds the full name); digits match anywhere in the MRN
// or a phone, ignoring spaces and "+" ("7847" finds +252 63 907 847).
//
// Run (unit):  node --experimental-loader ./tests/helpers/dietary-ts-loader.mjs --test tests/search-sql.test.mjs
// With HMS_SEARCH_SQL_LIVE=1 it also runs the SQL read-only against the configured database.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

const { patientSearchSql, wordsMatchSql } = await import('../src/lib/search-sql.ts');

test('patient search SQL: words, digits, wildcards and clan', () => {
  const sql = patientSearchSql('p', '$2');
  assert.ok(sql.includes(String.raw`regexp_split_to_table(btrim($2::text, '% '), '\s+')`));
  assert.ok(sql.includes(`concat_ws(' ', p.first_name, p.middle_name, p.last_name, p.preferred_name, p.metadata->>'clan')`));
  assert.ok(sql.includes(String.raw`regexp_replace(spc.contact_value, '\D', '', 'g') LIKE`));
  assert.ok(sql.includes(String.raw`replace(replace(replace(sw.term, '\', '\\'), '%', '\%'), '_', '\_')`), 'LIKE wildcards typed by the user are escaped');
  // The placeholder appears several times; every builder substitutes it with replaceAll or a fixed $N.
  assert.ok((sql.match(/\$2/g) || []).length > 1);
  assert.ok(sql.includes(String.raw`regexp_replace(regexp_replace(regexp_replace($2::text, '\D', '', 'g'), '^(00252|252)', ''), '^0+', '')`), 'whole-number search drops 00252 / 252 / leading 0');
  assert.match(wordsMatchSql("concat_ws(' ', s.first_name)", '$3'), /NOT EXISTS[\s\S]*concat_ws\(' ', s\.first_name\) ILIKE/);
});

test('no module keeps its own one-column-at-a-time patient name search', async () => {
  const offenders = [];
  const walk = async (dir) => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (/\.(ts|mjs)$/.test(p)) {
        const t = await readFile(p, 'utf8');
        if (/\bp\.first_name ILIKE|concat_ws\(' ?', ?p\.first_name[^)]*\) ILIKE/.test(t)) offenders.push(p);
      }
    }
  };
  await walk('src/modules');
  assert.deepEqual(offenders, []);
});

test('live: the SQL runs and matches as described (read-only)', { skip: !process.env.HMS_SEARCH_SQL_LIVE }, async () => {
  const { query } = await import('../src/lib/database.ts');
  const run = async (q) => (await query(`SELECT p.first_name FROM hms.patients p WHERE p.first_name LIKE 'TEST-Reg%' AND ${patientSearchSql('p', '$1')} LIMIT 5`, [q])).rows;
  assert.ok((await run('test-reg ahmed')).length > 0, 'two words across first and father name');
  assert.ok((await run('4123')).length > 0, 'phone digits without spaces');
  assert.ok((await run('412 3456')).length > 0, 'phone digits typed with a space');
  assert.ok((await run('TEST-clan')).length > 0, 'clan');
  assert.equal((await run('test-reg zzzz')).length, 0, 'every word must match');
  assert.ok((await run('%test-reg%')).length > 0, 'callers that wrap the value in % still work');
});

// 2026-11-23: an unidentified emergency patient has no name and no MRN (NULLs). Inside
// "NOT EXISTS (word WHERE NOT (... OR mrn ILIKE word))" a NULL made every word "not failing",
// so these patients matched every search. Every column compared per word must be null-safe.
test('patient search: a patient without an MRN or name does not match every search', () => {
  const sql = patientSearchSql('p', '$2');
  assert.doesNotMatch(sql, /OR p\.medical_record_number ILIKE/);
  assert.match(sql, /coalesce\(p\.medical_record_number, ''\) ILIKE/);
  assert.match(sql, /concat_ws\(' ', p\.first_name/); // concat_ws skips NULLs, so names are safe
});
