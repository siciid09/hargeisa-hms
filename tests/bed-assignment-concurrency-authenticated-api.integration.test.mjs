import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { register } from 'node:module';
import { after, test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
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
const signingKeyId = 'bed-assignment-concurrency-local-key';
const { privateKey, publicKey } = await generateKeyPair('ES256');
const publicJwk = { ...await exportJWK(publicKey), kid: signingKeyId, alg: 'ES256', use: 'sig' };
const originalSupabaseUrl = process.env.SUPABASE_URL;
const localJwksServer = createServer((request, response) => {
  if (request.url !== '/auth/v1/.well-known/jwks.json') {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify({ keys: [publicJwk] }));
});

await new Promise((resolve, reject) => {
  localJwksServer.once('error', reject);
  localJwksServer.listen(0, '127.0.0.1', resolve);
});
const localJwksBase = `http://127.0.0.1:${localJwksServer.address().port}`;
process.env.SUPABASE_URL = localJwksBase;

after(async () => {
  await new Promise((resolve, reject) => localJwksServer.close((error) => error ? reject(error) : resolve()));
  if (originalSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = originalSupabaseUrl;
});

function stripPgDumpClientDirectives(source) {
  const directives = source.split(/\r?\n/).filter((line) => /^\\/.test(line));
  if (directives.some((line) => !/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*$/.test(line))) {
    throw new Error('Unsupported psql directive in the approved schema artifact.');
  }
  return source.replace(/^\\(?:restrict|unrestrict)\s+[A-Za-z0-9]+\s*\r?\n/gm, '');
}

async function signedToken(authUserId) {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: signingKeyId })
    .setIssuer(`${localJwksBase}/auth/v1`)
    .setAudience('authenticated')
    .setSubject(authUserId)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
}

async function invokeCreate(route, admissionId, authUserId, bedId, label) {
  const token = await signedToken(authUserId);
  const request = new Request(`http://127.0.0.1/api/v1/admissions/${admissionId}/bed-assignments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ bedId, reasonForChange: `Concurrent synthetic assignment ${label}` }),
  });
  const response = await route.POST(request, { params: Promise.resolve({ admissionId }) });
  return { label, status: response.status, body: await response.json() };
}

async function createIdentity(client, { organizationId, authUserId, appUserId, staffId, roleId }) {
  await client.query(
    `INSERT INTO hms.app_users(id,auth_user_id,username,status)
     VALUES($1,$2,$3,'active')`,
    [appUserId, authUserId, `baci-${appUserId.slice(0, 8)}`],
  );
  await client.query(
    `INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
     VALUES($1,$2,$3,$4,'Synthetic','Concurrent Assignee','active')`,
    [staffId, organizationId, appUserId, `BACI-${staffId.slice(0, 8)}`],
  );
  const roleCode = `bed-assignment-concurrency-${id()}`;
  await client.query(
    `INSERT INTO hms.roles(id,organization_id,code,name,active,is_system_role)
     VALUES($1,$2,$3,$4,true,false)`,
    [roleId, organizationId, roleCode, `Synthetic ${roleCode}`],
  );
  const grant = await client.query(
    `INSERT INTO hms.role_permissions(role_id,permission_id)
     SELECT $1,p.id FROM hms.permissions p WHERE p.code='bed_assignments.create'`,
    [roleId],
  );
  assert.equal(grant.rowCount, 1, 'clean-install replay must register bed_assignments.create');
  await client.query(
    `INSERT INTO hms.user_roles(user_id,role_id,active,facility_id,department_id)
     VALUES($1,$2,true,NULL,NULL)`,
    [appUserId, roleId],
  );
  return { authUserId, appUserId, staffId };
}

async function createSyntheticAdmission(client, services, { organizationId, facilityId, authUserId }, label) {
  const patientId = id();
  const encounterId = id();
  await client.query(`
    INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,last_name)
    VALUES($1,$2,$3,'Synthetic',$4)
  `, [patientId, organizationId, `BACI-MRN-${patientId}`, `Concurrent ${label}`]);
  await client.query(`
    INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status)
    VALUES($1,$2,$3,$4,'inpatient','in_progress')
  `, [encounterId, facilityId, patientId, `BACI-ENC-${encounterId}`]);
  const admission = await services.createAdmissionService(
    organizationId,
    authUserId,
    { encounterId, patientId, admissionType: 'inpatient', admittedAt: new Date().toISOString() },
  );
  assert.equal(admission.status, 'admitted');
  return admission;
}

test('concurrent authenticated requests cannot assign one bed to two admissions', {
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

  try {
    const replay = await withDisposablePostgres({
      provisioningUrl: process.env.HMS_MIGRATION_TEST_PROVISIONING_URL,
      action: async ({ client, target, targetUrl, runId }) => {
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
          const route = await import('../src/app/api/v1/admissions/[admissionId]/bed-assignments/route.ts');
          const services = {
            createAdmissionService: (await import('../src/modules/admissions/admission.service.ts')).createAdmissionService,
            createWardService: (await import('../src/modules/wards/ward.service.ts')).createWardService,
            createRoomService: (await import('../src/modules/rooms/room.service.ts')).createRoomService,
            createBedService: (await import('../src/modules/beds/bed.service.ts')).createBedService,
            searchBedsService: (await import('../src/modules/beds/bed.service.ts')).searchBedsService,
          };

          const permission = await client.query(
            `SELECT code FROM hms.permissions WHERE code='bed_assignments.create'`,
          );
          assert.equal(permission.rowCount, 1, 'clean-install replay must register bed_assignments.create');

          const organizationId = id();
          await client.query('INSERT INTO hms.organizations(id,name) VALUES($1,$2)', [
            organizationId, `Synthetic concurrent bed organization ${organizationId}`,
          ]);
          const facilityId = id();
          await client.query(
            `INSERT INTO hms.facilities(id,organization_id,code,name,active)
             VALUES($1,$2,$3,$4,true)`,
            [facilityId, organizationId, `BACI-${facilityId.slice(0, 8)}`, 'Synthetic concurrent bed facility'],
          );
          const assigneeA = await createIdentity(client, {
            organizationId, authUserId: id(), appUserId: id(), staffId: id(), roleId: id(),
          });
          const assigneeB = await createIdentity(client, {
            organizationId, authUserId: id(), appUserId: id(), staffId: id(), roleId: id(),
          });
          const ward = await services.createWardService(organizationId, {
            facilityId, code: `BACI-W-${id().slice(0, 8)}`, name: 'Synthetic concurrent ward', active: true,
          });
          const room = await services.createRoomService(organizationId, {
            wardId: ward.id, roomNumber: `BACI-R-${id().slice(0, 8)}`, active: true,
          });
          const bed = await services.createBedService(organizationId, {
            wardId: ward.id, roomId: room.id, bedNumber: `BACI-B-${id().slice(0, 8)}`,
            active: true, operationalStatus: 'available',
          });
          const admissionA = await createSyntheticAdmission(client, services, {
            organizationId, facilityId, authUserId: assigneeA.authUserId,
          }, 'A');
          const admissionB = await createSyntheticAdmission(client, services, {
            organizationId, facilityId, authUserId: assigneeB.authUserId,
          }, 'B');
          const patientIds = [admissionA.patientId, admissionB.patientId];

          const availableBefore = await services.searchBedsService(organizationId, {
            active: true, operationalStatus: 'available', availableOnly: true, page: 1, limit: 100,
          });
          assert.ok(availableBefore.data.some((row) => row.id === bed.id));

          const snapshot = async () => {
            const assignments = await client.query(`
                SELECT ba.id,ba.admission_id,ba.patient_id,ba.bed_id,ba.assigned_by_staff_id,
                       ba.status,ba.starts_at,ba.ends_at,ba.reason_for_change,ba.metadata
                FROM hms.bed_assignments ba
                WHERE ba.bed_id=$1
                ORDER BY ba.id
              `, [bed.id]);
            const audit = await client.query(`
                SELECT action,entity_type,entity_id,user_id,organization_id,patient_id,encounter_id,
                       new_values,old_values,reason,request_id
                FROM hms.audit_logs
                WHERE organization_id=$1 AND entity_type='bed_assignment'
                  AND patient_id=ANY($2::uuid[])
                ORDER BY entity_id,action
              `, [organizationId, patientIds]);
            const sequences = await client.query(`
                SELECT id,organization_id,facility_id,sequence_key,prefix,next_value,padding,reset_period,last_reset_at
                FROM hms.number_sequences
                WHERE organization_id=$1 AND facility_id=$2
                ORDER BY sequence_key,id
              `, [organizationId, facilityId]);
            const bedState = await client.query(`
                SELECT id,operational_status,active,
                  (SELECT count(*)::integer FROM hms.bed_assignments ba
                   WHERE ba.bed_id=b.id AND ba.status='active' AND ba.ends_at IS NULL) AS active_assignments
                FROM hms.beds b WHERE b.id=$1
              `, [bed.id]);
            assert.equal(bedState.rowCount, 1);
            return {
              assignments: assignments.rows,
              audit: audit.rows,
              sequences: sequences.rows,
              bed: bedState.rows[0],
            };
          };

          const before = await snapshot();
          assert.deepEqual(before.assignments, []);
          assert.deepEqual(before.audit, []);
          assert.equal(before.bed.active_assignments, 0);
          assert.equal(before.bed.operational_status, 'available');

          const responses = await Promise.all([
            invokeCreate(route, admissionA.id, assigneeA.authUserId, bed.id, 'A'),
            invokeCreate(route, admissionB.id, assigneeB.authUserId, bed.id, 'B'),
          ]);
          const winners = responses.filter((response) => response.status === 201);
          const conflicts = responses.filter((response) => response.status === 409);
          assert.equal(winners.length, 1, 'exactly one concurrent request must create the assignment');
          assert.equal(conflicts.length, 1, 'the competing request must receive the established conflict response');
          assert.equal(winners[0].body.success, true);
          assert.equal(conflicts[0].body.success, false);
          assert.equal(conflicts[0].body.error.code, 'ConflictError');

          const winningAdmission = winners[0].body.data.admissionId === admissionA.id ? admissionA : admissionB;
          const winningActor = winningAdmission.id === admissionA.id ? assigneeA : assigneeB;
          assert.ok(winners[0].body.data.id, 'successful response must include the winning assignment ID');
          assert.equal(winners[0].body.data.patientId, winningAdmission.patientId);
          assert.equal(winners[0].body.data.bedId, bed.id);
          assert.equal(winners[0].body.data.assignedByStaffId, winningActor.staffId);
          assert.equal(winners[0].body.data.status, 'active');

          const after = await snapshot();
          assert.equal(after.assignments.length, 1, 'only one assignment row may exist for the contested bed');
          assert.deepEqual(after.assignments[0], {
            id: winners[0].body.data.id,
            admission_id: winningAdmission.id,
            patient_id: winningAdmission.patientId,
            bed_id: bed.id,
            assigned_by_staff_id: winningActor.staffId,
            status: 'active',
            starts_at: after.assignments[0].starts_at,
            ends_at: null,
            reason_for_change: `Concurrent synthetic assignment ${winners[0].label}`,
            metadata: {},
          });
          assert.ok(after.assignments[0].starts_at, 'winning assignment must have a persisted start time');
          assert.equal(after.bed.active_assignments, 1);
          assert.equal(after.bed.operational_status, 'available', 'occupancy is represented by the active assignment');
          assert.deepEqual(after.sequences, before.sequences, 'assignment creation and the losing request must not mutate number sequences');
          assert.equal(after.audit.length, 1, 'only the winning assignment may write an audit event');
          assert.deepEqual(after.audit[0], {
            action: 'bed_assignment.created',
            entity_type: 'bed_assignment',
            entity_id: winners[0].body.data.id,
            user_id: winningActor.appUserId,
            organization_id: organizationId,
            patient_id: winningAdmission.patientId,
            encounter_id: winningAdmission.encounterId,
            new_values: { admissionId: winningAdmission.id, bedId: bed.id, status: 'active' },
            old_values: null,
            reason: null,
            request_id: null,
          });

          const availableAfter = await services.searchBedsService(organizationId, {
            active: true, operationalStatus: 'available', availableOnly: true, page: 1, limit: 100,
          });
          assert.ok(!availableAfter.data.some((row) => row.id === bed.id), 'available-only lookup must exclude the assigned bed');

          const losingAdmission = winningAdmission.id === admissionA.id ? admissionB : admissionA;
          const losingAssignmentCount = await client.query(
            'SELECT count(*)::integer AS count FROM hms.bed_assignments WHERE admission_id=$1 AND status=\'active\' AND ends_at IS NULL',
            [losingAdmission.id],
          );
          assert.equal(losingAssignmentCount.rows[0].count, 0, 'the losing admission must not retain an active assignment');

          return {
            statuses: responses.map(({ status }) => status).sort((a, b) => a - b),
            winningAdmissionId: winningAdmission.id,
            assignmentId: winners[0].body.data.id,
            auditCount: after.audit.length,
          };
        } finally {
          if (pool) await pool.end().catch(() => {});
          if (previousPool === undefined) delete globalForDatabase.pgPool;
          else globalForDatabase.pgPool = previousPool;
          if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
          else process.env.DATABASE_URL = originalDatabaseUrl;
          if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
          else process.env.DATABASE_CA_FILE = originalCaFile;
        }
      },
    });

    assert.equal(replay.cleaned, true);
    assert.equal(replay.host, '127.0.0.1');
    assert.equal(replay.port, 5433);
    assert.deepEqual(replay.result.statuses, [201, 409]);
    assert.ok(replay.result.assignmentId);
    assert.equal(replay.result.auditCount, 1);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
