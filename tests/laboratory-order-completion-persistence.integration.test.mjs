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

test('Laboratory order completes only after synthetic specimen processing and verified result release', {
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
        const labOrders = await import('../src/modules/lab-orders/lab-order.service.ts');
        const labOrderItems = await import('../src/modules/lab-orders/lab-order-item.service.ts');
        const specimens = await import('../src/modules/specimens/specimen.service.ts');
        const labResults = await import('../src/modules/lab-results/lab-result.service.ts');
        const workflow = await import('../src/modules/laboratory-workflow/workflow.service.ts');

        const organizationA = id();
        const organizationB = id();
        const fixtures = [organizationA, organizationB].map((organizationId) => ({
          organizationId,
          facilityId: id(),
          patientId: id(),
          encounterId: id(),
          authUserId: id(),
          appUserId: id(),
          staffId: id(),
          testId: id(),
          requestId: id(),
        }));
        for (const [index, fixture] of fixtures.entries()) {
          const prefix = index === 0 ? 'LA' : 'LB';
          await client.query('INSERT INTO hms.organizations(id,name,timezone) VALUES($1,$2,$3)', [
            fixture.organizationId, `Synthetic Laboratory ${fixture.organizationId}`, 'UTC',
          ]);
          await client.query(`INSERT INTO hms.facilities(id,organization_id,code,name,active)
            VALUES($1,$2,$3,$4,true)`, [fixture.facilityId, fixture.organizationId, `${prefix}-${fixture.facilityId.slice(0, 8)}`, 'Synthetic Laboratory Facility']);
          await client.query(`INSERT INTO hms.app_users(id,auth_user_id,username,status)
            VALUES($1,$2,$3,'active')`, [fixture.appUserId, fixture.authUserId, `${prefix.toLowerCase()}-${fixture.appUserId.slice(0, 8)}`]);
          await client.query(`INSERT INTO hms.staff(id,organization_id,user_id,employee_number,first_name,last_name,employment_status)
            VALUES($1,$2,$3,$4,'Synthetic','Laboratory Operator','active')`, [fixture.staffId, fixture.organizationId, fixture.appUserId, `${prefix}-${fixture.staffId.slice(0, 8)}`]);
          await client.query(`INSERT INTO hms.patients(id,organization_id,medical_record_number,first_name,status,metadata)
            VALUES($1,$2,$3,'Synthetic Laboratory Patient','active','{}'::jsonb)`, [fixture.patientId, fixture.organizationId, `${prefix}-MRN-${fixture.patientId.slice(0, 8)}`]);
          await client.query(`INSERT INTO hms.encounters(id,facility_id,patient_id,encounter_number,encounter_type,status,metadata)
            VALUES($1,$2,$3,$4,'outpatient','in_progress','{}'::jsonb)`, [fixture.encounterId, fixture.facilityId, fixture.patientId, `${prefix}-ENC-${fixture.encounterId.slice(0, 8)}`]);
          await client.query(`INSERT INTO hms.lab_test_catalog(id,organization_id,code,name,specimen_type,active)
            VALUES($1,$2,$3,'Synthetic Complete Blood Count','Whole blood',true)`, [fixture.testId, fixture.organizationId, `${prefix}-CBC-${fixture.testId.slice(0, 8)}`]);
          await client.query(`INSERT INTO hms.service_requests(
            id,facility_id,patient_id,encounter_id,request_number,request_type,service_name,status,intent
          ) VALUES($1,$2,$3,$4,$5,'laboratory','Synthetic CBC','active','order')`, [
            fixture.requestId, fixture.facilityId, fixture.patientId, fixture.encounterId, `${prefix}-SR-${fixture.requestId.slice(0, 8)}`,
          ]);
        }
        const [fixtureA, fixtureB] = fixtures;
        const order = await labOrders.createLabOrderService(fixtureA.organizationId, {
          serviceRequestId: fixtureA.requestId,
          patientId: fixtureA.patientId,
          encounterId: fixtureA.encounterId,
          testId: fixtureA.testId,
          specimenRequired: true,
        }, fixtureA.authUserId);
        assert.equal(order.status, 'draft');
        const orderScope = { organizationId: fixtureA.organizationId, authUserId: fixtureA.authUserId, id: order.id };
        await workflow.transitionOrder(orderScope, 'submitted');
        await workflow.transitionOrder(orderScope, 'in_progress');

        const items = await labOrderItems.getLabOrderItems(fixtureA.organizationId, order.id);
        assert.equal(items.length, 1);
        const specimen = await specimens.createSpecimenService(fixtureA.organizationId, {
          patientId: fixtureA.patientId,
          encounterId: fixtureA.encounterId,
          labOrderId: order.id,
          accessionNumber: `SYN-${id()}`,
          specimenType: 'Whole blood',
        });
        assert.equal(specimen.status, 'pending');
        const specimenScope = { ...orderScope, id: specimen.id };
        await assert.rejects(
          workflow.transitionSpecimen(specimenScope, 'received'),
          /INVALID_SPECIMEN_TRANSITION/,
          'specimen receipt cannot skip collection',
        );
        assert.equal((await specimens.getSpecimenService(fixtureA.organizationId, specimen.id)).status, 'pending');

        await workflow.transitionSpecimen(specimenScope, 'collected');
        await workflow.transitionSpecimen(specimenScope, 'received');
        await workflow.transitionSpecimen(specimenScope, 'processing');
        const processedSpecimen = await workflow.transitionSpecimen(specimenScope, 'processed');
        assert.equal(processedSpecimen.status, 'processed');

        const result = await labResults.createLabResultService(fixtureA.organizationId, fixtureA.authUserId, {
          labOrderId: order.id,
          labOrderItemId: items[0].id,
          specimenId: specimen.id,
          patientId: fixtureA.patientId,
          encounterId: fixtureA.encounterId,
          resultText: 'Synthetic non-clinical CBC result',
        });
        assert.equal(result.resultStatus, 'draft');
        const resultScope = { ...orderScope, id: result.id };
        await workflow.releaseResult(resultScope, 'preliminary');
        await assert.rejects(
          workflow.transitionOrder(orderScope, 'completed'),
          /preliminary result.*finalize and verify/i,
          'an order cannot complete before the result is verified and released as final',
        );
        assert.equal((await labOrders.getLabOrderService(fixtureA.organizationId, order.id)).status, 'in_progress');

        const finalized = await workflow.releaseResult(resultScope, 'final');
        assert.equal(finalized.result_status, 'final');
        assert.equal(finalized.verified_by_staff_id, fixtureA.staffId);
        assert.ok(finalized.verified_at);

        await assert.rejects(
          workflow.transitionOrder({ organizationId: fixtureB.organizationId, authUserId: fixtureB.authUserId, id: order.id }, 'completed'),
          /Laboratory order not found/i,
          'a different organization cannot complete or read the synthetic order through the service scope',
        );
        const stillInProgress = await client.query('SELECT status FROM hms.lab_orders WHERE id=$1 AND patient_id=$2', [order.id, fixtureA.patientId]);
        assert.equal(stillInProgress.rows[0].status, 'in_progress');

        const completed = await workflow.transitionOrder(orderScope, 'completed');
        assert.equal(completed.status, 'completed');
        const persisted = await client.query(`
          SELECT lo.status AS order_status,lo.completed_at,oi.status AS item_status,
                 s.status AS specimen_status,s.collected_by_staff_id,s.received_by_staff_id,
                 s.processing_by_staff_id,s.processed_by_staff_id,
                 lr.result_status,lr.verified_by_staff_id,lr.verified_at,
                 (SELECT count(*)::int FROM hms.audit_logs a
                  WHERE a.organization_id=$1 AND a.entity_id=ANY($2::uuid[])
                    AND a.action=ANY($3::text[])) AS audit_events
          FROM hms.lab_orders lo
          JOIN hms.lab_order_items oi ON oi.lab_order_id=lo.id
          JOIN hms.specimens s ON s.id=$4 AND s.lab_order_id=lo.id
          JOIN hms.lab_results lr ON lr.id=$5 AND lr.lab_order_id=lo.id AND lr.specimen_id=s.id
          WHERE lo.id=$6 AND lo.patient_id=$7
        `, [fixtureA.organizationId, [order.id, specimen.id, result.id], [
          'lab_order.created','lab_order.submitted','lab_order.in_progress','lab_order.completed',
          'specimen.collected','specimen.received','specimen.processing','specimen.processed',
          'lab_result.created','lab_result.preliminary','lab_result.final',
        ], specimen.id, result.id, order.id, fixtureA.patientId]);
        assert.equal(persisted.rowCount, 1);
        assert.equal(persisted.rows[0].order_status, 'completed');
        assert.ok(persisted.rows[0].completed_at);
        assert.equal(persisted.rows[0].item_status, 'completed');
        assert.equal(persisted.rows[0].specimen_status, 'processed');
        assert.deepEqual([
          persisted.rows[0].collected_by_staff_id,
          persisted.rows[0].received_by_staff_id,
          persisted.rows[0].processing_by_staff_id,
          persisted.rows[0].processed_by_staff_id,
        ], [fixtureA.staffId, fixtureA.staffId, fixtureA.staffId, fixtureA.staffId]);
        assert.equal(persisted.rows[0].result_status, 'final');
        assert.equal(persisted.rows[0].verified_by_staff_id, fixtureA.staffId);
        assert.ok(persisted.rows[0].verified_at);
        assert.equal(persisted.rows[0].audit_events, 11);

        const audit = await client.query(`SELECT action,entity_type,entity_id FROM hms.audit_logs
          WHERE organization_id=$1 AND entity_id=ANY($2::uuid[]) ORDER BY action`, [
          fixtureA.organizationId, [order.id, specimen.id, result.id],
        ]);
        const eventKeys = new Set(audit.rows.map((row) => `${row.action}:${row.entity_type}:${row.entity_id}`));
        for (const [action, entityType, entityId] of [
          ['lab_order.created','lab_order',order.id],
          ['lab_order.submitted','lab_order',order.id],
          ['lab_order.in_progress','lab_order',order.id],
          ['lab_order.completed','lab_order',order.id],
          ['specimen.collected','specimen',specimen.id],
          ['specimen.received','specimen',specimen.id],
          ['specimen.processing','specimen',specimen.id],
          ['specimen.processed','specimen',specimen.id],
          ['lab_result.created','lab_result',result.id],
          ['lab_result.preliminary','lab_result',result.id],
          ['lab_result.final','lab_result',result.id],
        ]) assert.ok(eventKeys.has(`${action}:${entityType}:${entityId}`), `expected persisted audit event ${action}`);

        return { orderStatus: persisted.rows[0].order_status, resultStatus: persisted.rows[0].result_status, auditCount: audit.rowCount };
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

    assert.equal(replay.cleaned, true);
    assert.equal(replay.host, '127.0.0.1');
    assert.equal(replay.port, 5433);
    assert.equal(replay.result.orderStatus, 'completed');
    assert.equal(replay.result.resultStatus, 'final');
    assert.equal(replay.result.auditCount, 11);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
    if (previousPool === undefined) delete globalForDatabase.pgPool;
    else globalForDatabase.pgPool = previousPool;
  }
});
