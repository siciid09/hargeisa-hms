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

test('dispense service persists only eligible synthetic orders and leaves rejected attempts without records', {
  skip: !process.env.HMS_MIGRATION_TEST_PROVISIONING_URL
    && 'HMS_MIGRATION_TEST_PROVISIONING_URL is not configured; no database was created',
}, async () => {
  const baselineInfo = await readBaseline();
  const seedDiscovery = await discoverCleanInstallSeeds({ baselineInfo });
  const schemaArtifactPath = new URL(`../${seedDiscovery.manifest.baseline.schemaArtifact}`, import.meta.url);
  const schemaArtifact = await readFile(schemaArtifactPath);

  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalCaFile = process.env.DATABASE_CA_FILE;
  const globalForDatabase = globalThis;
  const previousGlobalPool = globalForDatabase.pgPool;

  try {
    const replay = await withDisposablePostgres({ action: async ({ client, targetUrl, target }) => {
      assert.equal(target.kind, 'local-test');
      assert.match(target.database, /^hms_migration_runner_test_/);
      assert.ok(['localhost', '127.0.0.1', '::1', '[::1]'].includes(target.host));
      const schemaSql = stripPgDumpClientDirectives(schemaArtifact.toString('utf8'));
      await client.query('BEGIN');
      try {
        await client.query(schemaSql);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      }

      process.env.DATABASE_URL = targetUrl;
      process.env.DATABASE_CA_FILE = path.resolve('.local-certs/prod-ca-2021.crt');
      const { pool } = await import('../src/lib/database.ts');

      try {
        const organizationId = id();
        const patientId = id();
        const medicationId = id();
        const appUserId = id();
        const authUserId = id();
        const staffId = id();
        const eligibleRequestId = id();

        await client.query(
          'INSERT INTO hms.organizations (id, name) VALUES ($1, $2)',
          [organizationId, `Synthetic dispense eligibility test ${organizationId}`],
        );
        await client.query(
          `INSERT INTO hms.app_users (id, auth_user_id, username, status)
           VALUES ($1, $2, $3, 'active')`,
          [appUserId, authUserId, `dispense-elig-test-${appUserId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.staff (id, organization_id, user_id, employee_number, first_name, last_name)
           VALUES ($1, $2, $3, $4, 'Synthetic', 'Test Actor')`,
          [staffId, organizationId, appUserId, `MDET-${staffId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.patients (id, organization_id, medical_record_number, first_name, last_name)
           VALUES ($1, $2, $3, 'Synthetic', 'Test Patient')`,
          [patientId, organizationId, `SYN-${patientId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.medications (id, organization_id, code, generic_name, active)
           VALUES ($1, $2, $3, 'Synthetic test medication', true)`,
          [medicationId, organizationId, `SYN-MED-${medicationId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.medication_requests (id, patient_id, medication_id, status, intent, reason, instructions)
           VALUES ($1, $2, $3, 'active', 'order', 'AUTOMATED SYNTHETIC TEST FIXTURE ONLY',
             'AUTOMATED TEST ONLY — NOT A CLINICAL DOSING INSTRUCTION')`,
          [eligibleRequestId, patientId, medicationId],
        );

        const ineligibleRequests = [
          { status: 'active', intent: 'plan' },
          { status: 'active', intent: 'proposal' },
          { status: 'on-hold', intent: 'order' },
          { status: 'completed', intent: 'order' },
          { status: 'cancelled', intent: 'order' },
          { status: 'stopped', intent: 'order' },
        ];
        for (const request of ineligibleRequests) {
          request.id = id();
          const terminal = request.status === 'cancelled' || request.status === 'stopped';
          await client.query(
            `INSERT INTO hms.medication_requests
               (id, patient_id, medication_id, status, intent, reason, instructions,
                discontinued_at, discontinued_by_staff_id, discontinuation_reason)
             VALUES ($1, $2, $3, $4, $5, 'AUTOMATED SYNTHETIC TEST FIXTURE ONLY',
               'AUTOMATED TEST ONLY — NOT A CLINICAL DOSING INSTRUCTION', $6, $7, $8)`,
            [request.id, patientId, medicationId, request.status, request.intent,
              terminal ? new Date().toISOString() : null, terminal ? staffId : null,
              terminal ? 'AUTOMATED SYNTHETIC TEST FIXTURE ONLY' : null],
          );
        }

        const inventoryLink = await client.query(
          'SELECT count(*)::integer AS count FROM hms.inventory_items WHERE organization_id=$1 AND medication_id=$2',
          [organizationId, medicationId],
        );
        assert.equal(inventoryLink.rows[0].count, 0, 'synthetic medication has no inventory link');

        const { createMedicationDispenseService } = await import('../src/modules/medication-dispenses/medication-dispense.service.ts');
        const common = {
          patientId,
          medicationId,
          quantity: 1,
          unit: 'synthetic-test-unit',
          instructions: 'AUTOMATED SYNTHETIC TEST ONLY — NOT A CLINICAL DISPENSE',
        };
        const dispense = await createMedicationDispenseService(organizationId, authUserId, {
          ...common,
          medicationRequestId: eligibleRequestId,
        });

        assert.ok(dispense.id);
        assert.equal(dispense.patientId, patientId);
        assert.equal(dispense.medicationId, medicationId);
        assert.equal(dispense.medicationRequestId, eligibleRequestId);
        assert.equal(dispense.quantity, 1);
        assert.equal(dispense.unit, 'synthetic-test-unit');

        const statusAfterSuccess = await client.query(
          'SELECT status, intent FROM hms.medication_requests WHERE id=$1',
          [eligibleRequestId],
        );
        assert.deepEqual(statusAfterSuccess.rows[0], { status: 'active', intent: 'order' });

        const counts = async () => {
          const result = await client.query(`
            SELECT
              (SELECT count(*)::integer FROM hms.medication_dispenses) AS dispenses,
              (SELECT count(*)::integer FROM hms.audit_logs WHERE action='MEDICATION_DISPENSE_RECORDED') AS audits,
              (SELECT count(*)::integer FROM hms.stock_transactions) AS stock_transactions
          `);
          return result.rows[0];
        };
        const persisted = await client.query(
          `SELECT id, medication_request_id, patient_id, medication_id, quantity::text AS quantity, unit
           FROM hms.medication_dispenses WHERE id=$1`,
          [dispense.id],
        );
        assert.equal(persisted.rowCount, 1, 'successful dispense is persisted');
        assert.deepEqual(persisted.rows[0], {
          id: dispense.id,
          medication_request_id: eligibleRequestId,
          patient_id: patientId,
          medication_id: medicationId,
          quantity: '1',
          unit: 'synthetic-test-unit',
        });
        const audit = await client.query(
          `SELECT entity_id, patient_id, action FROM hms.audit_logs
           WHERE action='MEDICATION_DISPENSE_RECORDED' AND entity_id=$1`,
          [dispense.id],
        );
        assert.equal(audit.rowCount, 1, 'successful dispense has exactly one persisted audit event');
        assert.deepEqual(audit.rows[0], {
          entity_id: dispense.id,
          patient_id: patientId,
          action: 'MEDICATION_DISPENSE_RECORDED',
        });

        const afterSuccess = await counts();
        assert.deepEqual(afterSuccess, { dispenses: 1, audits: 1, stock_transactions: 0 });
        await assert.rejects(
          createMedicationDispenseService(organizationId, authUserId, {
            ...common,
            medicationRequestId: eligibleRequestId,
            quantity: 0,
          }),
          /Invalid medication dispense data\./,
          'zero quantity is rejected by server-side validation',
        );
        assert.deepEqual(await counts(), afterSuccess, 'invalid quantity creates no dispense, audit, or stock transaction');

        for (const request of ineligibleRequests) {
          await assert.rejects(
            createMedicationDispenseService(organizationId, authUserId, {
              ...common,
              medicationRequestId: request.id,
            }),
            /Only active medication orders can be dispensed\./,
            `${request.status}/${request.intent} is rejected by the service`,
          );
          assert.deepEqual(await counts(), afterSuccess, `${request.status}/${request.intent} creates no dispense, audit, or stock transaction`);
        }

        return { dispenseId: dispense.id, dispenseRows: persisted.rowCount, auditRows: audit.rowCount, rejectedCases: ineligibleRequests.length + 1, cleanedTarget: target.database };
      } finally {
        await pool.end();
        if (globalForDatabase.pgPool === pool) {
          if (previousGlobalPool === undefined) delete globalForDatabase.pgPool;
          else globalForDatabase.pgPool = previousGlobalPool;
        }
      }
    } });

    assert.equal(replay.cleaned, true, 'the helper removed this run’s exact disposable database');
    assert.equal(replay.result.dispenseRows, 1);
    assert.equal(replay.result.auditRows, 1);
    assert.equal(replay.result.rejectedCases, 7);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
  }
});
