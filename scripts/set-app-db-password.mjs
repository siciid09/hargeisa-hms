#!/usr/bin/env node
// Go-live security (migration 20261204): give the least-privilege role hms_app a new password,
// switch its login on, and point the running app at it.
//
//   node scripts/set-app-db-password.mjs            # rotate password, update .env.local, verify
//   node scripts/set-app-db-password.mjs --print-env-name   # only show which variable is set
//
// Runs as postgres (DATABASE_URL). The password is generated here, written ONLY to .env.local
// (DATABASE_APP_URL) and never printed. For hosting, copy DATABASE_APP_URL into the host's secret
// store. Running it again rotates the password (restart the app afterwards).
import fs from 'node:fs';
import net from 'node:net';
import crypto from 'node:crypto';
import pg from 'pg';

net.setDefaultAutoSelectFamilyAttemptTimeout(5000);
const root = new URL('..', import.meta.url);
const envPath = new URL('.env.local', root);
const caPath = new URL('.local-certs/prod-ca-2021.crt', root);
if (process.argv.includes('--print-env-name')) { console.log('DATABASE_APP_URL'); process.exit(0); }

const envText = fs.readFileSync(envPath, 'utf8');
const env = Object.fromEntries(envText.split(/\r?\n/).map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim().replace(/^["']|["']$/g, '')]));
if (!env.DATABASE_URL) throw new Error('DATABASE_URL (postgres, for migrations) is missing in .env.local');
const ssl = fs.existsSync(caPath) ? { ca: fs.readFileSync(caPath, 'utf8') } : { rejectUnauthorized: true };

// The app keeps using the pooler it uses today (transaction pooler if DATABASE_APP_URL is set).
const template = new URL(env.DATABASE_APP_URL || env.DATABASE_URL);
const adminUrl = new URL(env.DATABASE_URL);
const projectRef = decodeURIComponent(adminUrl.username).split('.')[1];
if (!projectRef) throw new Error('Could not read the project reference from DATABASE_URL (expected user postgres.<ref>)');

const password = crypto.randomBytes(30).toString('base64url');
const admin = new pg.Client({ connectionString: env.DATABASE_URL, ssl, connectionTimeoutMillis: 30000 });
await admin.connect();
try {
  const role = await admin.query("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'hms_app'");
  if (!role.rowCount) throw new Error('Role hms_app does not exist: apply migration 20261204_app_db_role.sql first');
  if (role.rows[0].rolsuper) throw new Error('hms_app must not be a superuser');
  await admin.query(`ALTER ROLE hms_app WITH LOGIN PASSWORD ${admin.escapeLiteral(password)}`);
} finally {
  await admin.end();
}

const appUrl = new URL(template.href);
appUrl.username = encodeURIComponent(`hms_app.${projectRef}`);
appUrl.password = encodeURIComponent(password);

// Verify before touching .env.local: hms works, the patient app's tables do not.
const app = new pg.Client({ connectionString: appUrl.href, ssl, connectionTimeoutMillis: 30000 });
await app.connect();
try {
  const who = await app.query('SELECT current_user AS u, (SELECT count(*) FROM hms.organizations)::int AS orgs');
  if (who.rows[0].u !== 'hms_app') throw new Error(`Connected as ${who.rows[0].u}, expected hms_app`);
  const outside = await app.query(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('public','auth','storage','vault') AND c.relkind IN ('r','p','v','m') AND has_table_privilege(c.oid, 'SELECT')`);
  if (outside.rows[0].n) throw new Error(`hms_app can read ${outside.rows[0].n} tables outside hms`);
  const ddl = await app.query("SELECT has_schema_privilege('hms', 'CREATE') AS can_create");
  if (ddl.rows[0].can_create) throw new Error('hms_app can create objects in hms');
  console.log(`hms_app login works: sees ${who.rows[0].orgs} organization(s); no access outside hms; cannot change the schema.`);
} finally {
  await app.end();
}

const line = `DATABASE_APP_URL=${appUrl.href}`;
const next = /^DATABASE_APP_URL=.*$/m.test(envText)
  ? envText.replace(/^DATABASE_APP_URL=.*$/m, line)
  : `${envText}${envText.endsWith('\n') ? '' : '\n'}# App connects as the least-privilege role hms_app (migration 20261204)\n${line}\n`;
fs.writeFileSync(envPath, next);
console.log('DATABASE_APP_URL in .env.local now uses hms_app. Restart the app.');
