import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { applyMigrations, discoverCleanInstallSeeds, discoverMigrations, readBaseline, recordCleanInstallBaseline } from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) throw new Error('Unsupported psql directive in approved schema artifact.');
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

test('Blood Bank schema, tenant constraints, idempotency uniqueness and immutable history work on disposable PostgreSQL', {
  skip: !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const discovery = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const artifact = await readFile(new URL(`../${discovery.manifest.baseline.schemaArtifact}`, import.meta.url));
  const replay = await withDisposablePostgres({ action: async ({ client, target, runId }) => {
    await client.query('BEGIN');
    try { await client.query(stripPgDumpClientDirectives(artifact.toString('utf8'))); await client.query('COMMIT'); }
    catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
    const cleanInstallSeeds = discovery.seeds;
    await recordCleanInstallBaseline({ client, baselineInfo, target, cleanInstallSeeds, provisionerRunId: runId });
    await applyMigrations({ client, baselineInfo, migrations, cleanInstallSeeds, targetProjectRef: 'local-test' });

    const requiredTables = [
      'blood_action_requests','blood_component_types','blood_donation_qualification_history','blood_donation_screening_evidence',
      'blood_donor_eligibility_assessments','blood_donor_facility_access','blood_facility_policies','blood_grouping_results',
      'blood_issue_receipts','blood_record_amendments','blood_request_decisions','blood_transfusion_observations',
      'blood_transfusion_reactions','blood_transfusion_verifications','blood_transfusions','blood_unit_movements',
      'blood_unit_qualification_history','blood_unit_reservations',
    ];
    const tables = await client.query(`SELECT tablename FROM pg_tables WHERE schemaname='hms' AND tablename=ANY($1::text[]) ORDER BY tablename`, [requiredTables]);
    assert.deepEqual(tables.rows.map((row) => row.tablename), [...requiredTables].sort());
    const components = await client.query(`SELECT code FROM hms.blood_component_types WHERE organization_id IS NULL AND facility_id IS NULL AND active=true ORDER BY code`);
    assert.deepEqual(components.rows.map((row) => row.code), ['cryoprecipitate','other','plasma_product','platelet_product','red_cell_product','whole_blood']);
    const permissions = await client.query(`SELECT code FROM hms.permissions WHERE code LIKE 'blood_%' ORDER BY code`);
    assert.equal(permissions.rowCount, 54);

    const orgA = 'bd000000-0000-4000-8000-000000000001';
    const orgB = 'bd000000-0000-4000-8000-000000000002';
    const facilityA = 'bd000000-0000-4000-8000-000000000011';
    const facilityB = 'bd000000-0000-4000-8000-000000000012';
    const appUser = 'bd000000-0000-4000-8000-000000000021';
    const authUser = 'bd000000-0000-4000-8000-000000000022';
    const staff = 'bd000000-0000-4000-8000-000000000031';
    const donor = 'bd000000-0000-4000-8000-000000000041';
    const eligibility = 'bd000000-0000-4000-8000-000000000051';
    await client.query(`INSERT INTO hms.organizations(id,name) VALUES($1::uuid,'Blood test tenant A'),($2::uuid,'Blood test tenant B')`, [orgA, orgB]);
    await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name) VALUES($1::uuid,$2::uuid,'BB-A','Blood test facility A'),($3::uuid,$4::uuid,'BB-B','Blood test facility B')`, [facilityA, orgA, facilityB, orgB]);
    await client.query(`INSERT INTO hms.app_users(id,auth_user_id,username,status) VALUES($1::uuid,$2::uuid,'bb-integration-user','active')`, [appUser, authUser]);
    await client.query(`INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status) VALUES($1::uuid,$2::uuid,$3::uuid,'BB-STAFF','Blood','Tester','active')`, [staff, orgA, appUser]);
    await client.query(`INSERT INTO hms.blood_donors(id,organization_id,donor_number,full_name,eligibility_status) VALUES($1::uuid,$2::uuid,'BB-DONOR-1','Synthetic Donor','pending')`, [donor, orgA]);
    await client.query(`INSERT INTO hms.blood_donor_facility_access(donor_id,organization_id,facility_id,granted_by_staff_id,granted_by_user_id) VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)`, [donor, orgA, facilityA, staff, appUser]);
    await client.query(`INSERT INTO hms.blood_donor_eligibility_assessments(id,donor_id,organization_id,facility_id,eligibility_status,reason,assessed_by_staff_id,assessed_by_user_id) VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,'deferred','synthetic test reason',$5::uuid,$6::uuid)`, [eligibility, donor, orgA, facilityA, staff, appUser]);

    await assert.rejects(client.query(`INSERT INTO hms.blood_facility_policies(organization_id,facility_id,policy_key) VALUES($1::uuid,$2::uuid,'expiry')`, [orgA, facilityB]), (error) => error.code === '23503');
    await assert.rejects(client.query(`UPDATE hms.blood_donor_eligibility_assessments SET reason='changed' WHERE id=$1::uuid`, [eligibility]), (error) => error.code === '55000');
    await client.query(`UPDATE hms.blood_donor_facility_access SET active=false WHERE donor_id=$1::uuid AND facility_id=$2::uuid`, [donor, facilityA]);
    assert.equal((await client.query(`SELECT active FROM hms.blood_donor_facility_access WHERE donor_id=$1::uuid AND facility_id=$2::uuid`, [donor, facilityA])).rows[0].active, false);

    const requestHash = 'a'.repeat(64);
    await client.query(`INSERT INTO hms.blood_action_requests(organization_id,facility_id,actor_user_id,operation,idempotency_key,request_hash,status,outcome,resource_type,resource_id,completed_at) VALUES($1::uuid,$2::uuid,$3::uuid,'blood.integration','bb-test-key-0001',$4,'completed','{}'::jsonb,'blood_test',$5::uuid,now())`, [orgA, facilityA, appUser, requestHash, donor]);
    await assert.rejects(client.query(`INSERT INTO hms.blood_action_requests(organization_id,facility_id,actor_user_id,operation,idempotency_key,request_hash,status,outcome,resource_type,resource_id,completed_at) VALUES($1::uuid,$2::uuid,$3::uuid,'blood.integration','bb-test-key-0001',$4,'completed','{}'::jsonb,'blood_test',$5::uuid,now())`, [orgA, facilityA, appUser, requestHash, donor]), (error) => error.code === '23505');
    const indexes = await client.query(`SELECT indexname FROM pg_indexes WHERE schemaname='hms' AND indexname IN ('blood_unit_movements_unit_history_idx','blood_units_inventory_idx','blood_requests_facility_status_idx','blood_crossmatches_request_unit_status_idx') ORDER BY indexname`);
    assert.equal(indexes.rowCount, 4);
    return { tables: tables.rowCount, bloodPermissionCount: permissions.rowCount, immutableHistory: true, tenantConstraint: true, idempotencyUnique: true };
  }});
  assert.equal(replay.cleaned, true);
  assert.deepEqual(replay.result, { tables: 18, bloodPermissionCount: 54, immutableHistory: true, tenantConstraint: true, idempotencyUnique: true });
});
