import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { register } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import {
  discoverCleanInstallSeeds,
  discoverMigrations,
  readBaseline,
  recordCleanInstallBaseline,
  sha256,
  unwrapMigrationTransaction,
} from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

register('./helpers/dietary-ts-loader.mjs', import.meta.url);

const TARGET_VERSION = '20261003_blood_bank_transfusion_workflow';
const ORG_A = 'be100000-0000-4000-8000-000000000001';
const ORG_B = 'be100000-0000-4000-8000-000000000002';
const FACILITY_A = 'be100000-0000-4000-8000-000000000011';
const FACILITY_A2 = 'be100000-0000-4000-8000-000000000012';
const FACILITY_B = 'be100000-0000-4000-8000-000000000013';
const PATIENT_A = 'be100000-0000-4000-8000-000000000021';
const PATIENT_B = 'be100000-0000-4000-8000-000000000022';
const ENCOUNTER_A = 'be100000-0000-4000-8000-000000000031';
const ENCOUNTER_B = 'be100000-0000-4000-8000-000000000032';
const DONOR_A = 'be100000-0000-4000-8000-000000000041';
const DONOR_B = 'be100000-0000-4000-8000-000000000042';
const DONATION_A = 'be100000-0000-4000-8000-000000000051';
const DONATION_B_FACILITY = 'be100000-0000-4000-8000-000000000052';
const UNIT_A = 'be100000-0000-4000-8000-000000000061';
const UNIT_B_FACILITY = 'be100000-0000-4000-8000-000000000062';
const REQUEST_A = 'be100000-0000-4000-8000-000000000071';
const REQUEST_BAD_ENCOUNTER = 'be100000-0000-4000-8000-000000000072';
const CROSSMATCH_A = 'be100000-0000-4000-8000-000000000081';
const CROSSMATCH_BAD_UNIT = 'be100000-0000-4000-8000-000000000082';
const ISSUE_A = 'be100000-0000-4000-8000-000000000091';
const ISSUE_BAD_UNIT = 'be100000-0000-4000-8000-000000000092';
const LEGACY_BLOOD_TABLES = [
  'blood_donors',
  'blood_donations',
  'blood_units',
  'blood_requests',
  'blood_crossmatches',
  'blood_issues',
];

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) {
    throw new Error('Unsupported psql directive in approved schema artifact.');
  }
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

async function rollbackOnError(client, operation) {
  await client.query('BEGIN');
  try {
    const value = await operation();
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

async function readReplayInputs() {
  const baselineInfo = await readBaseline();
  const seedDiscovery = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const targetIndex = migrations.findIndex((migration) => migration.version === TARGET_VERSION);
  assert.notEqual(targetIndex, -1, `${TARGET_VERSION} is discovered after baseline cutoff ${baselineInfo.value.baseline.cutoffVersion}`);
  assert.equal(migrations[targetIndex].name, `${TARGET_VERSION}.sql`);
  const artifact = await readFile(new URL(`../${seedDiscovery.manifest.baseline.schemaArtifact}`, import.meta.url));
  assert.equal(seedDiscovery.manifest.baseline.version, baselineInfo.value.baseline.version);
  assert.equal(sha256(artifact), seedDiscovery.manifest.baseline.schemaArtifactSha256);
  return { baselineInfo, seedDiscovery, migrations, targetIndex, targetMigration: migrations[targetIndex], artifact };
}

async function installPinnedBaseline(client, { baselineInfo, seedDiscovery, artifact, target, runId }) {
  await rollbackOnError(client, async () => {
    await client.query(stripPgDumpClientDirectives(artifact.toString('utf8')));
  });
  await recordCleanInstallBaseline({
    client,
    baselineInfo,
    target,
    cleanInstallSeeds: seedDiscovery.seeds,
    provisionerRunId: runId,
  });
}

async function insertLegacyFixtures(client) {
  await client.query(`
    INSERT INTO hms.organizations(id,name)
    VALUES ($1::uuid,'Synthetic Blood Upgrade A'),($2::uuid,'Synthetic Blood Upgrade B')
  `, [ORG_A, ORG_B]);
  await client.query(`
    INSERT INTO hms.facilities(id,organization_id,code,name)
    VALUES ($1::uuid,$2::uuid,'BB-UP-A','Synthetic Blood Facility A'),
           ($3::uuid,$2::uuid,'BB-UP-A2','Synthetic Blood Facility A2'),
           ($4::uuid,$5::uuid,'BB-UP-B','Synthetic Blood Facility B')
  `, [FACILITY_A, ORG_A, FACILITY_A2, FACILITY_B, ORG_B]);
  await client.query(`
    INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name)
    VALUES ($1::uuid,$2::uuid,'BB-UP-MRN-A','Synthetic','Patient A'),
           ($3::uuid,$4::uuid,'BB-UP-MRN-B','Synthetic','Patient B')
  `, [PATIENT_A, ORG_A, PATIENT_B, ORG_B]);
  await client.query(`
    INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type)
    VALUES ($1::uuid,$2::uuid,$3::uuid,'BB-UP-ENC-A','inpatient'),
           ($4::uuid,$5::uuid,$6::uuid,'BB-UP-ENC-B','inpatient')
  `, [ENCOUNTER_A, FACILITY_A, PATIENT_A, ENCOUNTER_B, FACILITY_B, PATIENT_B]);
  await client.query(`
    INSERT INTO hms.blood_donors(id,organization_id,donor_number,full_name)
    VALUES ($1::uuid,$2::uuid,'BB-UP-DON-A','Synthetic Donor A'),
           ($3::uuid,$4::uuid,'BB-UP-DON-B','Synthetic Donor B')
  `, [DONOR_A, ORG_A, DONOR_B, ORG_B]);

  // The pre-migration schema has independent foreign keys, so these cross-tenant
  // parent combinations are representable legacy rows, not invented columns.
  await client.query(`
    INSERT INTO hms.blood_donations(id,donor_id,facility_id,donation_number,collected_at)
    VALUES ($1::uuid,$2::uuid,$3::uuid,'BB-UP-DONATION-A',now()),
           ($4::uuid,$2::uuid,$5::uuid,'BB-UP-DONATION-MISMATCH',now())
  `, [DONATION_A, DONOR_A, FACILITY_A, DONATION_B_FACILITY, FACILITY_B]);
  await client.query(`
    INSERT INTO hms.blood_units(id,donation_id,facility_id,unit_number,component_type)
    VALUES ($1::uuid,$2::uuid,$3::uuid,'BB-UP-UNIT-A','red_cell_product'),
           ($4::uuid,$2::uuid,$5::uuid,'BB-UP-UNIT-MISMATCH','red_cell_product')
  `, [UNIT_A, DONATION_A, FACILITY_A, UNIT_B_FACILITY, FACILITY_B]);
  await client.query(`
    INSERT INTO hms.blood_requests(id,patient_id,encounter_id,component_type)
    VALUES ($1::uuid,$2::uuid,$3::uuid,'red_cell_product'),
           ($4::uuid,$2::uuid,$5::uuid,'red_cell_product')
  `, [REQUEST_A, PATIENT_A, ENCOUNTER_A, REQUEST_BAD_ENCOUNTER, ENCOUNTER_B]);
  await client.query(`
    INSERT INTO hms.blood_crossmatches(id,blood_request_id,blood_unit_id)
    VALUES ($1::uuid,$2::uuid,$3::uuid),($4::uuid,$2::uuid,$5::uuid)
  `, [CROSSMATCH_A, REQUEST_A, UNIT_A, CROSSMATCH_BAD_UNIT, UNIT_B_FACILITY]);
  await client.query(`
    INSERT INTO hms.blood_issues(id,blood_request_id,blood_unit_id,patient_id,encounter_id)
    VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid),
           ($6::uuid,$2::uuid,$7::uuid,$4::uuid,$5::uuid)
  `, [ISSUE_A, REQUEST_A, UNIT_A, PATIENT_A, ENCOUNTER_A, ISSUE_BAD_UNIT, UNIT_B_FACILITY]);
}

async function snapshotLegacyBloodState(client) {
  const columns = await client.query(`
    SELECT table_name,column_name,ordinal_position
    FROM information_schema.columns
    WHERE table_schema='hms' AND table_name=ANY($1::text[])
    ORDER BY table_name,ordinal_position
  `, [LEGACY_BLOOD_TABLES]);
  const rows = {};
  for (const table of LEGACY_BLOOD_TABLES) {
    const result = await client.query(`SELECT to_jsonb(t) AS row FROM hms.${table} AS t ORDER BY t.id`);
    rows[table] = result.rows;
  }
  return { columns: columns.rows, rows };
}

async function applyExactTargetMigration(client, migration) {
  const sql = unwrapMigrationTransaction(migration.sql);
  await rollbackOnError(client, () => client.query(sql));
}

test('Blood Bank migration upgrade preflight backfills synthetic legacy data and rolls back unresolved ownership', {
  skip: !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const inputs = await readReplayInputs();
  const successfulReplay = await withDisposablePostgres({ action: async ({ client, target, targetUrl, runId }) => {
    await installPinnedBaseline(client, { ...inputs, target, runId });
    await insertLegacyFixtures(client);

    // Apply only the discovered 20261003 migration SQL. The ordered later
    // migrations are intentionally not included in this preflight.
    await applyExactTargetMigration(client, inputs.targetMigration);

    const donations = await client.query(`
      SELECT id,organization_id,facility_id,donor_id FROM hms.blood_donations ORDER BY id
    `);
    assert.deepEqual(donations.rows, [
      { id: DONATION_A, organization_id: ORG_A, facility_id: FACILITY_A, donor_id: DONOR_A },
      { id: DONATION_B_FACILITY, organization_id: ORG_B, facility_id: FACILITY_B, donor_id: DONOR_A },
    ]);
    const units = await client.query(`
      SELECT id,organization_id,facility_id,donation_id FROM hms.blood_units ORDER BY id
    `);
    assert.deepEqual(units.rows, [
      { id: UNIT_A, organization_id: ORG_A, facility_id: FACILITY_A, donation_id: DONATION_A },
      { id: UNIT_B_FACILITY, organization_id: ORG_B, facility_id: FACILITY_B, donation_id: DONATION_A },
    ]);
    const requests = await client.query(`
      SELECT id,organization_id,facility_id,patient_id,encounter_id,request_number
      FROM hms.blood_requests ORDER BY id
    `);
    assert.deepEqual(requests.rows, [
      { id: REQUEST_A, organization_id: ORG_A, facility_id: FACILITY_A, patient_id: PATIENT_A, encounter_id: ENCOUNTER_A, request_number: null },
      { id: REQUEST_BAD_ENCOUNTER, organization_id: ORG_A, facility_id: FACILITY_B, patient_id: PATIENT_A, encounter_id: ENCOUNTER_B, request_number: null },
    ]);
    const linked = await client.query(`
      SELECT c.id,c.organization_id,c.facility_id,c.patient_id,c.blood_request_id,c.blood_unit_id,
             i.organization_id AS issue_organization_id,i.facility_id AS issue_facility_id,
             i.patient_id AS issue_patient_id,i.blood_request_id AS issue_request_id,i.blood_unit_id AS issue_unit_id
      FROM hms.blood_crossmatches c
      JOIN hms.blood_issues i ON i.blood_request_id=c.blood_request_id AND i.blood_unit_id=c.blood_unit_id
      WHERE c.id=$1::uuid
    `, [CROSSMATCH_BAD_UNIT]);
    assert.equal(linked.rowCount, 1);
    assert.deepEqual(linked.rows[0], {
      id: CROSSMATCH_BAD_UNIT,
      organization_id: ORG_A,
      facility_id: FACILITY_A,
      patient_id: PATIENT_A,
      blood_request_id: REQUEST_A,
      blood_unit_id: UNIT_B_FACILITY,
      issue_organization_id: ORG_A,
      issue_facility_id: FACILITY_A,
      issue_patient_id: PATIENT_A,
      issue_request_id: REQUEST_A,
      issue_unit_id: UNIT_B_FACILITY,
    });

    const tenantConstraints = await client.query(`
      SELECT conname,convalidated FROM pg_constraint
      WHERE conname = ANY($1::text[]) ORDER BY conname
    `, [[
      'blood_donations_tenant_fkey',
      'blood_units_donation_tenant_fkey',
      'blood_requests_facility_tenant_fkey',
      'blood_requests_encounter_patient_facility_fkey',
      'blood_crossmatches_unit_tenant_fkey',
      'blood_issues_unit_tenant_fkey',
    ]]);
    assert.equal(tenantConstraints.rowCount, 6);
    assert.ok(tenantConstraints.rows.every((constraint) => constraint.convalidated === false), 'migration declares these existing-data tenant FKs NOT VALID');

    const numberIndex = await client.query(`
      SELECT indexdef FROM pg_indexes
      WHERE schemaname='hms' AND indexname='blood_requests_facility_number_uq'
    `);
    assert.equal(numberIndex.rowCount, 1);
    assert.match(numberIndex.rows[0].indexdef, /UNIQUE INDEX.*\(organization_id, facility_id, request_number\).*WHERE \(request_number IS NOT NULL\)/i);

    // NOT VALID skips historical validation but still protects new writes.
    const donationsBeforeRejectedWrite = await client.query('SELECT id,organization_id,facility_id,donor_id FROM hms.blood_donations ORDER BY id');
    await assert.rejects(client.query(`
      INSERT INTO hms.blood_donations(id,donor_id,facility_id,donation_number,collected_at,organization_id)
      VALUES ('be100000-0000-4000-8000-000000000099'::uuid,$1::uuid,$2::uuid,'BB-UP-NEW-MISMATCH',now(),$3::uuid)
    `, [DONOR_A, FACILITY_B, ORG_A]), (error) => error.code === '23503');
    assert.deepEqual((await client.query('SELECT id,organization_id,facility_id,donor_id FROM hms.blood_donations ORDER BY id')).rows, donationsBeforeRejectedWrite.rows);

    // The source baseline has no request_number column, so all legacy values
    // are necessarily null. Exercise the production sequence service after
    // migration to ensure newly generated values remain scoped and unique.
    const priorDatabaseUrl = process.env.DATABASE_URL;
    const priorCaFile = process.env.DATABASE_CA_FILE;
    const caFile = path.resolve('.local-certs/prod-ca-2021.crt');
    let pool;
    process.env.DATABASE_URL = targetUrl;
    if (existsSync(caFile)) process.env.DATABASE_CA_FILE = caFile;
    else delete process.env.DATABASE_CA_FILE;
    try {
      ({ pool } = await import('../src/lib/database.ts'));
      const blood = await import('../src/modules/blood-workflow/blood-workflow.service.ts');
      const appA = 'be100000-0000-4000-8000-000000000101';
      const authA = 'be100000-0000-4000-8000-000000000102';
      const staffA = 'be100000-0000-4000-8000-000000000103';
      const appB = 'be100000-0000-4000-8000-000000000104';
      const authB = 'be100000-0000-4000-8000-000000000105';
      const staffB = 'be100000-0000-4000-8000-000000000106';
      await client.query(`
        INSERT INTO hms.app_users(id,auth_user_id,username,status)
        VALUES ($1::uuid,$2::uuid,'bb-upgrade-a','active'),($3::uuid,$4::uuid,'bb-upgrade-b','active')
      `, [appA, authA, appB, authB]);
      await client.query(`
        INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
        VALUES ($1::uuid,$2::uuid,$3::uuid,'BB-UPGRADE-A','Synthetic','Actor A','active'),
               ($4::uuid,$5::uuid,$6::uuid,'BB-UPGRADE-B','Synthetic','Actor B','active')
      `, [staffA, ORG_A, appA, staffB, ORG_B, appB]);
      const request = (scope, facilityId, key, patientId) => blood.createBloodRequest(scope, facilityId, key, {
        patientId,
        componentType: 'red_cell_product',
        quantityUnits: 1,
        priority: 'routine',
        reason: 'Synthetic migration preflight sequence assertion',
      });
      const generated = [];
      generated.push(await request({ organizationId: ORG_A, userId: authA }, FACILITY_A, 'bb-upgrade-a-1', PATIENT_A));
      generated.push(await request({ organizationId: ORG_A, userId: authA }, FACILITY_A, 'bb-upgrade-a-2', PATIENT_A));
      generated.push(await request({ organizationId: ORG_A, userId: authA }, FACILITY_A2, 'bb-upgrade-a2-1', PATIENT_A));
      generated.push(await request({ organizationId: ORG_B, userId: authB }, FACILITY_B, 'bb-upgrade-b-1', PATIENT_B));
      const generatedNumbers = generated.map((item) => item.requestNumber);
      assert.equal(new Set(generatedNumbers).size, 4);
      assert.deepEqual(generatedNumbers, [
        `BR-${FACILITY_A.toUpperCase()}-000001`,
        `BR-${FACILITY_A.toUpperCase()}-000002`,
        `BR-${FACILITY_A2.toUpperCase()}-000001`,
        `BR-${FACILITY_B.toUpperCase()}-000001`,
      ]);
      const sequenceRows = await client.query(`
        SELECT organization_id,facility_id,sequence_key,next_value::int AS next_value
        FROM hms.number_sequences WHERE sequence_key='BLOOD-REQUEST' ORDER BY organization_id,facility_id
      `);
      assert.deepEqual(sequenceRows.rows, [
        { organization_id: ORG_A, facility_id: FACILITY_A, sequence_key: 'BLOOD-REQUEST', next_value: 3 },
        { organization_id: ORG_A, facility_id: FACILITY_A2, sequence_key: 'BLOOD-REQUEST', next_value: 2 },
        { organization_id: ORG_B, facility_id: FACILITY_B, sequence_key: 'BLOOD-REQUEST', next_value: 2 },
      ]);
    } finally {
      try {
        await pool?.end();
      } finally {
        if (priorDatabaseUrl === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = priorDatabaseUrl;
        if (priorCaFile === undefined) delete process.env.DATABASE_CA_FILE;
        else process.env.DATABASE_CA_FILE = priorCaFile;
      }
    }

    return { migration: inputs.targetMigration.name, laterMigrationsExecuted: 0 };
  }});
  assert.equal(successfulReplay.cleaned, true, 'successful disposable database was removed by the helper');
  assert.deepEqual(successfulReplay.result, { migration: `${TARGET_VERSION}.sql`, laterMigrationsExecuted: 0 });

  // The approved schema has NOT NULL parent references and legacy foreign keys,
  // so an unresolved owner is not normally insertable. This separate synthetic
  // fixture relaxes one old FK to model pre-existing schema drift and verifies
  // the migration's explicit owner-backfill guard and transactional rollback.
  const rejectedReplay = await withDisposablePostgres({ action: async ({ client, target, runId }) => {
    await installPinnedBaseline(client, { ...inputs, target, runId });
    const orphanFacility = 'be100000-0000-4000-8000-000000000201';
    const orphanDonation = 'be100000-0000-4000-8000-000000000202';
    await client.query(`
      INSERT INTO hms.organizations(id,name) VALUES ($1::uuid,'Synthetic Blood Upgrade Rollback')
    `, [ORG_A]);
    await client.query(`
      INSERT INTO hms.blood_donors(id,organization_id,donor_number,full_name)
      VALUES ($1::uuid,$2::uuid,'BB-UP-ORPHAN-DONOR','Synthetic Orphan Donor')
    `, [DONOR_A, ORG_A]);
    await client.query('ALTER TABLE hms.blood_donations DROP CONSTRAINT blood_donations_facility_id_fkey');
    await client.query(`
      INSERT INTO hms.blood_donations(id,donor_id,facility_id,donation_number,collected_at)
      VALUES ($1::uuid,$2::uuid,$3::uuid,'BB-UP-UNRESOLVED',now())
    `, [orphanDonation, DONOR_A, orphanFacility]);
    const before = await snapshotLegacyBloodState(client);

    await client.query('BEGIN');
    let migrationError;
    try {
      await client.query(unwrapMigrationTransaction(inputs.targetMigration.sql));
      await client.query('COMMIT');
    } catch (error) {
      migrationError = error;
      await client.query('ROLLBACK').catch(() => {});
    }
    assert.ok(migrationError, 'unresolved ownership must stop the migration');
    assert.match(migrationError.message, /Blood Bank tenant backfill found a row without an owning organization/);

    const after = await snapshotLegacyBloodState(client);
    assert.deepEqual(after, before, 'all affected legacy Blood Bank rows and schema columns remain unchanged after rollback');
    assert.equal(after.columns.some((column) => column.table_name === 'blood_donations' && column.column_name === 'organization_id'), false);
    return { rejectedByGuard: true, rollbackVerified: true };
  }});
  assert.equal(rejectedReplay.cleaned, true, 'rejected disposable database was removed by the helper');
  assert.deepEqual(rejectedReplay.result, { rejectedByGuard: true, rollbackVerified: true });
});
