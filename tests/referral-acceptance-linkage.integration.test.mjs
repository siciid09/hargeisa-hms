import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import {
  applyMigrations,
  discoverCleanInstallSeeds,
  discoverMigrations,
  readBaseline,
  recordCleanInstallBaseline,
} from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

register('./helpers/dietary-ts-loader.mjs', import.meta.url);

const id = () => randomUUID();

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) {
    throw new Error('Unsupported psql directive in the approved schema artifact.');
  }
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

test('referral creation, acceptance, and encounter linkage persist through supported services', {
  skip: !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL
    && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const seedDiscovery = await discoverCleanInstallSeeds({ baselineInfo });
  const migrations = await discoverMigrations({ baseline: baselineInfo.value });
  const artifact = await readFile(new URL(`../${seedDiscovery.manifest.baseline.schemaArtifact}`, import.meta.url));
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalCaFile = process.env.DATABASE_CA_FILE;
  const globalForDatabase = globalThis;
  const previousPool = globalForDatabase.pgPool;

  const replay = await withDisposablePostgres({ action: async ({ client, target, targetUrl, runId }) => {
      await client.query('BEGIN');
      try {
        await client.query(stripPgDumpClientDirectives(artifact.toString('utf8')));
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      }
      await recordCleanInstallBaseline({
        client,
        baselineInfo,
        target,
        cleanInstallSeeds: seedDiscovery.seeds,
        provisionerRunId: runId,
      });
      await applyMigrations({
        client,
        baselineInfo,
        migrations,
        cleanInstallSeeds: seedDiscovery.seeds,
        targetProjectRef: 'local-test',
      });

      process.env.DATABASE_URL = targetUrl;
      const testCaFile = path.resolve('.local-certs/prod-ca-2021.crt');
      if (existsSync(testCaFile)) process.env.DATABASE_CA_FILE = testCaFile;
      else delete process.env.DATABASE_CA_FILE;
      delete globalForDatabase.pgPool;

      let pool;
      try {
        ({ pool } = await import('../src/lib/database.ts'));
        const referrals = await import('../src/modules/referrals/referral.service.ts');
        const encounters = await import('../src/modules/encounters/encounter.service.ts');

        const organizationId = id();
        const facilityId = id();
        const departmentId = id();
        const appUserId = id();
        const authUserId = id();
        const staffId = id();
        const patientId = id();
        const otherPatientId = id();

        await client.query('INSERT INTO hms.organizations(id,name,timezone) VALUES($1,$2,$3)', [
          organizationId, `Synthetic referral ${organizationId}`, 'UTC',
        ]);
        await client.query(`
          INSERT INTO hms.facilities(id,organization_id,code,name,active)
          VALUES($1,$2,$3,'Synthetic referral facility',true)
        `, [facilityId, organizationId, `RF-${facilityId.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.departments(id,facility_id,code,name,department_type,active)
          VALUES($1,$2,$3,'Synthetic referral department','outpatient',true)
        `, [departmentId, facilityId, `RF-D-${departmentId.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.app_users(id,auth_user_id,username,status)
          VALUES($1,$2,$3,'active')
        `, [appUserId, authUserId, `rf-${appUserId.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.staff(
            id,organization_id,user_id,employee_number,first_name,last_name,employment_status
          ) VALUES($1,$2,$3,$4,'Synthetic','Referrer','active')
        `, [staffId, organizationId, appUserId, `RF-${staffId.slice(0, 8)}`]);
        await client.query(`
          INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name)
          VALUES($1,$2,$3,'Synthetic','Referral Patient'),($4,$2,$5,'Synthetic','Other Patient')
        `, [patientId, organizationId, `RF-MRN-${patientId}`, otherPatientId, `RF-MRN-${otherPatientId}`]);

        const createEncounter = (forPatientId, suffix) => encounters.createEncounterService(organizationId, {
          facilityId,
          patientId: forPatientId,
          encounterNumber: `RF-ENC-${suffix}-${id()}`,
          encounterType: 'outpatient',
          departmentId,
          attendingStaffId: staffId,
          status: 'planned',
          reasonForVisit: 'Synthetic referral linkage test',
        }, authUserId);
        const encounter = await createEncounter(patientId, 'A');
        const unrelatedEncounter = await createEncounter(otherPatientId, 'B');

        const referral = await referrals.createReferralService(organizationId, {
          patientId,
          fromDepartmentId: departmentId,
          toDepartmentId: departmentId,
          referredByStaffId: staffId,
          reason: 'Synthetic referral acceptance integration test',
          priority: 'routine',
        });
        assert.equal(referral.status, 'requested');
        assert.equal(referral.encounterId, null);
        assert.equal(referral.acceptedAt, null);

        const accepted = await referrals.updateReferralService(organizationId, referral.id, {
          status: 'accepted',
          encounterId: encounter.id,
        });
        assert.equal(accepted.status, 'accepted');
        assert.equal(accepted.encounterId, encounter.id);
        assert.ok(accepted.acceptedAt, 'acceptance assigns acceptedAt through the service');

        const stored = await client.query(`
          SELECT id,patient_id,encounter_id,status,accepted_at
          FROM hms.referrals WHERE id=$1 AND patient_id=$2
        `, [referral.id, patientId]);
        assert.equal(stored.rowCount, 1);
        assert.deepEqual(stored.rows[0], {
          id: referral.id,
          patient_id: patientId,
          encounter_id: encounter.id,
          status: 'accepted',
          accepted_at: new Date(accepted.acceptedAt),
        });

        await assert.rejects(
          referrals.updateReferralService(organizationId, referral.id, {
            encounterId: unrelatedEncounter.id,
          }),
          /encounter does not belong to the selected patient/i,
        );
        const unchanged = await referrals.getReferralService(organizationId, referral.id);
        assert.equal(unchanged.status, 'accepted');
        assert.equal(unchanged.encounterId, encounter.id);
        assert.equal(unchanged.acceptedAt, accepted.acceptedAt);
        return { referralStatus: stored.rows[0].status, linkedEncounterId: stored.rows[0].encounter_id };
      } finally {
        if (pool) await pool.end().catch(() => {});
        if (previousPool === undefined) delete globalForDatabase.pgPool;
        else globalForDatabase.pgPool = previousPool;
        if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = originalDatabaseUrl;
        if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
        else process.env.DATABASE_CA_FILE = originalCaFile;
      }
  } });

  assert.equal(replay.result.referralStatus, 'accepted');
  assert.ok(replay.result.linkedEncounterId);
  assert.equal(replay.cleaned, true);
  assert.equal(replay.host, '127.0.0.1');
  assert.equal(replay.port, 5433);
});
