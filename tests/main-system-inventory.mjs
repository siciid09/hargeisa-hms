import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const projectRef = 'kncrcyvzyqyzgcsdaoeh';

async function filesUnder(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await filesUnder(target));
    else if (/\.(ts|tsx|sql)$/.test(entry.name)) files.push(target);
  }
  return files;
}

function routeGuard(connectionString) {
  const url = new URL(connectionString);
  if (url.hostname !== 'aws-1-eu-west-1.pooler.supabase.com'
    || decodeURIComponent(url.username) !== `postgres.${projectRef}`
    || url.pathname !== '/postgres') {
    throw new Error('Refusing database access: URL does not match the authorized disposable project route.');
  }
  return url;
}

const connectionString = process.env.TEST_DATABASE_URL;
if (!connectionString) throw new Error('Set TEST_DATABASE_URL for the disposable project.');
const url = routeGuard(connectionString);
const caPath = process.env.TEST_DATABASE_SSL_CA || process.env.PRODUCTION_DB_CA_FILE;
if (!caPath) throw new Error('Set TEST_DATABASE_SSL_CA to the trusted disposable PostgreSQL CA file.');
const ca = await readFile(caPath, 'utf8');
if (!ca.includes('-----BEGIN CERTIFICATE-----')) throw new Error('Configured PostgreSQL CA is not a readable PEM certificate.');
const directUrl = new URL(url.href);
for (const key of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'ssl']) directUrl.searchParams.delete(key);
const client = new Client({
  connectionString: directUrl.href,
  ssl: { ca, rejectUnauthorized: true, servername: url.hostname },
  connectionTimeoutMillis: 15000,
});

try {
  await client.connect();
  const identity = (await client.query(`
    SELECT current_database() AS database, current_user AS role, version() AS server_version
  `)).rows[0];
  if (identity.database !== 'postgres' || identity.role !== 'postgres') {
    throw new Error('Refusing inventory: unexpected connected database identity.');
  }
  const sourceFiles = [...await filesUnder(path.join(root, 'src')), ...await filesUnder(path.join(root, 'database'))];
  const references = new Map();
  for (const file of sourceFiles) {
    const source = await readFile(file, 'utf8');
    for (const match of source.matchAll(/\bhms\.([a-z][a-z0-9_]*)/gi)) {
      const name = match[1].toLowerCase();
      // The migration's trigger routine is schema-qualified but is not a table.
      if (name === 'enforce_lab_order_item_organization') continue;
      const list = references.get(name) ?? new Set();
      list.add(path.relative(root, file).replaceAll('\\', '/'));
      references.set(name, list);
    }
  }

  const schemas = await client.query(`SELECT nspname AS name FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema' ORDER BY 1`);
  const tables = await client.query(`SELECT schemaname AS schema, tablename AS name FROM pg_tables WHERE schemaname NOT LIKE 'pg_%' AND schemaname <> 'information_schema' ORDER BY 1,2`);
  const columns = await client.query(`SELECT table_schema AS schema, table_name AS table, column_name AS name, data_type, udt_name, is_nullable, column_default FROM information_schema.columns WHERE table_schema='hms' ORDER BY table_name, ordinal_position`);
  const constraints = await client.query(`SELECT n.nspname AS schema, t.relname AS table, c.conname AS name, c.contype AS type, pg_get_constraintdef(c.oid) AS definition, c.convalidated AS validated FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='hms' ORDER BY t.relname,c.conname`);
  const indexes = await client.query(`SELECT schemaname AS schema, tablename AS table, indexname AS name, indexdef AS definition FROM pg_indexes WHERE schemaname='hms' ORDER BY tablename,indexname`);
  const triggers = await client.query(`SELECT n.nspname AS schema, c.relname AS table, t.tgname AS name, pg_get_triggerdef(t.oid) AS definition, p.proname AS function FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid WHERE NOT t.tgisinternal AND n.nspname='hms' ORDER BY c.relname,t.tgname`);
  const functions = await client.query(`SELECT n.nspname AS schema, p.proname AS name, pg_get_function_identity_arguments(p.oid) AS arguments, pg_get_function_result(p.oid) AS result FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='hms' ORDER BY p.proname`);
  const types = await client.query(`SELECT n.nspname AS schema, t.typname AS name, t.typtype AS kind, e.enumlabel AS enum_label FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace LEFT JOIN pg_enum e ON e.enumtypid=t.oid WHERE n.nspname='hms' AND t.typtype IN ('e','d','c') ORDER BY t.typname,e.enumsortorder`);
  const rls = await client.query(`SELECT n.nspname AS schema, c.relname AS table, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced, p.polname AS policy, pg_get_expr(p.polqual,p.polrelid) AS using_expression, pg_get_expr(p.polwithcheck,p.polrelid) AS check_expression, p.polcmd AS command FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_policy p ON p.polrelid=c.oid WHERE n.nspname='hms' AND c.relkind='r' ORDER BY c.relname,p.polname`);
  const tableSet = new Set(tables.rows.filter(row => row.schema === 'hms').map(row => row.name));
  const expectedNames = [...references.keys()].sort();
  const expected = expectedNames.map(name => ({
    schema: 'hms',
    table: name,
    sourceFiles: [...references.get(name)].sort(),
    existsInTest: tableSet.has(name),
    definitionStatus: name === 'lab_orders' || name === 'specimens' || name === 'lab_results'
      ? 'base definition only exists in a test fixture; no canonical application DDL found'
      : 'repository SQL contract; canonical base DDL not present in repository',
  }));
  const report = {
    generatedAt: new Date().toISOString(),
    environment: { projectRef, hostname: url.hostname, username: decodeURIComponent(url.username), database: identity.database, role: identity.role, serverVersion: identity.server_version },
    sourceLimits: {
      databaseMigrations: (await filesUnder(path.join(root, 'database'))).map(file => path.relative(root, file).replaceAll('\\', '/')),
      note: 'The repository has no complete base schema migration or canonical schema dump. Expected table names come from SQL references in application modules and the available migrations; column/constraint expectations cannot be asserted for tables without source DDL.',
    },
    expectedTables: expected,
    existingSchemas: schemas.rows.map(row => row.name),
    existingTables: tables.rows,
    hmsColumns: columns.rows,
    hmsConstraints: constraints.rows,
    hmsIndexes: indexes.rows,
    hmsTriggers: triggers.rows,
    hmsFunctions: functions.rows,
    hmsTypes: types.rows,
    hmsRlsPolicies: rls.rows,
    comparisonSummary: {
      expectedReferencedTables: expectedNames.length,
      presentInTest: expected.filter(row => row.existsInTest).length,
      missingFromTest: expected.filter(row => !row.existsInTest).map(row => row.table),
      expectedBaseDdlAvailable: false,
    },
  };
  const reportsDir = path.join(root, 'tests', 'reports');
  await mkdir(reportsDir, { recursive: true });
  const jsonPath = path.join(reportsDir, 'main-system-schema-comparison.json');
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  const md = [
    '# Main application schema inventory and test-database comparison',
    '',
    `Captured: ${report.generatedAt}`,
    `Test project: ${projectRef}; database ${identity.database}; role ${identity.role}; ${identity.server_version.split(',')[0]}.`,
    '',
    '## Source limitations',
    '',
    report.sourceLimits.note,
    '',
    'The inventory is generated from application SQL references plus the committed migrations. It does not claim that a SQL reference is a complete table definition.',
    '',
    '## Referenced hms tables',
    '',
    '| Object | Expected from application | Exists in test | Difference |',
    '|---|---|---|---|',
    ...expected.map(row => `| hms.${row.table} | Referenced by ${row.sourceFiles.length} source file(s) | ${row.existsInTest ? 'Yes' : 'No'} | ${row.definitionStatus} |`),
    '',
    `Summary: ${report.comparisonSummary.presentInTest}/${report.comparisonSummary.expectedReferencedTables} referenced tables exist in the test project before this phase.`,
    '',
    `Complete current catalog details (columns, constraints, indexes, triggers, routines, types and RLS policies) are in [main-system-schema-comparison.json](./main-system-schema-comparison.json).`,
    '',
  ].join('\n');
  await writeFile(path.join(reportsDir, 'main-system-schema-comparison.md'), md, 'utf8');
  console.log(JSON.stringify({
    verifiedProjectRef: projectRef,
    database: identity.database,
    role: identity.role,
    serverVersion: identity.server_version.split(',')[0],
    expectedReferencedTables: expectedNames.length,
    presentInTest: report.comparisonSummary.presentInTest,
    missingFromTest: report.comparisonSummary.missingFromTest.length,
    report: 'tests/reports/main-system-schema-comparison.md',
  }, null, 2));
} finally {
  await client.end().catch(() => {});
}
