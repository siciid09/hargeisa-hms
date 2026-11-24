import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import { fingerprintDatabaseSchema, fingerprintHmsSchema, HMS_SCHEMA_FINGERPRINT_FORMAT } from './hms-schema-fingerprint.mjs';

const { Client } = pg;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_MIGRATION_DIR = path.join(ROOT, 'database', 'migrations');
const DEFAULT_CLEAN_INSTALL_SEED_DIR = path.join(ROOT, 'database', 'clean-install-seeds');
const DEFAULT_BASELINE_FILE = path.join(ROOT, 'database', 'hms-migration-baseline.json');
const DEFAULT_TARGETED_POLICY_FILE = path.join(ROOT, 'database', 'migration-out-of-order-policy.json');
const CLEAN_INSTALL_PROVENANCE_FORMAT = 'hms-clean-install-provenance/v1';
const CLEAN_INSTALL_DATABASE_PREFIX = 'hms_migration_runner_test_';
const CLEAN_INSTALL_RUN_COMMENT_PREFIX = 'hms-disposable-run:';
const LEDGER_SCHEMA = 'hms';
const LEDGER_TABLE = 'schema_migrations';
const LOCK_CLASS = 1379877204;
const LOCK_OBJECT = 1;
const MIGRATION_FILE_PATTERN = /^(\d{8})_([a-z0-9_]+)\.sql$/;
const LEDGER_COLUMNS = [
  'id', 'version', 'migration_name', 'checksum', 'record_type', 'applied_at',
  'execution_time_ms', 'applied_by', 'status', 'details',
];

export class MigrationRunnerError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'MigrationRunnerError';
  }
}

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function historicalManifestDigest(entries) {
  const input = entries
    .map(({ filename, sha256: checksum }) => ({ filename, sha256: checksum }))
    .sort((a, b) => a.filename.localeCompare(b.filename, 'en'));
  return sha256(Buffer.from(JSON.stringify(input), 'utf8'));
}

export async function readBaseline(baselineFile = DEFAULT_BASELINE_FILE) {
  const raw = await readFile(baselineFile);
  const baseline = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, ''));
  if (baseline.formatVersion !== 1 || !baseline.baseline || !Array.isArray(baseline.historicalMigrations)) {
    throw new MigrationRunnerError('The HMS migration baseline manifest has an unsupported shape.');
  }
  if (baseline.baseline.historicalMigrationCount !== baseline.historicalMigrations.length) {
    throw new MigrationRunnerError('The baseline migration count does not match its historical manifest.');
  }
  if (historicalManifestDigest(baseline.historicalMigrations) !== baseline.baseline.historicalManifestSha256) {
    throw new MigrationRunnerError('The baseline historical migration manifest checksum is invalid.');
  }
  const approvedManifestPath = path.resolve(ROOT, baseline.baseline.approvedManifest.path);
  if (!approvedManifestPath.startsWith(`${ROOT}${path.sep}`)) throw new MigrationRunnerError('The approved migration manifest path must remain inside the project.');
  const approvedManifestBytes = await readFile(approvedManifestPath);
  if (sha256(approvedManifestBytes) !== baseline.baseline.approvedManifest.sha256) {
    throw new MigrationRunnerError('The approved Phase 3 migration manifest checksum does not match its baseline pin.');
  }
  const approvedManifest = JSON.parse(approvedManifestBytes.toString('utf8').replace(/^\uFEFF/, ''));
  const approvedFiles = approvedManifest.migration_manifest?.files;
  if (!Array.isArray(approvedFiles) || approvedFiles.length !== baseline.historicalMigrations.length) {
    throw new MigrationRunnerError('The approved Phase 3 migration manifest has an unexpected migration count.');
  }
  const approvedHashes = new Map(approvedFiles.map((item) => [item.filename, item.sha256]));
  for (const migration of baseline.historicalMigrations) {
    if (approvedHashes.get(migration.filename) !== migration.sha256) {
      throw new MigrationRunnerError(`The baseline historical migration manifest differs from the approved Phase 3 record: ${migration.filename}`);
    }
  }
  const capturePath = path.resolve(ROOT, baseline.baseline.schemaCapture.path);
  if (!capturePath.startsWith(`${ROOT}${path.sep}`)) {
    throw new MigrationRunnerError('The baseline capture path must remain inside the project.');
  }
  const capture = await readFile(capturePath);
  if (sha256(capture) !== baseline.baseline.schemaCapture.sha256) {
    throw new MigrationRunnerError('The approved schema capture checksum does not match the baseline manifest.');
  }
  let capturedSchema;
  try { capturedSchema = JSON.parse(capture.toString('utf8').replace(/^\uFEFF/, '')); }
  catch { throw new MigrationRunnerError('The approved schema capture is not valid JSON.'); }
  const captureFingerprint = fingerprintHmsSchema(capturedSchema);
  if (baseline.baseline.schemaCapture.fingerprintFormat !== HMS_SCHEMA_FINGERPRINT_FORMAT
    || baseline.baseline.schemaCapture.fingerprintSha256 !== captureFingerprint) {
    throw new MigrationRunnerError('The stored schema fingerprint does not match the repository canonicalizer; explicit baseline fingerprint reconciliation is required.');
  }
  const reconciliation = baseline.baseline.fingerprintReconciliation;
  if (reconciliation) {
    if (reconciliation.format !== 'hms-schema-fingerprint-reconciliation/v1'
      || reconciliation.referenceFingerprintSha256 !== captureFingerprint
      || reconciliation.referenceReplayMatch !== false) {
      throw new MigrationRunnerError('The fingerprint reconciliation metadata does not document the pinned capture and replay result.');
    }
    const reconciliationPath = path.resolve(ROOT, reconciliation.reportPath);
    if (!reconciliationPath.startsWith(`${ROOT}${path.sep}`)) throw new MigrationRunnerError('The fingerprint reconciliation report path must remain inside the project.');
    const reconciliationBytes = await readFile(reconciliationPath);
    if (sha256(reconciliationBytes) !== reconciliation.reportSha256) throw new MigrationRunnerError('The fingerprint reconciliation report checksum does not match its baseline pin.');
  }
  for (const candidate of baseline.postBaselineAdoptionCandidates ?? []) {
    const evidencePath = path.resolve(ROOT, candidate.evidenceReport);
    if (!evidencePath.startsWith(`${ROOT}${path.sep}`)) throw new MigrationRunnerError('A migration adoption evidence path must remain inside the project.');
    const evidenceBytes = await readFile(evidencePath);
    if (sha256(evidenceBytes) !== candidate.evidenceReportSha256) throw new MigrationRunnerError('A migration adoption evidence report checksum does not match its baseline pin.');
  }
  return { value: baseline, checksum: sha256(raw), file: baselineFile };
}

export async function discoverMigrations({ migrationDir = DEFAULT_MIGRATION_DIR, baseline }) {
  const dirents = await readdir(migrationDir, { withFileTypes: true });
  const sqlNames = dirents.filter((entry) => entry.isFile() && entry.name.endsWith('.sql')).map((entry) => entry.name);
  const malformed = sqlNames.filter((name) => !MIGRATION_FILE_PATTERN.test(name));
  if (malformed.length) throw new MigrationRunnerError(`Migration filename does not follow YYYYMMDD_name.sql: ${malformed.join(', ')}`);

  const byName = new Map(sqlNames.map((name) => [name, true]));
  const expectedHistorical = new Map(baseline.historicalMigrations.map((item) => [item.filename, item]));
  for (const name of expectedHistorical.keys()) {
    if (!byName.has(name)) throw new MigrationRunnerError(`Historical migration is missing and must be restored unchanged: ${name}`);
  }

  const records = [];
  for (const name of sqlNames.sort((a, b) => a.localeCompare(b, 'en'))) {
    const match = name.match(MIGRATION_FILE_PATTERN);
    const dateVersion = match[1];
    const version = name.slice(0, -4);
    const bytes = await readFile(path.join(migrationDir, name));
    const checksum = sha256(bytes);
    const historical = expectedHistorical.get(name);
    if (historical) {
      if (dateVersion > baseline.baseline.cutoffVersion) {
        throw new MigrationRunnerError(`Baseline manifest classifies a post-cutoff migration as historical: ${name}`);
      }
      if (checksum !== historical.sha256 || bytes.length !== historical.sizeBytes) {
        throw new MigrationRunnerError(`Historical migration was modified; refusing to run: ${name}`);
      }
      continue;
    }
    if (dateVersion <= baseline.baseline.cutoffVersion) {
      throw new MigrationRunnerError(`Unmanifested pre-baseline migration found; refusing to classify it as pending: ${name}`);
    }
    records.push({ version, dateVersion, name, checksum, bytes, sql: bytes.toString('utf8') });
  }

  records.sort((a, b) => a.version.localeCompare(b.version, 'en') || a.name.localeCompare(b.name, 'en'));
  const duplicateVersions = records.filter((item, index) => records.findIndex((other) => other.version === item.version) !== index);
  if (duplicateVersions.length) {
    throw new MigrationRunnerError(`Migration versions must be unique; duplicates: ${[...new Set(duplicateVersions.map((x) => x.version))].join(', ')}`);
  }
  for (const candidate of baseline.postBaselineAdoptionCandidates ?? []) {
    const migration = records.find((item) => item.version === candidate.version && item.name === candidate.filename);
    if (!migration || migration.checksum !== candidate.sha256) {
      throw new MigrationRunnerError(`A reviewed post-baseline adoption candidate is missing or modified: ${candidate.filename}`);
    }
  }
  return records;
}

export async function readTargetedMigrationPolicies(policyFile = DEFAULT_TARGETED_POLICY_FILE) {
  let manifest;
  try { manifest = JSON.parse((await readFile(policyFile, 'utf8')).replace(/^\uFEFF/, '')); }
  catch { throw new MigrationRunnerError('The targeted migration policy manifest is missing, unreadable, or invalid JSON.'); }
  if (manifest.formatVersion !== 1 || !Array.isArray(manifest.policies) || manifest.policies.length === 0) {
    throw new MigrationRunnerError('The targeted migration policy manifest has an unsupported shape.');
  }
  const versions = new Set();
  for (const policy of manifest.policies) {
    if (!policy || !/^\d{8}_[a-z0-9_]+$/.test(policy.version)
      || policy.filename !== `${policy.version}.sql`
      || !/^[a-f0-9]{64}$/.test(policy.sha256)
      || policy.allowOutOfOrder !== true
      || !Array.isArray(policy.dependsOn)
      || !Array.isArray(policy.targetProjectRefs) || policy.targetProjectRefs.length === 0
      || !Array.isArray(policy.schemaPreconditions) || policy.schemaPreconditions.length === 0
      || !Array.isArray(policy.requiredUniqueIndexes)) {
      throw new MigrationRunnerError('A targeted migration policy entry is malformed or does not explicitly approve out-of-order execution.');
    }
    if (versions.has(policy.version)) throw new MigrationRunnerError(`Duplicate targeted migration policy: ${policy.version}`);
    versions.add(policy.version);
    if (new Set(policy.dependsOn).size !== policy.dependsOn.length
      || policy.dependsOn.some((version) => typeof version !== 'string' || !/^\d{8}_[a-z0-9_]+$/.test(version) || version >= policy.version)) {
      throw new MigrationRunnerError(`Targeted migration dependencies must be unique earlier migration versions: ${policy.version}`);
    }
    if (new Set(policy.targetProjectRefs).size !== policy.targetProjectRefs.length
      || policy.targetProjectRefs.some((ref) => typeof ref !== 'string' || (ref !== 'local-test' && !/^[a-z0-9]{16,24}$/.test(ref)))) {
      throw new MigrationRunnerError(`Targeted migration project allowlist is malformed: ${policy.version}`);
    }
    const objectKeys = new Set();
    for (const object of policy.schemaPreconditions) {
      if (!object || typeof object.schema !== 'string' || !/^[a-z_][a-z0-9_]*$/.test(object.schema)
        || typeof object.table !== 'string' || !/^[a-z_][a-z0-9_]*$/.test(object.table)
        || !Array.isArray(object.columns) || object.columns.length === 0
        || object.columns.some((column) => typeof column !== 'string' || !/^[a-z_][a-z0-9_]*$/.test(column))) {
        throw new MigrationRunnerError(`Targeted migration schema precondition is malformed: ${policy.version}`);
      }
      const objectKey = `${object.schema}.${object.table}`;
      if (objectKeys.has(objectKey) || new Set(object.columns).size !== object.columns.length) {
        throw new MigrationRunnerError(`Targeted migration schema preconditions contain duplicates: ${policy.version}`);
      }
      objectKeys.add(objectKey);
    }
    const uniqueIndexKeys = new Set();
    for (const index of policy.requiredUniqueIndexes) {
      if (!index || typeof index.schema !== 'string' || !/^[a-z_][a-z0-9_]*$/.test(index.schema)
        || typeof index.table !== 'string' || !/^[a-z_][a-z0-9_]*$/.test(index.table)
        || !Array.isArray(index.columns) || index.columns.length === 0
        || index.columns.some((column) => typeof column !== 'string' || !/^[a-z_][a-z0-9_]*$/.test(column))) {
        throw new MigrationRunnerError(`Targeted migration unique-index precondition is malformed: ${policy.version}`);
      }
      const indexKey = `${index.schema}.${index.table}(${index.columns.join(',')})`;
      if (uniqueIndexKeys.has(indexKey) || new Set(index.columns).size !== index.columns.length) {
        throw new MigrationRunnerError(`Targeted migration unique-index preconditions contain duplicates: ${policy.version}`);
      }
      uniqueIndexKeys.add(indexKey);
    }
  }
  return manifest.policies;
}

function selectTargetedMigration({ onlyVersion, migrations, policies }) {
  if (typeof onlyVersion !== 'string' || !/^\d{8}_[a-z0-9_]+$/.test(onlyVersion)) {
    throw new MigrationRunnerError('--only requires one exact migration version, such as --only=20261012_laboratory_order_completion_rbac.');
  }
  const matches = migrations.filter((migration) => migration.version === onlyVersion);
  if (matches.length !== 1) throw new MigrationRunnerError(`The requested targeted migration is missing or ambiguous: ${onlyVersion}`);
  const migration = matches[0];
  const policyMatches = policies.filter((policy) => policy.version === onlyVersion);
  if (policyMatches.length !== 1) throw new MigrationRunnerError(`No unique reviewed out-of-order safety policy exists for ${onlyVersion}.`);
  const policy = policyMatches[0];
  if (policy.allowOutOfOrder !== true) throw new MigrationRunnerError(`The reviewed policy does not approve out-of-order execution: ${onlyVersion}`);
  const actualChecksum = migration.bytes ? sha256(migration.bytes) : sha256(Buffer.from(migration.sql ?? '', 'utf8'));
  if (policy.filename !== migration.name || policy.sha256 !== migration.checksum || actualChecksum !== migration.checksum) {
    throw new MigrationRunnerError(`Targeted migration checksum or filename does not match its reviewed policy: ${migration.name}`);
  }
  return { migration, policy, executableSql: unwrapMigrationTransaction(migration.sql) };
}

function assertTargetedTarget({ target, identity = null, policy }) {
  if (!target || !['development', 'local-test'].includes(target.kind)) {
    throw new MigrationRunnerError('Targeted migration execution is permitted only for verified development or disposable local-test targets.');
  }
  if (target.kind === 'development'
    && (!target.expectedProjectRef || target.apiRef !== target.expectedProjectRef)) {
    throw new MigrationRunnerError('The targeted migration project identity does not match the explicit expected development project.');
  }
  const projectRef = target.kind === 'local-test' ? 'local-test' : target.expectedProjectRef;
  if (!policy.targetProjectRefs.includes(projectRef)) {
    throw new MigrationRunnerError(`The selected project is not approved for targeted execution of ${policy.version}.`);
  }
  if (identity) {
    const verifiedProjectRef = identity.projectRef ?? 'local-test';
    if (identity.transactionReadOnly !== 'on' || verifiedProjectRef !== projectRef) {
      throw new MigrationRunnerError('The verified database identity does not match the targeted migration project and read-only preflight.');
    }
  }
}

export function assertTargetedMigrationState({ state, policy, cleanInstallSeeds = [] }) {
  if (!state.exists || !state.baseline) {
    throw new MigrationRunnerError('Targeted migration execution requires the validated HMS baseline marker and migration ledger.');
  }
  const matches = state.migrationStates.filter((item) => item.version === policy.version);
  if (matches.length !== 1) throw new MigrationRunnerError(`The targeted migration does not have exactly one ledger state: ${policy.version}`);
  if (matches[0].state !== 'pending') {
    throw new MigrationRunnerError(`The targeted migration is not pending (${matches[0].state}): ${matches[0].name}`);
  }
  for (const dependencyVersion of policy.dependsOn) {
    const dependency = state.migrationStates.find((item) => item.version === dependencyVersion);
    if (!dependency || !['applied', 'adopted'].includes(dependency.state)) {
      throw new MigrationRunnerError(`Targeted migration prerequisite is not successfully recorded: ${dependencyVersion}`);
    }
  }
  for (const seed of cleanInstallSeeds.filter((item) => item.requiresBefore.includes(policy.version))) {
    const seedState = state.migrationStates.find((item) => item.version === seed.version);
    if (!seedState || seedState.state !== 'applied') {
      throw new MigrationRunnerError(`Targeted migration requires its clean-install prerequisite first: ${seed.version}`);
    }
  }
}

export async function verifyTargetedSchemaPreconditions(client, policy) {
  for (const object of policy.schemaPreconditions) {
    const relation = await client.query(`
      SELECT table_type FROM information_schema.tables
      WHERE table_schema = $1 AND table_name = $2
    `, [object.schema, object.table]);
    if (relation.rows.length !== 1 || !['BASE TABLE', 'PARTITIONED TABLE'].includes(relation.rows[0].table_type)) {
      throw new MigrationRunnerError(`Targeted migration precondition failed: required table ${object.schema}.${object.table} is absent or is not a table.`);
    }
    const columns = await client.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = $1 AND table_name = $2
    `, [object.schema, object.table]);
    const presentColumns = new Set(columns.rows.map((row) => row.column_name));
    const missingColumns = object.columns.filter((column) => !presentColumns.has(column));
    if (missingColumns.length) {
      throw new MigrationRunnerError(`Targeted migration precondition failed: ${object.schema}.${object.table} is missing required column(s): ${missingColumns.join(', ')}.`);
    }
  }
  for (const index of policy.requiredUniqueIndexes) {
    const result = await client.query(`
      SELECT i.indisunique AS is_unique, i.indisvalid AS is_valid, i.indisready AS is_ready,
             i.indpred IS NULL AS is_non_partial,
             (
               SELECT jsonb_agg(a.attname::text ORDER BY key_columns.ordinal_position)
               FROM unnest(i.indkey) WITH ORDINALITY AS key_columns(attnum, ordinal_position)
               JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = key_columns.attnum
               WHERE key_columns.ordinal_position <= i.indnkeyatts
             ) AS columns
      FROM pg_index i
      JOIN pg_class table_relation ON table_relation.oid = i.indrelid
      JOIN pg_namespace table_schema ON table_schema.oid = table_relation.relnamespace
      WHERE table_schema.nspname = $1 AND table_relation.relname = $2
    `, [index.schema, index.table]);
    const matchingIndex = result.rows.some((row) => row.is_unique && row.is_valid && row.is_ready && row.is_non_partial
      && JSON.stringify(row.columns) === JSON.stringify(index.columns));
    if (!matchingIndex) {
      throw new MigrationRunnerError(`Targeted migration precondition failed: no valid non-partial unique index exists for ${index.schema}.${index.table}(${index.columns.join(', ')}).`);
    }
  }
}

export async function discoverCleanInstallSeeds({ seedDir = DEFAULT_CLEAN_INSTALL_SEED_DIR, baselineInfo = null } = {}) {
  const manifestPath = path.join(seedDir, 'manifest.json');
  const manifestBytes = await readFile(manifestPath);
  let manifest;
  try { manifest = JSON.parse(manifestBytes.toString('utf8').replace(/^\uFEFF/, '')); }
  catch { throw new MigrationRunnerError('The clean-install seed manifest is not valid JSON.'); }
  if (manifest.formatVersion !== 1 || manifest.installMode !== 'clean-disposable-only'
    || !manifest.baseline || !Array.isArray(manifest.seeds) || manifest.seeds.length === 0) {
    throw new MigrationRunnerError('The clean-install seed manifest has an unsupported shape.');
  }
  const artifactPath = path.resolve(ROOT, manifest.baseline.schemaArtifact);
  if (!artifactPath.startsWith(`${ROOT}${path.sep}`)) throw new MigrationRunnerError('The clean-install baseline artifact path must remain inside the project.');
  const artifactBytes = await readFile(artifactPath);
  const artifactChecksum = sha256(artifactBytes);
  if (artifactChecksum !== manifest.baseline.schemaArtifactSha256) {
    throw new MigrationRunnerError('The clean-install schema artifact checksum does not match its clean-install manifest.');
  }
  if (baselineInfo) {
    const baseline = baselineInfo.value.baseline;
    if (baseline.version !== manifest.baseline.version
      || baseline.schemaCapture.fingerprintSha256 !== manifest.baseline.schemaFingerprintSha256) {
      throw new MigrationRunnerError('The clean-install manifest does not describe the pinned migration baseline.');
    }
  }
  const files = (await readdir(seedDir, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, 'en'));
  const declared = manifest.seeds.map((item) => item.filename).sort((a, b) => a.localeCompare(b, 'en'));
  if (JSON.stringify(files) !== JSON.stringify(declared)) {
    throw new MigrationRunnerError('The clean-install seed directory contains missing or undeclared SQL files.');
  }
  const seeds = [];
  for (const item of manifest.seeds) {
    if (!/^\d{8}_[a-z0-9_]+\.sql$/.test(item.filename)
      || item.version !== item.filename.slice(0, -4)
      || !/^[a-f0-9]{64}$/.test(item.sha256)
      || !Array.isArray(item.requiresBefore)) {
      throw new MigrationRunnerError('A clean-install seed manifest entry is malformed.');
    }
    const bytes = await readFile(path.join(seedDir, item.filename));
    const checksum = sha256(bytes);
    if (checksum !== item.sha256) throw new MigrationRunnerError(`Clean-install seed checksum mismatch: ${item.filename}`);
    const dateVersion = item.version.slice(0, 8);
    if (dateVersion <= (baselineInfo?.value.baseline.cutoffVersion ?? '20260929')) {
      throw new MigrationRunnerError(`Clean-install seed must follow the pinned baseline cutoff: ${item.filename}`);
    }
    const sql = bytes.toString('utf8');
    const executableSql = unwrapMigrationTransaction(sql);
    seeds.push({
      version: item.version,
      dateVersion,
      name: item.filename,
      checksum,
      bytes,
      sql,
      executableSql,
      recordType: 'clean_install_seed',
      cleanInstallOnly: true,
      requiresBefore: item.requiresBefore,
      baselineArtifactSha256: artifactChecksum,
      baselineFingerprintSha256: manifest.baseline.schemaFingerprintSha256,
      manifestPath,
    });
  }
  seeds.sort((a, b) => a.version.localeCompare(b.version, 'en') || a.name.localeCompare(b.name, 'en'));
  if (new Set(seeds.map((item) => item.version)).size !== seeds.length) {
    throw new MigrationRunnerError('Clean-install seed versions must be unique.');
  }
  return { seeds, manifest, manifestChecksum: sha256(manifestBytes) };
}

function skipSqlTrivia(sql, from) {
  let cursor = from;
  while (cursor < sql.length) {
    if (/\s/.test(sql[cursor])) { cursor += 1; continue; }
    if (sql.startsWith('--', cursor)) {
      const newline = sql.indexOf('\n', cursor + 2);
      cursor = newline < 0 ? sql.length : newline + 1;
      continue;
    }
    if (sql.startsWith('/*', cursor)) {
      let depth = 1;
      cursor += 2;
      while (cursor < sql.length && depth > 0) {
        if (sql.startsWith('/*', cursor)) { depth += 1; cursor += 2; }
        else if (sql.startsWith('*/', cursor)) { depth -= 1; cursor += 2; }
        else cursor += 1;
      }
      if (depth !== 0) throw new MigrationRunnerError('Migration contains an unterminated block comment.');
      continue;
    }
    break;
  }
  return cursor;
}

export function splitSqlStatements(sql) {
  const statements = [];
  let start = 0;
  let cursor = 0;
  let quote = null;
  let dollarTag = null;
  let blockDepth = 0;
  while (cursor < sql.length) {
    if (dollarTag) {
      if (sql.startsWith(dollarTag, cursor)) { cursor += dollarTag.length; dollarTag = null; }
      else cursor += 1;
      continue;
    }
    if (quote === 'single' || quote === 'escape-single') {
      if (quote === 'escape-single' && sql[cursor] === '\\') { cursor += 2; continue; }
      if (sql[cursor] === "'" && sql[cursor + 1] === "'") { cursor += 2; continue; }
      if (sql[cursor] === "'") quote = null;
      cursor += 1;
      continue;
    }
    if (quote === 'double') {
      if (sql[cursor] === '"' && sql[cursor + 1] === '"') { cursor += 2; continue; }
      if (sql[cursor] === '"') quote = null;
      cursor += 1;
      continue;
    }
    if (blockDepth > 0) {
      if (sql.startsWith('/*', cursor)) { blockDepth += 1; cursor += 2; }
      else if (sql.startsWith('*/', cursor)) { blockDepth -= 1; cursor += 2; }
      else cursor += 1;
      continue;
    }
    if (sql.startsWith('--', cursor)) {
      const newline = sql.indexOf('\n', cursor + 2);
      cursor = newline < 0 ? sql.length : newline + 1;
      continue;
    }
    if (sql.startsWith('/*', cursor)) { blockDepth = 1; cursor += 2; continue; }
    if (sql[cursor] === "'") {
      const prefix = sql[cursor - 1]?.toLowerCase();
      const previous = sql[cursor - 2];
      quote = prefix === 'e' && (!previous || !/[a-zA-Z0-9_$]/.test(previous)) ? 'escape-single' : 'single';
      cursor += 1;
      continue;
    }
    if (sql[cursor] === '"') { quote = 'double'; cursor += 1; continue; }
    if (sql[cursor] === '$') {
      const match = sql.slice(cursor).match(/^\$[a-zA-Z_][a-zA-Z0-9_]*\$|^\$\$/);
      if (match) { dollarTag = match[0]; cursor += dollarTag.length; continue; }
    }
    if (sql[cursor] === ';') {
      const statement = sql.slice(start, cursor + 1);
      if (skipSqlTrivia(statement, 0) < statement.length) statements.push({ start, end: cursor + 1, sql: statement });
      start = cursor + 1;
    }
    cursor += 1;
  }
  if (quote || dollarTag || blockDepth > 0) throw new MigrationRunnerError('Migration contains an unterminated SQL string, identifier, dollar quote, or comment.');
  if (skipSqlTrivia(sql, start) < sql.length) {
    throw new MigrationRunnerError('Migration contains a final SQL fragment without a semicolon; add an explicit statement terminator.');
  }
  return statements;
}

export function unwrapMigrationTransaction(sql) {
  const statements = splitSqlStatements(sql);
  if (statements.length < 2) throw new MigrationRunnerError('Migration must have explicit outer BEGIN; and COMMIT; wrappers.');
  const first = statements[0];
  const last = statements.at(-1);
  const command = (statement) => statement.sql
    .replace(/--[^\r\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/;\s*$/, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
  if (!/^BEGIN(?: TRANSACTION)?$/.test(command(first)) || !/^COMMIT(?: TRANSACTION)?$/.test(command(last))) {
    throw new MigrationRunnerError('Migration must start with an outer BEGIN; and end with an outer COMMIT;.');
  }
  for (const statement of statements.slice(1, -1)) {
    if (/^(?:BEGIN(?: TRANSACTION)?|COMMIT(?: TRANSACTION)?|END|ROLLBACK|ABORT|SAVEPOINT|RELEASE)\b/i.test(command(statement))) {
      throw new MigrationRunnerError('Migration contains nested/top-level transaction control; the runner owns the transaction boundary.');
    }
  }
  return `${sql.slice(0, first.start)}${sql.slice(first.end, last.start)}${sql.slice(last.end)}`;
}

export function parseEnvFile(contents) {
  const values = new Map();
  for (const line of contents.split(/\r?\n/)) {
    const value = line.trim();
    if (!value || value.startsWith('#')) continue;
    const index = value.indexOf('=');
    if (index < 1) continue;
    const key = value.slice(0, index).trim();
    let item = value.slice(index + 1).trim();
    if ((item.startsWith('"') && item.endsWith('"')) || (item.startsWith("'") && item.endsWith("'"))) item = item.slice(1, -1);
    values.set(key, item);
  }
  return values;
}

async function readDotEnv(root = ROOT) {
  const envPath = path.join(root, '.env.local');
  if (!existsSync(envPath)) return new Map();
  return parseEnvFile(await readFile(envPath, 'utf8'));
}

function parseArgs(argv) {
  const flags = new Map();
  for (const item of argv) {
    if (!item.startsWith('--')) throw new MigrationRunnerError(`Unexpected command argument: ${item}`);
    const equals = item.indexOf('=');
    const name = item.slice(2, equals < 0 ? undefined : equals);
    if (flags.has(name)) throw new MigrationRunnerError(`Command option was supplied more than once: --${name}`);
    if (equals < 0) flags.set(name, true);
    else flags.set(name, item.slice(equals + 1));
  }
  return flags;
}

function isLoopback(hostname) {
  const address = hostname.split('/')[0];
  return address === 'localhost' || address === '127.0.0.1' || address === '::1' || address === '[::1]';
}

function projectRefFromSupabaseUrl(raw) {
  const parsed = new URL(raw);
  const match = parsed.hostname.match(/^([a-z0-9]{16,24})\.supabase\.co$/i);
  if (parsed.protocol !== 'https:' || !match) throw new MigrationRunnerError('The configured Supabase project URL is not a verifiable Supabase HTTPS URL.');
  return match[1].toLowerCase();
}

function projectRefFromDatabaseUrl(raw) {
  const parsed = new URL(raw);
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) throw new MigrationRunnerError('The configured database URL is not PostgreSQL.');
  const usernameRef = decodeURIComponent(parsed.username).match(/\.([a-z0-9]{16,24})$/i)?.[1]?.toLowerCase();
  const hostRef = parsed.hostname.match(/^db\.([a-z0-9]{16,24})\.supabase\.co$/i)?.[1]?.toLowerCase();
  if (usernameRef && hostRef && usernameRef !== hostRef) throw new MigrationRunnerError('The configured production database host and username identify different Supabase projects.');
  const projectRef = usernameRef ?? hostRef;
  if (!projectRef) throw new MigrationRunnerError('The configured production database identity cannot be distinguished safely.');
  return projectRef;
}

export async function resolveTarget({ mode, flags = new Map(), processEnv = process.env, root = ROOT } = {}) {
  if (mode === 'local-test') {
    const raw = processEnv.HMS_MIGRATION_TEST_DATABASE_URL;
    if (!raw) throw new MigrationRunnerError('HMS_MIGRATION_TEST_DATABASE_URL is required for the local-test target.');
    let parsed;
    try { parsed = new URL(raw); } catch { throw new MigrationRunnerError('The local-test database URL is invalid.'); }
    const port = Number(parsed.port || 5432);
    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') throw new MigrationRunnerError('The local-test target must use PostgreSQL.');
    if (!isLoopback(parsed.hostname)) throw new MigrationRunnerError('The local-test target must use a loopback hostname; Supabase and remote hosts are refused.');
    if (!parsed.pathname.slice(1).startsWith('hms_migration_runner_test_')) throw new MigrationRunnerError('The local-test database name must use the hms_migration_runner_test_ prefix.');
    const options = { connectionString: raw, connectionTimeoutMillis: 4000 };
    if (parsed.searchParams.has('sslmode') && parsed.searchParams.get('sslmode') !== 'disable') throw new MigrationRunnerError('Local tests permit sslmode=disable only for loopback PostgreSQL.');
    return { kind: 'local-test', options, host: parsed.hostname, port, database: decodeURIComponent(parsed.pathname.slice(1)), expectedProjectRef: null };
  }

  if (mode !== 'development') throw new MigrationRunnerError('Choose an explicit target: development or local-test.');
  if (processEnv.NODE_ENV === 'production') throw new MigrationRunnerError('Migration commands are disabled when NODE_ENV=production.');
  const envFile = await readDotEnv(root);
  const connectionString = processEnv.DATABASE_URL ?? envFile.get('DATABASE_URL');
  const supabaseUrl = processEnv.SUPABASE_URL ?? envFile.get('SUPABASE_URL');
  const expectedProjectRef = flags.get('expected-project-ref') ?? processEnv.HMS_EXPECTED_PROJECT_REF;
  if (!connectionString || !supabaseUrl) throw new MigrationRunnerError('DATABASE_URL and SUPABASE_URL are required for the development target.');
  if (!expectedProjectRef || !/^[a-z0-9]{16,24}$/.test(expectedProjectRef)) {
    throw new MigrationRunnerError('An explicit --expected-project-ref or HMS_EXPECTED_PROJECT_REF is required for development database operations.');
  }
  let databaseUrl; let apiUrl;
  try { databaseUrl = new URL(connectionString); apiUrl = new URL(supabaseUrl); } catch { throw new MigrationRunnerError('Database target configuration contains an invalid URL.'); }
  if (!['postgres:', 'postgresql:'].includes(databaseUrl.protocol) || apiUrl.protocol !== 'https:') throw new MigrationRunnerError('The development target must use PostgreSQL and Supabase HTTPS.');
  if (['sslmode', 'sslcert', 'sslkey', 'sslrootcert'].some((key) => databaseUrl.searchParams.has(key))) {
    throw new MigrationRunnerError('The database URL must not override the runner verified TLS configuration.');
  }
  const apiRef = projectRefFromSupabaseUrl(supabaseUrl);
  const databaseRef = projectRefFromDatabaseUrl(connectionString);
  if (apiRef !== expectedProjectRef || databaseRef !== expectedProjectRef) {
    throw new MigrationRunnerError('SUPABASE_URL, DATABASE_URL, and the explicit expected project reference do not match.');
  }
  if (processEnv.PGSSLMODE) throw new MigrationRunnerError('PGSSLMODE must not override the runner verified TLS configuration.');
  const productionSupabaseUrl = processEnv.PRODUCTION_SUPABASE_URL ?? envFile.get('PRODUCTION_SUPABASE_URL');
  const productionDatabaseUrl = processEnv.PRODUCTION_DATABASE_URL ?? envFile.get('PRODUCTION_DATABASE_URL');
  if (productionSupabaseUrl || productionDatabaseUrl) {
    const productionRefs = [];
    try {
      if (productionSupabaseUrl) productionRefs.push(projectRefFromSupabaseUrl(productionSupabaseUrl));
      if (productionDatabaseUrl) productionRefs.push(projectRefFromDatabaseUrl(productionDatabaseUrl));
    } catch { throw new MigrationRunnerError('The configured production database identity cannot be parsed safely.'); }
    if (productionRefs.some((ref) => ref !== productionRefs[0])) throw new MigrationRunnerError('PRODUCTION_SUPABASE_URL and PRODUCTION_DATABASE_URL do not identify the same Supabase project.');
    const productionRef = productionRefs[0];
    if (productionRef === expectedProjectRef) throw new MigrationRunnerError('The selected project matches the configured production target; migration execution is refused.');
  }
  const configuredCa = processEnv.DATABASE_CA_FILE ?? envFile.get('DATABASE_CA_FILE');
  const bundledCaPath = path.join(root, '.local-certs', 'prod-ca-2021.crt');
  const caPath = configuredCa ?? (existsSync(bundledCaPath) ? bundledCaPath : undefined);
  let ca;
  if (configuredCa && !existsSync(configuredCa)) throw new MigrationRunnerError('DATABASE_CA_FILE is configured but the trusted CA file cannot be read.');
  if (!caPath) throw new MigrationRunnerError('A trusted PostgreSQL CA certificate is required for the development target.');
  if (caPath) ca = await readFile(caPath, 'utf8');
  if (ca !== undefined && !ca.includes('-----BEGIN CERTIFICATE-----')) throw new MigrationRunnerError('The configured PostgreSQL CA file is not a readable PEM certificate.');
  const options = {
    connectionString,
    ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}), servername: databaseUrl.hostname },
    connectionTimeoutMillis: 12000,
  };
  return { kind: 'development', options, host: databaseUrl.hostname, port: Number(databaseUrl.port || 5432), database: decodeURIComponent(databaseUrl.pathname.slice(1)), expectedProjectRef, apiRef, caConfigured: Boolean(ca) };
}

export async function verifyDatabaseIdentity(client, target) {
  let tlsDescription = 'disabled (loopback local test only)';
  if (target.kind === 'development') {
    const ssl = target.options?.ssl;
    if (!ssl || ssl.rejectUnauthorized !== true || ssl.servername !== target.host
      || typeof ssl.ca !== 'string' || !ssl.ca.includes('-----BEGIN CERTIFICATE-----')) {
      throw new MigrationRunnerError('The development database target does not have strict TLS, hostname verification, and a trusted CA configured.');
    }
    const socket = client.connection?.stream;
    if (!socket || socket.encrypted !== true || socket.authorized !== true || socket.authorizationError != null) {
      throw new MigrationRunnerError('The PostgreSQL client TLS socket is not encrypted and certificate-authorized.');
    }
    const certificate = socket.getPeerCertificate?.();
    if (!certificate || !certificate.raw || certificate.raw.length === 0) {
      throw new MigrationRunnerError('The PostgreSQL TLS peer certificate could not be verified.');
    }
    tlsDescription = 'verified by the Node PostgreSQL client (CA and hostname)';
  }
  await client.query('BEGIN TRANSACTION READ ONLY');
  try {
    const result = await client.query(`
      SELECT current_database() AS database_name,
             current_user AS database_user,
             current_schema() AS current_schema,
             current_setting('server_version') AS server_version,
             current_setting('transaction_read_only') AS transaction_read_only,
             inet_server_addr()::text AS server_address,
             inet_server_port() AS server_port
    `);
    const row = result.rows[0];
    if (row.database_name !== target.database) throw new MigrationRunnerError('Connected database name does not match the configured target.');
    if (row.transaction_read_only !== 'on') throw new MigrationRunnerError('Identity preflight did not run in a read-only transaction.');
    if (target.kind === 'local-test' && (row.server_port !== target.port || !isLoopback(row.server_address ?? ''))) {
      throw new MigrationRunnerError('The local-test connection did not reach the expected loopback PostgreSQL endpoint.');
    }
    return {
      database: row.database_name,
      user: row.database_user,
      schema: LEDGER_SCHEMA,
      serverVersion: row.server_version,
      serverAddress: row.server_address,
      serverPort: row.server_port,
      tls: tlsDescription,
      projectRef: target.expectedProjectRef,
      transactionReadOnly: row.transaction_read_only,
    };
  } finally {
    await client.query('ROLLBACK');
  }
}

export async function acquireMigrationLock(client) {
  await client.query('SELECT pg_advisory_lock($1, $2)', [LOCK_CLASS, LOCK_OBJECT]);
}

export async function releaseMigrationLock(client) {
  await client.query('SELECT pg_advisory_unlock($1, $2)', [LOCK_CLASS, LOCK_OBJECT]);
}

export async function tableExists(client) {
  const result = await client.query('SELECT to_regclass($1) AS relation', [`${LEDGER_SCHEMA}.${LEDGER_TABLE}`]);
  return result.rows[0]?.relation !== null;
}

export async function createLedger(client) {
  await client.query(`
    CREATE TABLE hms.schema_migrations (
      id bigint GENERATED ALWAYS AS IDENTITY,
      version text NOT NULL,
      migration_name text NOT NULL,
      checksum char(64) NOT NULL,
      record_type text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      execution_time_ms bigint NOT NULL,
      applied_by name NOT NULL DEFAULT current_user,
      status text NOT NULL,
      details jsonb NOT NULL DEFAULT '{}'::jsonb,
      CONSTRAINT schema_migrations_pkey PRIMARY KEY (id),
      CONSTRAINT schema_migrations_version_unique UNIQUE (version),
      CONSTRAINT schema_migrations_migration_name_unique UNIQUE (migration_name),
      CONSTRAINT schema_migrations_checksum_format CHECK (checksum ~ '^[0-9a-f]{64}$'),
      CONSTRAINT schema_migrations_execution_time_nonnegative CHECK (execution_time_ms >= 0),
      CONSTRAINT schema_migrations_record_type_check CHECK (record_type IN ('baseline', 'migration', 'clean_install_seed')),
      CONSTRAINT schema_migrations_status_check CHECK (status IN ('baseline', 'applied', 'adopted')),
      CONSTRAINT schema_migrations_record_status CHECK (
        (record_type = 'baseline' AND status = 'baseline') OR
        (record_type = 'migration' AND status IN ('applied', 'adopted')) OR
        (record_type = 'clean_install_seed' AND status = 'applied')
      )
    )
  `);
  await client.query(`
    CREATE UNIQUE INDEX schema_migrations_one_baseline
    ON hms.schema_migrations (record_type) WHERE record_type = 'baseline'
  `);
  await verifyLedgerShape(client);
}

export async function verifyLedgerShape(client) {
  const columnsResult = await client.query(`
    SELECT column_name, data_type, udt_name, is_nullable, is_identity
    FROM information_schema.columns
    WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position
  `, [LEDGER_SCHEMA, LEDGER_TABLE]);
  const expectedTypes = [
    ['id', 'bigint', 'int8', 'NO', 'YES'],
    ['version', 'text', 'text', 'NO', 'NO'],
    ['migration_name', 'text', 'text', 'NO', 'NO'],
    ['checksum', 'character', 'bpchar', 'NO', 'NO'],
    ['record_type', 'text', 'text', 'NO', 'NO'],
    ['applied_at', 'timestamp with time zone', 'timestamptz', 'NO', 'NO'],
    ['execution_time_ms', 'bigint', 'int8', 'NO', 'NO'],
    ['applied_by', 'name', 'name', 'NO', 'NO'],
    ['status', 'text', 'text', 'NO', 'NO'],
    ['details', 'jsonb', 'jsonb', 'NO', 'NO'],
  ];
  const actualTypes = columnsResult.rows.map(({ column_name, data_type, udt_name, is_nullable, is_identity }) => [column_name, data_type, udt_name, is_nullable, is_identity]);
  if (JSON.stringify(actualTypes) !== JSON.stringify(expectedTypes) || columnsResult.rows.length !== LEDGER_COLUMNS.length) {
    throw new MigrationRunnerError('Existing HMS schema_migrations ledger has an unexpected column layout; refusing to use it.');
  }
  const constraintsResult = await client.query(`
    SELECT c.conname, c.contype, c.convalidated, pg_get_constraintdef(c.oid) AS definition
    FROM pg_constraint c
    JOIN pg_class r ON r.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = r.relnamespace
    WHERE n.nspname = $1 AND r.relname = $2 ORDER BY c.conname
  `, [LEDGER_SCHEMA, LEDGER_TABLE]);
  const expectedConstraints = [
    ['schema_migrations_checksum_format', 'c'],
    ['schema_migrations_execution_time_nonnegative', 'c'],
    ['schema_migrations_migration_name_unique', 'u'],
    ['schema_migrations_pkey', 'p'],
    ['schema_migrations_record_status', 'c'],
    ['schema_migrations_record_type_check', 'c'],
    ['schema_migrations_status_check', 'c'],
    ['schema_migrations_version_unique', 'u'],
  ];
  const actualConstraints = constraintsResult.rows.map(({ conname, contype }) => [conname, contype]);
  const recordTypeConstraint = constraintsResult.rows.find((row) => row.conname === 'schema_migrations_record_type_check')?.definition ?? '';
  const recordStatusConstraint = constraintsResult.rows.find((row) => row.conname === 'schema_migrations_record_status')?.definition ?? '';
  const recordTypeValues = [...recordTypeConstraint.matchAll(/'([^']+)'/g)].map((match) => match[1]).sort();
  const oldRecordTypes = ['baseline', 'migration'];
  const cleanRecordTypes = ['baseline', 'clean_install_seed', 'migration'];
  const oldRecordStatus = !recordStatusConstraint.includes('clean_install_seed');
  const cleanRecordStatus = recordStatusConstraint.includes('clean_install_seed');
  const recordTypeShapeValid = JSON.stringify(recordTypeValues) === JSON.stringify(oldRecordTypes)
    || JSON.stringify(recordTypeValues) === JSON.stringify(cleanRecordTypes);
  const recordStatusShapeValid = (recordTypeValues.includes('clean_install_seed') && cleanRecordStatus)
    || (!recordTypeValues.includes('clean_install_seed') && oldRecordStatus);
  if (JSON.stringify(actualConstraints) !== JSON.stringify(expectedConstraints)
    || constraintsResult.rows.some((row) => !row.convalidated)
    || !recordTypeShapeValid || !recordStatusShapeValid) {
    throw new MigrationRunnerError('Existing HMS schema_migrations ledger has unexpected or unvalidated constraints.');
  }
  const indexResult = await client.query(`
    SELECT indexname, indexdef FROM pg_indexes
    WHERE schemaname=$1 AND tablename=$2 ORDER BY indexname
  `, [LEDGER_SCHEMA, LEDGER_TABLE]);
  const baselineIndex = indexResult.rows.find((row) => row.indexname === 'schema_migrations_one_baseline');
  if (!baselineIndex || !/^CREATE UNIQUE INDEX schema_migrations_one_baseline ON hms\.schema_migrations USING btree \(record_type\) WHERE \(record_type = 'baseline'::text\)$/i.test(baselineIndex.indexdef)) {
    throw new MigrationRunnerError('Existing HMS migration ledger is missing its one-baseline uniqueness guard.');
  }
  // RLS must never be able to hide ledger rows from the runner. Since 20261130 every hms table has
  // RLS enabled (no policies) to block the public API; that is safe for the ledger only when RLS is
  // not FORCED, no policy exists, and the runner connects as the table owner or a role that
  // bypasses RLS (owners are not subject to non-forced RLS).
  const rls = await client.query(`
    SELECT c.relrowsecurity, c.relforcerowsecurity,
           (SELECT count(*)::integer FROM pg_policy p WHERE p.polrelid=c.oid) AS policies,
           (pg_get_userbyid(c.relowner) = current_user
             OR EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname = current_user AND (r.rolsuper OR r.rolbypassrls))) AS runner_bypasses_rls
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=$1 AND c.relname=$2
  `, [LEDGER_SCHEMA, LEDGER_TABLE]);
  const ledgerRls = rls.rows[0];
  if (rls.rows.length !== 1 || ledgerRls.relforcerowsecurity || Number(ledgerRls.policies) !== 0
    || (ledgerRls.relrowsecurity && ledgerRls.runner_bypasses_rls !== true)) {
    throw new MigrationRunnerError('The HMS migration ledger must not have forced RLS or policies attached, and RLS must not hide ledger rows from the runner.');
  }
  return true;
}

function baselineDetails(baselineInfo, targetProjectRef = 'local-test') {
  const value = baselineInfo.value;
  return {
    baseline_version: value.baseline.version,
    cutoff_version: value.baseline.cutoffVersion,
    historical_migration_count: value.baseline.historicalMigrationCount,
    historical_manifest_sha256: value.baseline.historicalManifestSha256,
    baseline_manifest_sha256: baselineInfo.checksum,
    schema_capture_sha256: value.baseline.schemaCapture.sha256,
    schema_fingerprint_format: value.baseline.schemaCapture.fingerprintFormat,
    schema_fingerprint_sha256: value.baseline.schemaCapture.fingerprintSha256,
    target_project_ref: targetProjectRef ?? 'local-test',
    representation: 'one baseline marker; historical files are preserved and are not individually claimed as applied',
  };
}

async function verifyCleanInstallProvenance(client, provenance, baselineInfo, targetProjectRef, cleanInstallSeeds) {
  if (!provenance || provenance.format !== CLEAN_INSTALL_PROVENANCE_FORMAT || targetProjectRef !== 'local-test') return false;
  const seed = cleanInstallSeeds.find((item) => item.cleanInstallOnly);
  if (!seed || provenance.baselineArtifactSha256 !== seed.baselineArtifactSha256
    || provenance.baselineFingerprintSha256 !== baselineInfo.value.baseline.schemaCapture.fingerprintSha256
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(provenance.provisionerRunId ?? '')
    || !String(provenance.database ?? '').startsWith(CLEAN_INSTALL_DATABASE_PREFIX)
    || !isLoopback(provenance.host ?? '')) return false;
  const result = await client.query(`
    SELECT current_database() AS database_name,
           inet_server_addr()::text AS server_address,
           inet_server_port() AS server_port,
           shobj_description(d.oid, 'pg_database') AS database_comment
    FROM pg_database d WHERE d.datname = current_database()
  `);
  const row = result.rows[0];
  return Boolean(row)
    && row.database_name === provenance.database
    && row.server_port === provenance.port
    && isLoopback(row.server_address ?? '')
    && row.database_comment === `${CLEAN_INSTALL_RUN_COMMENT_PREFIX}${provenance.provisionerRunId}`;
}

export async function readLedgerState(client, baselineInfo, migrations, targetProjectRef = 'local-test', cleanInstallSeeds = []) {
  const normalizedProjectRef = targetProjectRef ?? 'local-test';
  if (!(await tableExists(client))) {
    const candidates = new Map(baselineInfo.value.postBaselineAdoptionCandidates.map((item) => [item.version, item]));
    const migrationStates = [
      ...cleanInstallSeeds.map((seed) => ({ ...seed, state: 'clean-install-only' })),
      ...migrations.map((migration) => {
        const candidate = candidates.get(migration.version);
        if (candidate && migration.name === candidate.filename && migration.checksum === candidate.sha256) {
          return { ...migration, state: 'adoption-required', evidenceReport: candidate.evidenceReport };
        }
        return { ...migration, state: 'pending' };
      }),
    ].sort((a, b) => a.version.localeCompare(b.version, 'en'));
    return { exists: false, baseline: null, rows: [], migrationStates, cleanInstall: false };
  }
  await verifyLedgerShape(client);
  const result = await client.query(`SELECT version, migration_name, checksum, record_type, status, details, applied_at, execution_time_ms FROM hms.schema_migrations ORDER BY id`);
  const rows = result.rows;
  const baselineRows = rows.filter((row) => row.record_type === 'baseline');
  if (baselineRows.length > 1) throw new MigrationRunnerError('More than one baseline row is present in hms.schema_migrations.');
  const baseline = baselineRows[0] ?? null;
  let cleanInstall = false;
  if (baseline) {
    const expected = baselineDetails(baselineInfo, normalizedProjectRef);
    if (baseline.version !== `baseline:${baselineInfo.value.baseline.version}` || baseline.migration_name !== `baseline:${baselineInfo.value.baseline.version}` || baseline.checksum.trim() !== baselineInfo.checksum || baseline.status !== 'baseline') {
      throw new MigrationRunnerError('Recorded baseline marker does not match the reviewed local baseline manifest.');
    }
    for (const [key, value] of Object.entries(expected)) {
      if (baseline.details?.[key] !== value) throw new MigrationRunnerError('Recorded baseline details do not match the reviewed local baseline manifest.');
    }
    const provenance = baseline.details?.clean_install_provenance;
    if (provenance) {
      cleanInstall = await verifyCleanInstallProvenance(client, provenance, baselineInfo, normalizedProjectRef, cleanInstallSeeds);
      if (!cleanInstall) throw new MigrationRunnerError('Clean-install provenance does not match this prefixed loopback database and verified provisioner run.');
    }
  }

  const byVersion = new Map([...migrations, ...cleanInstallSeeds].map((migration) => [migration.version, migration]));
  const migrationRows = rows.filter((row) => row.record_type === 'migration');
  const seedRows = rows.filter((row) => row.record_type === 'clean_install_seed');
  const operationRows = [...migrationRows, ...seedRows];
  if (seedRows.length && !cleanInstall) throw new MigrationRunnerError('A clean-install seed ledger entry exists without verified clean-install provenance.');
  for (const row of operationRows) {
    if (row.version.slice(0, 8) <= baselineInfo.value.baseline.cutoffVersion) {
      throw new MigrationRunnerError(`Ledger contains a historical operation entry that must remain represented by the baseline only: ${row.migration_name}`);
    }
    const migration = byVersion.get(row.version);
    if (!migration || migration.name !== row.migration_name) throw new MigrationRunnerError(`Ledger contains an unknown migration or clean-install seed entry: ${row.migration_name}`);
    const isSeedRow = row.record_type === 'clean_install_seed';
    if (isSeedRow !== Boolean(migration.cleanInstallOnly)) throw new MigrationRunnerError(`Ledger record type does not match operation kind: ${row.migration_name}`);
    if (migration.checksum !== row.checksum.trim()) throw new MigrationRunnerError(`Applied operation checksum mismatch: ${row.migration_name}`);
    if (isSeedRow ? row.status !== 'applied' : !['applied', 'adopted'].includes(row.status)) {
      throw new MigrationRunnerError(`Ledger contains a non-success status for ${row.migration_name}.`);
    }
    const adoptionCandidate = baselineInfo.value.postBaselineAdoptionCandidates.find((candidate) => candidate.version === row.version && candidate.filename === row.migration_name);
    if (cleanInstall && adoptionCandidate && row.status !== 'applied') {
      throw new MigrationRunnerError(`Fresh clean-install migration must have an applied ledger status: ${row.migration_name}`);
    }
    if (isSeedRow && row.details?.provisioner_run_id !== baseline.details?.clean_install_provenance?.provisionerRunId) {
      throw new MigrationRunnerError(`Clean-install seed provenance does not match the baseline install: ${row.migration_name}`);
    }
  }
  if (operationRows.length !== new Set(operationRows.map((row) => row.version)).size) {
    throw new MigrationRunnerError('Ledger contains duplicate migration or clean-install seed versions.');
  }
  const recorded = new Map(operationRows.map((row) => [row.version, row]));
  const candidates = new Map(baselineInfo.value.postBaselineAdoptionCandidates.map((item) => [item.version, item]));
  const seedStates = cleanInstallSeeds.map((seed) => {
    const row = recorded.get(seed.version);
    if (row) return { ...seed, state: row.status, appliedAt: row.applied_at, executionTimeMs: Number(row.execution_time_ms) };
    return { ...seed, state: cleanInstall ? 'pending' : 'clean-install-only' };
  });
  const seedStateByVersion = new Map(seedStates.map((seed) => [seed.version, seed.state]));
  const migrationStates = migrations.map((migration) => {
    const row = recorded.get(migration.version);
    const candidate = candidates.get(migration.version);
    if (row) return { ...migration, state: row.status, appliedAt: row.applied_at, executionTimeMs: Number(row.execution_time_ms) };
    if (candidate && migration.name === candidate.filename && migration.checksum === candidate.sha256) {
      if (!cleanInstall) return { ...migration, state: 'adoption-required', evidenceReport: candidate.evidenceReport };
      const prerequisites = cleanInstallSeeds.filter((seed) => seed.requiresBefore.includes(migration.version));
      if (!prerequisites.length || prerequisites.some((seed) => seedStateByVersion.get(seed.version) !== 'applied')) {
        return { ...migration, state: 'clean-install-prerequisite-required', requiredSeeds: prerequisites.map((seed) => seed.version) };
      }
      return { ...migration, state: 'pending' };
    }
    return { ...migration, state: 'pending' };
  });
  return {
    exists: true,
    baseline,
    rows,
    cleanInstall,
    migrationStates: [...seedStates, ...migrationStates].sort((a, b) => a.version.localeCompare(b.version, 'en')),
  };
}

export async function adoptBaseline({ client, baselineInfo, target, confirmation, schemaFingerprint, schemaPreflightVerified }) {
  const expectedFingerprint = baselineInfo.value.baseline.schemaCapture.fingerprintSha256;
  if (confirmation !== baselineInfo.value.baseline.version) throw new MigrationRunnerError(`Baseline adoption requires --confirm-baseline=${baselineInfo.value.baseline.version}.`);
  if (schemaPreflightVerified !== true) throw new MigrationRunnerError('Baseline adoption requires --confirm-schema-preflight=YES after an independent read-only schema comparison.');
  if (schemaFingerprint !== expectedFingerprint) throw new MigrationRunnerError('Baseline adoption requires the reviewed schema fingerprint to match the approved baseline.');
  await acquireMigrationLock(client);
  try {
    const actualFingerprint = await fingerprintDatabaseSchema(client);
    if (actualFingerprint !== expectedFingerprint) throw new MigrationRunnerError('The live HMS schema fingerprint does not match the reconciled captured baseline.');
    const ledgerPresent = await tableExists(client);
    if (ledgerPresent) {
      await verifyLedgerShape(client);
      const current = await client.query(`SELECT count(*)::integer AS count FROM hms.schema_migrations`);
      if (Number(current.rows[0].count) > 0) throw new MigrationRunnerError('Baseline adoption requires an empty HMS migration ledger.');
    }
    const details = baselineDetails(baselineInfo, target.expectedProjectRef);
    details.schema_fingerprint_asserted_by_operator = schemaFingerprint;
    await client.query('BEGIN');
    try {
      if (!ledgerPresent) await createLedger(client);
      await client.query(`
        INSERT INTO hms.schema_migrations
          (version, migration_name, checksum, record_type, execution_time_ms, status, details)
        VALUES ($1, $1, $2, 'baseline', 0, 'baseline', $3::jsonb)
      `, [`baseline:${baselineInfo.value.baseline.version}`, baselineInfo.checksum, JSON.stringify(details)]);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
  } finally { await releaseMigrationLock(client); }
}

export async function recordCleanInstallBaseline({ client, baselineInfo, target, cleanInstallSeeds, provisionerRunId }) {
  const expectedFingerprint = baselineInfo.value.baseline.schemaCapture.fingerprintSha256;
  if (target.kind !== 'local-test' || !isLoopback(target.host)
    || !target.database.startsWith(CLEAN_INSTALL_DATABASE_PREFIX)
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(provisionerRunId ?? '')) {
    throw new MigrationRunnerError('Clean-install baseline recording requires a provisioner-owned prefixed loopback target and run identifier.');
  }
  const seed = cleanInstallSeeds.find((item) => item.cleanInstallOnly);
  if (!seed || seed.baselineFingerprintSha256 !== expectedFingerprint || !/^[a-f0-9]{64}$/.test(seed.baselineArtifactSha256 ?? '')) {
    throw new MigrationRunnerError('Clean-install baseline recording requires a verified seed manifest pinned to this baseline and schema artifact.');
  }
  const identity = await verifyDatabaseIdentity(client, target);
  if (identity.database !== target.database || identity.serverPort !== target.port || !isLoopback(identity.serverAddress ?? '')) {
    throw new MigrationRunnerError('Clean-install baseline target identity does not match the provisioned loopback database.');
  }
  await client.query('BEGIN TRANSACTION READ ONLY');
  let actualFingerprint;
  let databaseComment;
  try {
    actualFingerprint = await fingerprintDatabaseSchema(client);
    const marker = await client.query(`
      SELECT shobj_description(d.oid, 'pg_database') AS database_comment
      FROM pg_database d WHERE d.datname = current_database()
    `);
    databaseComment = marker.rows[0]?.database_comment;
    if (await tableExists(client)) throw new MigrationRunnerError('A fresh clean-install target must not already contain hms.schema_migrations.');
  } finally { await client.query('ROLLBACK'); }
  if (actualFingerprint !== expectedFingerprint) throw new MigrationRunnerError('The clean-install schema fingerprint does not match the pinned application baseline.');
  if (databaseComment !== `${CLEAN_INSTALL_RUN_COMMENT_PREFIX}${provisionerRunId}`) {
    throw new MigrationRunnerError('The target database comment does not match the disposable provisioner run receipt.');
  }
  const cleanInstallProvenance = {
    format: CLEAN_INSTALL_PROVENANCE_FORMAT,
    provisionerRunId,
    database: identity.database,
    host: target.host,
    port: identity.serverPort,
    serverAddress: identity.serverAddress,
    baselineArtifactSha256: seed.baselineArtifactSha256,
    baselineFingerprintSha256: actualFingerprint,
  };
  await acquireMigrationLock(client);
  try {
    if (await tableExists(client)) throw new MigrationRunnerError('A fresh clean-install target must not already contain hms.schema_migrations.');
    const details = baselineDetails(baselineInfo, 'local-test');
    details.clean_install_provenance = cleanInstallProvenance;
    await client.query('BEGIN');
    try {
      await createLedger(client);
      await client.query(`
        INSERT INTO hms.schema_migrations
          (version, migration_name, checksum, record_type, execution_time_ms, status, details)
        VALUES ($1, $1, $2, 'baseline', 0, 'baseline', $3::jsonb)
      `, [`baseline:${baselineInfo.value.baseline.version}`, baselineInfo.checksum, JSON.stringify(details)]);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
  } finally { await releaseMigrationLock(client); }
  return cleanInstallProvenance;
}

export async function adoptMigration({ client, migration, migrations = [migration], cleanInstallSeeds = [], baselineInfo, evidenceReference, confirmation, postconditionVerified, targetProjectRef = 'local-test' }) {
  const candidate = baselineInfo.value.postBaselineAdoptionCandidates.find((item) => item.version === migration.version && item.filename === migration.name);
  if (!candidate || candidate.sha256 !== migration.checksum) throw new MigrationRunnerError('Only explicitly reviewed post-baseline adoption candidates may be adopted.');
  if (evidenceReference !== candidate.evidenceReport) throw new MigrationRunnerError('Migration adoption requires the exact reviewed evidence reference from the baseline manifest.');
  const evidencePath = path.resolve(ROOT, candidate.evidenceReport);
  if (!evidencePath.startsWith(`${ROOT}${path.sep}`)) throw new MigrationRunnerError('Migration adoption evidence must remain inside the project.');
  let evidence;
  try { evidence = await readFile(evidencePath, 'utf8'); }
  catch { throw new MigrationRunnerError('The reviewed migration adoption evidence file is missing or unreadable.'); }
  if (sha256(Buffer.from(evidence, 'utf8')) !== candidate.evidenceReportSha256) throw new MigrationRunnerError('The migration adoption evidence checksum does not match its approved pin.');
  if (!evidence.includes(candidate.filename) || !/migration was applied|applied and its postflight/i.test(evidence)) {
    throw new MigrationRunnerError('The adoption evidence does not confirm that the candidate migration was applied.');
  }
  if (postconditionVerified !== true) throw new MigrationRunnerError('Migration adoption requires --confirm-postcondition=YES after a fresh read-only postcondition check.');
  if (confirmation !== migration.version) throw new MigrationRunnerError(`Migration adoption requires --confirm-adopt=${migration.version}.`);
  await acquireMigrationLock(client);
  try {
    if (!(await tableExists(client))) throw new MigrationRunnerError('Adopt the reviewed baseline before adopting a post-baseline migration.');
    await verifyLedgerShape(client);
    const state = await readLedgerState(client, baselineInfo, migrations, targetProjectRef, cleanInstallSeeds);
    if (!state.baseline) throw new MigrationRunnerError('Adopt the reviewed baseline before adopting a post-baseline migration.');
    const migrationState = state.migrationStates.find((item) => item.version === migration.version);
    if (migrationState?.state !== 'adoption-required') throw new MigrationRunnerError('This migration is already recorded or is not eligible for adoption.');
    await client.query('BEGIN');
    try {
      await client.query(`
        INSERT INTO hms.schema_migrations
          (version, migration_name, checksum, record_type, execution_time_ms, status, details)
        VALUES ($1, $2, $3, 'migration', 0, 'adopted', $4::jsonb)
      `, [migration.version, migration.name, migration.checksum, JSON.stringify({ evidence_reference: evidenceReference.trim(), adoption_means: 'out-of-band application was reviewed and verified; SQL was not executed by this command' })]);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
  } finally { await releaseMigrationLock(client); }
}

export async function applyMigrations({
  client,
  baselineInfo,
  migrations,
  cleanInstallSeeds = [],
  targetProjectRef = 'local-test',
  onlyVersion = null,
  target = null,
  identity = null,
}) {
  const targeted = onlyVersion !== null
    ? selectTargetedMigration({ onlyVersion, migrations, policies: await readTargetedMigrationPolicies() })
    : null;
  if (targeted) assertTargetedTarget({ target, identity, policy: targeted.policy });
  const ledgerTargetProjectRef = targeted
    ? (target.expectedProjectRef ?? 'local-test')
    : targetProjectRef;
  await acquireMigrationLock(client);
  try {
    if (!(await tableExists(client))) throw new MigrationRunnerError('HMS migration ledger is missing; explicitly adopt the verified baseline before applying migrations.');
    let state = await readLedgerState(client, baselineInfo, migrations, ledgerTargetProjectRef, cleanInstallSeeds);
    if (!state.baseline) throw new MigrationRunnerError('No HMS baseline marker is recorded; explicitly adopt the verified baseline before applying migrations.');
    if (targeted) {
      assertTargetedMigrationState({ state, policy: targeted.policy, cleanInstallSeeds });
      const started = process.hrtime.bigint();
      await client.query('BEGIN');
      try {
        await verifyTargetedSchemaPreconditions(client, targeted.policy);
        await client.query(targeted.executableSql);
        const durationMs = Number((process.hrtime.bigint() - started) / 1_000_000n);
        await client.query(`
          INSERT INTO hms.schema_migrations
            (version, migration_name, checksum, record_type, execution_time_ms, status, details)
          VALUES ($1, $2, $3, 'migration', $4, 'applied', '{}'::jsonb)
        `, [targeted.migration.version, targeted.migration.name, targeted.migration.checksum, durationMs]);
        await client.query('COMMIT');
        return [targeted.migration.name];
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw new MigrationRunnerError(`Targeted migration precondition or SQL failed and was rolled back; no other migrations were run: ${targeted.migration.name} (${error.code ?? 'SQL_ERROR'})`, { cause: error });
      }
    }
    const adoptionRequired = state.migrationStates.find((item) => item.state === 'adoption-required');
    if (adoptionRequired) throw new MigrationRunnerError(`${adoptionRequired.name} is a reviewed out-of-band adoption candidate; adopt it with evidence before running pending SQL.`);
    const completed = [];
    if (state.cleanInstall) {
      const pendingSeeds = state.migrationStates.filter((item) => item.cleanInstallOnly && item.state === 'pending');
      const runId = state.baseline.details.clean_install_provenance.provisionerRunId;
      for (const seed of pendingSeeds) {
        const started = process.hrtime.bigint();
        await client.query('BEGIN');
        try {
          await client.query(seed.executableSql);
          const durationMs = Number((process.hrtime.bigint() - started) / 1_000_000n);
          await client.query(`
            INSERT INTO hms.schema_migrations
              (version, migration_name, checksum, record_type, execution_time_ms, status, details)
            VALUES ($1, $2, $3, 'clean_install_seed', $4, 'applied', $5::jsonb)
          `, [seed.version, seed.name, seed.checksum, durationMs, JSON.stringify({ install_mode: 'clean-disposable', provisioner_run_id: runId })]);
          await client.query('COMMIT');
          completed.push(seed.name);
        } catch (error) {
          await client.query('ROLLBACK').catch(() => {});
          throw new MigrationRunnerError(`Clean-install seed failed and was rolled back; later operations were not run: ${seed.name} (${error.code ?? 'SQL_ERROR'})`, { cause: error });
        }
      }
      state = await readLedgerState(client, baselineInfo, migrations, ledgerTargetProjectRef, cleanInstallSeeds);
    }
    const blockedCandidate = state.migrationStates.find((item) => item.state === 'clean-install-prerequisite-required');
    if (blockedCandidate) throw new MigrationRunnerError(`${blockedCandidate.name} requires its approved clean-install seed to be applied first.`);
    const pending = state.migrationStates.filter((item) => !item.cleanInstallOnly && item.state === 'pending');
    const executableMigrations = pending.map((migration) => ({ ...migration, executableSql: unwrapMigrationTransaction(migration.sql) }));
    for (const migration of executableMigrations) {
      const started = process.hrtime.bigint();
      await client.query('BEGIN');
      try {
        await client.query(migration.executableSql);
        const durationMs = Number((process.hrtime.bigint() - started) / 1_000_000n);
        await client.query(`
          INSERT INTO hms.schema_migrations
            (version, migration_name, checksum, record_type, execution_time_ms, status, details)
          VALUES ($1, $2, $3, 'migration', $4, 'applied', '{}'::jsonb)
        `, [migration.version, migration.name, migration.checksum, durationMs]);
        await client.query('COMMIT');
        completed.push(migration.name);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw new MigrationRunnerError(`Migration failed and was rolled back; later migrations were not run: ${migration.name} (${error.code ?? 'SQL_ERROR'})`, { cause: error });
      }
    }
    return completed;
  } finally { await releaseMigrationLock(client); }
}

function printState({ baselineInfo, state, identity, mode }) {
  const manifest = baselineInfo.value;
  console.log(`Target mode: ${mode}`);
  console.log(`Database: ${identity.database}`);
  console.log(`Project reference: ${identity.projectRef ?? 'local-test'}`);
  console.log(`Database user: ${identity.user}`);
  console.log(`PostgreSQL: ${identity.serverVersion}`);
  console.log(`TLS: ${identity.tls}`);
  console.log(`Read-only identity transaction: ${identity.transactionReadOnly}`);
  console.log(`Migration directory: ${path.relative(ROOT, DEFAULT_MIGRATION_DIR)}`);
  console.log(`Clean-install seed directory: ${path.relative(ROOT, DEFAULT_CLEAN_INSTALL_SEED_DIR)} (clean disposable installs only)`);
  console.log(`Baseline: ${manifest.baseline.version}; cutoff ${manifest.baseline.cutoffVersion}; ${manifest.baseline.historicalMigrationCount} historical files are preserved as baseline history, not individually marked applied.`);
  console.log(`Forward operation order (${state.migrationStates.length}):`);
  for (const item of state.migrationStates) {
    const operationKind = item.cleanInstallOnly ? 'clean-install seed' : 'migration';
    console.log(`  ${item.name}  sha256=${item.checksum}  ${item.state}  [${operationKind}]`);
  }
  console.log(`HMS ledger: ${state.exists ? 'present' : 'absent'}${state.baseline ? `; baseline marker ${state.baseline.version}` : '; explicit baseline adoption required'}`);
}

function usage() {
  console.log('Commands: npm run db:migrate:status | npm run db:migrate:dry-run | npm run db:migrate');
  console.log('Target flags: --target=development --expected-project-ref=<expected-ref> (or --target=local-test with HMS_MIGRATION_TEST_DATABASE_URL)');
  console.log('Reviewed single-migration mode: migrate --only=<migration-version> or dry-run --only=<migration-version>');
  console.log('Writes require --confirm-baseline=<version> --confirm-schema-preflight=YES --schema-fingerprint=<approved-hash>,');
  console.log('  --confirm-adopt=<version> --confirm-postcondition=YES --evidence-ref=<reviewed-report>, or --confirm-apply=YES.');
}

export async function runCli(argv = process.argv.slice(2), dependencies = {}) {
  const command = argv[0];
  const flags = parseArgs(argv.slice(1));
  if (!['status', 'dry-run', 'migrate', 'adopt-baseline', 'adopt'].includes(command)) { usage(); return 2; }
  const hasOnly = flags.has('only');
  const onlyVersion = hasOnly ? flags.get('only') : null;
  if (hasOnly && !['dry-run', 'migrate'].includes(command)) {
    throw new MigrationRunnerError('--only is supported only with the migrate and dry-run commands.');
  }
  const mode = flags.get('target') ?? process.env.HMS_MIGRATION_TARGET;
  if (!mode) throw new MigrationRunnerError('Set --target=development or --target=local-test explicitly.');
  if (hasOnly && !['development', 'local-test'].includes(mode)) {
    throw new MigrationRunnerError('--only requires an explicit development or local-test target; production targets are refused.');
  }
  const target = await (dependencies.resolveTarget ?? resolveTarget)({ mode, flags });
  const baselineInfo = await (dependencies.readBaseline ?? readBaseline)();
  const migrations = await (dependencies.discoverMigrations ?? discoverMigrations)({ baseline: baselineInfo.value });
  const cleanInstallSeeds = await (dependencies.discoverCleanInstallSeeds ?? discoverCleanInstallSeeds)({ baselineInfo });
  const targetedPolicies = hasOnly
    ? await (dependencies.readTargetedMigrationPolicies ?? readTargetedMigrationPolicies)()
    : [];
  const targeted = hasOnly
    ? selectTargetedMigration({ onlyVersion, migrations, policies: targetedPolicies })
    : null;
  if (targeted) {
    assertTargetedTarget({ target, policy: targeted.policy });
    console.log(`Explicitly selected migration: ${targeted.migration.name} (version ${targeted.migration.version}); only this migration is eligible to execute.`);
  }
  const client = dependencies.client ?? new Client(target.options);
  await client.connect();
  try {
    const identity = await (dependencies.verifyDatabaseIdentity ?? verifyDatabaseIdentity)(client, target);
    console.log(`Verified target: db=${identity.database}, user=${identity.user}, port=${identity.serverPort ?? target.port}, project=${identity.projectRef ?? 'local-test'}, TLS=${identity.tls}.`);
    if (targeted) assertTargetedTarget({ target, identity, policy: targeted.policy });
    if (command === 'status' || command === 'dry-run') {
      await client.query('BEGIN TRANSACTION READ ONLY');
      let state;
      try {
        state = await (dependencies.readLedgerState ?? readLedgerState)(client, baselineInfo, migrations, target.expectedProjectRef, cleanInstallSeeds.seeds);
        if (targeted) {
          assertTargetedMigrationState({ state, policy: targeted.policy, cleanInstallSeeds: cleanInstallSeeds.seeds });
          await verifyTargetedSchemaPreconditions(client, targeted.policy);
        }
      }
      finally { await client.query('ROLLBACK'); }
      printState({ baselineInfo, state, identity, mode });
      if (targeted && command === 'dry-run') {
        const skipped = state.migrationStates.filter((item) => !item.cleanInstallOnly && item.state === 'pending' && item.version !== onlyVersion).length;
        console.log(`Targeted dry run: only ${targeted.migration.name} would execute; ${skipped} other pending migration(s) would remain pending.`);
      }
      if (command === 'dry-run') console.log('Dry run: no database writes were issued.');
      return 0;
    }
    if (command === 'adopt-baseline') {
      await (dependencies.adoptBaseline ?? adoptBaseline)({
        client, baselineInfo, target,
        confirmation: flags.get('confirm-baseline'),
        schemaFingerprint: flags.get('schema-fingerprint'),
        schemaPreflightVerified: flags.get('confirm-schema-preflight') === 'YES',
      });
      console.log(`Recorded one baseline marker for ${baselineInfo.value.baseline.version}; historical migrations were not recorded individually.`);
      return 0;
    }
    if (command === 'adopt') {
      const version = flags.get('version');
      const migration = migrations.find((item) => item.version === version);
      if (!migration) throw new MigrationRunnerError('The requested adoption version is not a discovered forward migration.');
      await (dependencies.adoptMigration ?? adoptMigration)({ client, migration, migrations, cleanInstallSeeds: cleanInstallSeeds.seeds, baselineInfo, evidenceReference: flags.get('evidence-ref'), confirmation: flags.get('confirm-adopt'), postconditionVerified: flags.get('confirm-postcondition') === 'YES', targetProjectRef: target.expectedProjectRef });
      console.log(`Recorded ${migration.name} as adopted after explicit evidence reference; its SQL was not executed.`);
      return 0;
    }
    if (flags.get('confirm-apply') !== 'YES') throw new MigrationRunnerError('Migration execution requires --confirm-apply=YES after reviewing the displayed target and pending plan.');
    const completed = await (dependencies.applyMigrations ?? applyMigrations)({
      client,
      baselineInfo,
      migrations,
      cleanInstallSeeds: cleanInstallSeeds.seeds,
      targetProjectRef: target.expectedProjectRef,
      ...(targeted ? { onlyVersion, target, identity } : {}),
    });
    if (targeted) console.log(`Applied and recorded exactly one targeted migration: ${completed[0] ?? targeted.migration.name}.`);
    else console.log(completed.length ? `Applied and recorded ${completed.length} migration/seed operation(s).` : 'No pending migrations or seeds.');
    return 0;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli().then((exitCode) => { process.exitCode = exitCode; }).catch((error) => {
    const errorCode = error?.code ?? error?.cause?.code;
    const description = error?.message || error?.name || String(error);
    const suffix = errorCode ? ` [error code ${errorCode}]` : '';
    console.error(`Migration runner refused or failed: ${description}${suffix}`);
    if (error?.stack) console.error(error.stack);
    else console.error(error);
    if (Array.isArray(error?.errors)) {
      error.errors.forEach((nestedError, index) => {
        console.error(`Underlying error ${index + 1}:`);
        if (nestedError?.stack) console.error(nestedError.stack);
        else console.error(nestedError);
      });
    }
    if (error?.cause) {
      console.error('Caused by:');
      if (error.cause?.stack) console.error(error.cause.stack);
      else console.error(error.cause);
    }
    process.exitCode = 1;
  });
}
