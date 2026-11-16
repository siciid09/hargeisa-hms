import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { discoverCleanInstallSeeds, readBaseline } from '../scripts/hms-migration-runner.mjs';
import { withDisposablePostgres } from './helpers/hms-disposable-postgres.mjs';

const id = () => randomUUID();

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) {
    throw new Error('Unsupported psql directive in the approved schema artifact.');
  }
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

test('location services create only within the authenticated organization and expose active available beds in the selected room', {
  skip: !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL
    && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const discovery = await discoverCleanInstallSeeds({ baselineInfo });
  const artifact = await readFile(new URL(`../${discovery.manifest.baseline.schemaArtifact}`, import.meta.url));
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalCaFile = process.env.DATABASE_CA_FILE;
  const globalForDatabase = globalThis;
  const previousPool = globalForDatabase.pgPool;

  try {
    const replay = await withDisposablePostgres({ action: async ({ client, targetUrl }) => {
      await client.query('BEGIN');
      try { await client.query(stripPgDumpClientDirectives(artifact.toString('utf8'))); await client.query('COMMIT'); }
      catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }

      process.env.DATABASE_URL = targetUrl;
      process.env.DATABASE_CA_FILE = path.resolve('.local-certs/prod-ca-2021.crt');
      const { pool } = await import('../src/lib/database.ts');
      try {
        const organizationA = id();
        const organizationB = id();
        const facilityA = id();
        const secondFacilityA = id();
        const facilityB = id();

        await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2),($3,$4)', [
          organizationA, `Synthetic locations A ${organizationA}`,
          organizationB, `Synthetic locations B ${organizationB}`,
        ]);
        await client.query(`
          INSERT INTO hms.facilities(id,organization_id,code,name,active) VALUES
            ($1,$2,$3,'Synthetic facility A',true),
            ($4,$2,$5,'Synthetic second facility A',true),
            ($6,$7,$8,'Synthetic facility B',true)
        `, [facilityA, organizationA, `LOC-${facilityA.slice(0, 8)}`, secondFacilityA,
          `LOC-${secondFacilityA.slice(0, 7)}`, facilityB, organizationB, `LOC-${facilityB.slice(0, 8)}`]);

        const { createWardService, searchWardsService } = await import('../src/modules/wards/ward.service.ts');
        const { createRoomService, searchRoomsService } = await import('../src/modules/rooms/room.service.ts');
        const { createBedService, searchBedsService } = await import('../src/modules/beds/bed.service.ts');

        const wardA = await createWardService(organizationA, { facilityId: facilityA, code: `WARD-${id().slice(0, 8)}`, name: 'Synthetic Ward A', active: true });
        const wardA2 = await createWardService(organizationA, { facilityId: secondFacilityA, code: `WARD-${id().slice(0, 8)}`, name: 'Synthetic Ward A2', active: true });
        const wardB = await createWardService(organizationB, { facilityId: facilityB, code: `WARD-${id().slice(0, 8)}`, name: 'Synthetic Ward B', active: true });

        await assert.rejects(
          createWardService(organizationA, { facilityId: facilityB, code: `WRONG-${id().slice(0, 8)}`, name: 'Must not cross organizations' }),
          /was not found in this organization/,
        );
        const crossOrganizationWards = await searchWardsService(organizationA, { facilityId: facilityB, page: 1, limit: 100 });
        assert.deepEqual(crossOrganizationWards.data, [], 'organization-scoped search cannot return another organization facility wards');

        const roomA = await createRoomService(organizationA, { wardId: wardA.id, roomNumber: `R-${id().slice(0, 8)}`, active: true });
        const roomA2 = await createRoomService(organizationA, { wardId: wardA2.id, roomNumber: `R-${id().slice(0, 8)}`, active: true });
        await createRoomService(organizationB, { wardId: wardB.id, roomNumber: `R-${id().slice(0, 8)}`, active: true });
        await assert.rejects(createRoomService(organizationA, { wardId: wardB.id, roomNumber: `WRONG-${id().slice(0, 8)}` }), /was not found in this organization/);

        const bedA = await createBedService(organizationA, { wardId: wardA.id, roomId: roomA.id, bedNumber: `BED-${id().slice(0, 8)}`, active: true, operationalStatus: 'available' });
        const bedAInactive = await createBedService(organizationA, { wardId: wardA.id, roomId: roomA.id, bedNumber: `BED-${id().slice(0, 8)}`, active: false, operationalStatus: 'available' });
        const bedAMaintenance = await createBedService(organizationA, { wardId: wardA.id, roomId: roomA.id, bedNumber: `BED-${id().slice(0, 8)}`, active: true, operationalStatus: 'maintenance' });
        const bedA2 = await createBedService(organizationA, { wardId: wardA2.id, roomId: roomA2.id, bedNumber: `BED-${id().slice(0, 8)}`, active: true, operationalStatus: 'available' });
        await createBedService(organizationB, { wardId: wardB.id, bedNumber: `BED-${id().slice(0, 8)}`, active: true, operationalStatus: 'available' });

        await assert.rejects(createBedService(organizationA, { wardId: wardB.id, bedNumber: `WRONG-${id().slice(0, 8)}` }), /was not found in this organization/);
        await assert.rejects(createBedService(organizationA, { wardId: wardA.id, roomId: roomA2.id, bedNumber: `WRONG-${id().slice(0, 8)}` }), /does not belong to the selected ward/);

        const wardsForFacilityA = await searchWardsService(organizationA, { facilityId: facilityA, page: 1, limit: 100 });
        assert.deepEqual(wardsForFacilityA.data.map((ward) => ward.id), [wardA.id]);
        const roomsForWardA = await searchRoomsService(organizationA, { wardId: wardA.id, page: 1, limit: 100 });
        assert.deepEqual(roomsForWardA.data.map((room) => room.id), [roomA.id]);
        const availableForRoomA = await searchBedsService(organizationA, {
          roomId: roomA.id, active: true, operationalStatus: 'available', availableOnly: true, page: 1, limit: 100,
        });
        assert.deepEqual(availableForRoomA.data.map((bed) => bed.id), [bedA.id]);
        assert.equal(bedA.active, true);
        assert.equal(bedA.operationalStatus, 'available');
        assert.ok(!availableForRoomA.data.some((bed) => bed.id === bedAInactive.id || bed.id === bedAMaintenance.id || bed.id === bedA2.id));

        return { wardCountInFacilityA: wardsForFacilityA.data.length, roomCountInWardA: roomsForWardA.data.length, availableBedIds: availableForRoomA.data.map((bed) => bed.id) };
      } finally {
        await pool.end();
        if (globalForDatabase.pgPool === pool) {
          if (previousPool === undefined) delete globalForDatabase.pgPool;
          else globalForDatabase.pgPool = previousPool;
        }
      }
    } });

    assert.equal(replay.cleaned, true, 'the helper dropped this exact run-owned disposable database');
    assert.equal(replay.result.wardCountInFacilityA, 1);
    assert.equal(replay.result.roomCountInWardA, 1);
    assert.equal(replay.result.availableBedIds.length, 1);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
  }
});
