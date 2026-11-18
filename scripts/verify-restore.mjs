// Restore drill check (see Claude outputs/GO-LIVE.md section 4). Usage:
//   node scripts/verify-restore.mjs <backup folder> <local port> <database> <report file>
// Compares the restored database with the backup files: tables per schema (schema.sql) and
// rows per table (COPY blocks in data.sql). Read-only against the local drill database.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const [backupDir, port, db, outFile] = process.argv.slice(2);
const psql = (sql) => execFileSync(process.env.PSQL || 'C:/pgsql/bin/psql.exe', ['-h', '127.0.0.1', '-p', port, '-U', 'postgres', '-X', '-At', '-F', '\t', '-d', db, '-c', sql], { maxBuffer: 64 << 20 }).toString();
const schemaSql = fs.readFileSync(`${backupDir}/schema.sql`, 'utf8');
const expectedTables = {};
for (const m of schemaSql.matchAll(/^CREATE TABLE ([a-z_]+)\.([a-z_0-9"]+) \(/gm)) expectedTables[m[1]] = (expectedTables[m[1]] ?? 0) + 1;
const lines = fs.readFileSync(`${backupDir}/data.sql`, 'utf8').split(/\r?\n/);
const expectedRows = {}; let current = null;
for (const line of lines) {
  if (current) { if (line === String.fromCharCode(92) + '.') current = null; else expectedRows[current]++; continue; }
  const m = line.match(/^COPY ([a-z_]+\.[a-z_0-9"]+) /); if (m) { current = m[1]; expectedRows[current] = 0; }
}
const actualTables = Object.fromEntries(psql(`SELECT table_schema, count(*) FROM information_schema.tables WHERE table_type = 'BASE TABLE' AND table_schema IN (${Object.keys(expectedTables).map((s) => `'${s}'`).join(',')}) GROUP BY 1`).trim().split('\n').filter(Boolean).map((l) => { const [s, n] = l.split('\t'); return [s, Number(n)]; }));
const names = Object.keys(expectedRows);
const actualRows = {};
for (let i = 0; i < names.length; i += 100) {
  const chunk = names.slice(i, i + 100);
  const sql = chunk.map((t) => `SELECT '${t.replace(/'/g, "''")}', (SELECT count(*) FROM ${t})`).join(' UNION ALL ');
  try { for (const l of psql(sql).trim().split('\n')) { const [t, n] = l.split('\t'); actualRows[t] = Number(n); } }
  catch { for (const t of chunk) { try { actualRows[t] = Number(psql(`SELECT count(*) FROM ${t}`).trim()); } catch { actualRows[t] = 'missing'; } } }
}
const report = [];
let tableMismatch = 0, rowMismatch = 0, totalExpected = 0, totalActual = 0;
report.push('schema\ttables in backup\ttables restored');
for (const s of Object.keys(expectedTables).sort()) { const a = actualTables[s] ?? 0; if (a !== expectedTables[s]) tableMismatch++; report.push(`${s}\t${expectedTables[s]}\t${a}`); }
report.push('', 'table\trows in backup\trows restored');
for (const t of names.sort()) {
  const e = expectedRows[t]; const a = actualRows[t];
  totalExpected += e; if (typeof a === 'number') totalActual += a;
  if (a !== e) { rowMismatch++; report.push(`MISMATCH ${t}\t${e}\t${a}`); }
}
const hms = names.filter((t) => t.startsWith('hms.'));
const hmsRows = hms.reduce((s, t) => s + expectedRows[t], 0);
const hmsOk = hms.filter((t) => actualRows[t] === expectedRows[t]).length;
const summary = `tables: ${tableMismatch} schema(s) differ; rows: ${names.length} tables with data in backup, ${rowMismatch} mismatched; total rows ${totalExpected} in backup vs ${totalActual} restored; hms: ${hmsOk}/${hms.length} tables exact, ${hmsRows} rows`;
fs.writeFileSync(outFile, summary + '\n\n' + report.join('\n') + '\n');
console.log(summary); for (const l of report) if (l.startsWith('MISMATCH') || /^\w+\t\d+\t\d+$/.test(l)) console.log(l);
