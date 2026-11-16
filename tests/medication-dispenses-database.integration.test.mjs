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

test('medication dispense service persists a synthetic no-inventory dispense and audit event', {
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
    const replay = await withDisposablePostgres({ action: async ({ client, targetUrl }) => {
      const schemaSql = stripPgDumpClientDirectives(schemaArtifact.toString('utf8'));
      await client.query('BEGIN');
      try {
        await client.query(schemaSql);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      }

      // The service's pool is explicitly pointed at the helper-created loopback database.
      process.env.DATABASE_URL = targetUrl;
      process.env.DATABASE_CA_FILE = path.resolve('.local-certs/prod-ca-2021.crt');
      const { pool } = await import('../src/lib/database.ts');

      try {
        const organizationId = id();
        const patientId = id();
        const medicationId = id();
        const medicationRequestId = id();
        const appUserId = id();
        const authUserId = id();
        const staffId = id();

        await client.query(
          'INSERT INTO hms.organizations (id, name) VALUES ($1, $2)',
          [organizationId, `Synthetic medication dispense test ${organizationId}`],
        );
        await client.query(
          `INSERT INTO hms.app_users (id, auth_user_id, username, status)
           VALUES ($1, $2, $3, 'active')`,
          [appUserId, authUserId, `med-dispense-test-${appUserId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.staff (id, organization_id, user_id, employee_number, first_name, last_name)
           VALUES ($1, $2, $3, $4, 'Synthetic', 'Test Actor')`,
          [staffId, organizationId, appUserId, `MDT-${staffId.slice(0, 8)}`],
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
          `INSERT INTO hms.medication_requests
             (id, patient_id, medication_id, status, intent, reason, instructions)
           VALUES ($1, $2, $3, 'active', 'order',
             'AUTOMATED SYNTHETIC TEST FIXTURE ONLY',
             'AUTOMATED SYNTHETIC TEST ONLY — NOT A CLINICAL DOSING INSTRUCTION')`,
          [medicationRequestId, patientId, medicationId],
        );

        const inventoryLink = await client.query(
          `SELECT count(*)::integer AS count FROM hms.inventory_items
           WHERE organization_id = $1 AND medication_id = $2`,
          [organizationId, medicationId],
        );
        assert.equal(inventoryLink.rows[0].count, 0, 'the synthetic medication has no inventory link');

        const stockBefore = await client.query('SELECT count(*)::integer AS count FROM hms.stock_transactions');
        assert.equal(stockBefore.rows[0].count, 0, 'the approved empty schema starts with no stock transactions');

        const { createMedicationDispenseService } = await import('../src/modules/medication-dispenses/medication-dispense.service.ts');
        const dispense = await createMedicationDispenseService(organizationId, authUserId, {
          medicationRequestId,
          patientId,
          medicationId,
          quantity: 1,
          unit: 'synthetic-test-unit',
          instructions: 'AUTOMATED SYNTHETIC TEST ONLY — NOT A CLINICAL DISPENSE',
        });

        assert.ok(dispense.id, 'the service returns a dispense identifier');
        assert.equal(dispense.patientId, patientId);
        assert.equal(dispense.medicationId, medicationId);
        assert.equal(dispense.medicationRequestId, medicationRequestId);
        assert.equal(dispense.quantity, 1);
        assert.equal(dispense.unit, 'synthetic-test-unit');
        assert.equal(dispense.instructions, 'AUTOMATED SYNTHETIC TEST ONLY — NOT A CLINICAL DISPENSE');

        const persisted = await client.query(
          `SELECT id, medication_request_id, patient_id, medication_id,
                  dispensed_by_staff_id, quantity, unit, instructions
           FROM hms.medication_dispenses WHERE id = $1`,
          [dispense.id],
        );
        assert.equal(persisted.rowCount, 1, 'the returned dispense is persisted');
        assert.deepEqual(persisted.rows[0], {
          id: dispense.id,
          medication_request_id: medicationRequestId,
          patient_id: patientId,
          medication_id: medicationId,
          dispensed_by_staff_id: staffId,
          quantity: '1',
          unit: 'synthetic-test-unit',
          instructions: 'AUTOMATED SYNTHETIC TEST ONLY — NOT A CLINICAL DISPENSE',
        });

        const audit = await client.query(
          `SELECT organization_id, user_id, patient_id, action, entity_type,
                  entity_id, new_values
           FROM hms.audit_logs
           WHERE action = 'MEDICATION_DISPENSE_RECORDED'
             AND entity_type = 'medication_dispenses' AND entity_id = $1`,
          [dispense.id],
        );
        assert.equal(audit.rowCount, 1, 'one corresponding audit event is persisted');
        assert.equal(audit.rows[0].organization_id, organizationId);
        assert.equal(audit.rows[0].user_id, appUserId);
        assert.equal(audit.rows[0].patient_id, patientId);
        assert.equal(audit.rows[0].entity_id, dispense.id);
        assert.equal(audit.rows[0].new_values.inventoryBacked, false);

        const stockAfter = await client.query('SELECT count(*)::integer AS count FROM hms.stock_transactions');
        assert.equal(stockAfter.rows[0].count, stockBefore.rows[0].count, 'the no-inventory dispense creates no stock transaction');

        return { dispenseId: dispense.id, auditRows: audit.rowCount, stockTransactions: stockAfter.rows[0].count };
      } finally {
        await pool.end();
        if (globalForDatabase.pgPool === pool) {
          if (previousGlobalPool === undefined) delete globalForDatabase.pgPool;
          else globalForDatabase.pgPool = previousGlobalPool;
        }
      }
    } });

    assert.equal(replay.cleaned, true, 'the helper removed the exact run-owned disposable database');
    assert.equal(replay.result.auditRows, 1);
    assert.equal(replay.result.stockTransactions, 0);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
  }
});
