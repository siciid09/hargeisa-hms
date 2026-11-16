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

test('inventory-backed medication dispense deducts stock, enforces batch and FEFO rules, and appears in search', {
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
        const unauthorizedAppUserId = id();
        const unauthorizedAuthUserId = id();
        const unauthorizedStaffId = id();
        const overrideRoleId = id();
        const dispenseOnlyRoleId = id();
        const facilityId = id();

        await client.query(
          'INSERT INTO hms.organizations (id, name) VALUES ($1, $2)',
          [organizationId, `Synthetic inventory dispense test ${organizationId}`],
        );
        await client.query(
          `INSERT INTO hms.app_users (id, auth_user_id, username, status)
           VALUES ($1, $2, $3, 'active')`,
          [appUserId, authUserId, `med-dispense-stock-test-${appUserId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.staff (id, organization_id, user_id, employee_number, first_name, last_name)
           VALUES ($1, $2, $3, $4, 'Synthetic', 'Pharmacist Test')`,
          [staffId, organizationId, appUserId, `MDST-${staffId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.app_users (id, auth_user_id, username, status)
           VALUES ($1, $2, $3, 'active')`,
          [unauthorizedAppUserId, unauthorizedAuthUserId, `med-dispense-no-fefo-${unauthorizedAppUserId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.staff (id, organization_id, user_id, employee_number, first_name, last_name)
           VALUES ($1, $2, $3, $4, 'Synthetic', 'Unprivileged Test Actor')`,
          [unauthorizedStaffId, organizationId, unauthorizedAppUserId, `MDNU-${unauthorizedStaffId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.permissions (code, name, module, description)
           VALUES ('inventory.fefo_override', 'Override FEFO batch selection', 'inventory',
             'Disposable integration-test permission fixture'),
                  ('medication_dispenses.create', 'Create medication dispenses', 'medication_dispenses',
             'Disposable integration-test permission fixture')
           ON CONFLICT (code) DO NOTHING`,
        );
        const permissions = await client.query(
          `SELECT code, id FROM hms.permissions
           WHERE code = ANY($1::text[])`,
          [['inventory.fefo_override', 'medication_dispenses.create']],
        );
        assert.equal(permissions.rowCount, 2, 'the disposable schema has both permission definitions');
        const permissionIds = new Map(permissions.rows.map((row) => [row.code, row.id]));
        await client.query(
          `INSERT INTO hms.roles (id, organization_id, code, name, active, is_system_role)
           VALUES ($1, $3, 'synthetic-fefo-authorized', 'Synthetic FEFO Authorized', true, false),
                  ($2, $3, 'synthetic-dispense-only', 'Synthetic Dispense Only', true, false)`,
          [overrideRoleId, dispenseOnlyRoleId, organizationId],
        );
        await client.query(
          `INSERT INTO hms.role_permissions (role_id, permission_id)
           VALUES ($1, $2), ($1, $3), ($4, $3)`,
          [overrideRoleId, permissionIds.get('inventory.fefo_override'), permissionIds.get('medication_dispenses.create'), dispenseOnlyRoleId],
        );
        await client.query(
          `INSERT INTO hms.user_roles (user_id, role_id, active)
           VALUES ($1, $3, true), ($2, $4, true)`,
          [appUserId, unauthorizedAppUserId, overrideRoleId, dispenseOnlyRoleId],
        );
        await client.query(
          `INSERT INTO hms.patients (id, organization_id, medical_record_number, first_name, last_name)
           VALUES ($1, $2, $3, 'Synthetic', 'Test Patient')`,
          [patientId, organizationId, `SYN-${patientId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.medications (id, organization_id, code, generic_name, active)
           VALUES ($1, $2, $3, 'Synthetic inventory test medication', true)`,
          [medicationId, organizationId, `SYN-MED-${medicationId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.medication_requests
             (id, patient_id, medication_id, status, intent, reason, instructions)
           VALUES ($1, $2, $3, 'active', 'order',
             'AUTOMATED SYNTHETIC TEST FIXTURE ONLY',
             'AUTOMATED SYNTHETIC TEST ONLY - NOT A CLINICAL DOSING INSTRUCTION')`,
          [medicationRequestId, patientId, medicationId],
        );
        await client.query(
          `INSERT INTO hms.facilities (id, organization_id, code, name)
           VALUES ($1, $2, $3, 'Synthetic Test Facility')`,
          [facilityId, organizationId, `SYN-FAC-${facilityId.slice(0, 8)}`],
        );

        const inventoryItemId = id();
        const locationId = id();
        await client.query(
          `INSERT INTO hms.inventory_items
             (id, organization_id, medication_id, code, name, item_type, unit_of_measure, track_batch, track_expiry, active)
           VALUES ($1, $2, $3, $4, 'Synthetic test stock item', 'MEDICATION', 'synthetic-test-unit', true, true, true)`,
          [inventoryItemId, organizationId, medicationId, `SYN-INV-${inventoryItemId.slice(0, 8)}`],
        );
        await client.query(
          `INSERT INTO hms.inventory_locations (id, facility_id, code, name, inventory_location_type, active)
           VALUES ($1, $2, $3, 'Synthetic test pharmacy', 'PHARMACY', true)`,
          [locationId, facilityId, `SYN-LOC-${locationId.slice(0, 8)}`],
        );

        const expiryDates = (await client.query(`
          WITH sunday AS (
            SELECT CURRENT_DATE + ((7 - EXTRACT(DOW FROM CURRENT_DATE)::integer) % 7) AS date
          )
          SELECT date::text AS earliest, (date + 1)::text AS later,
                 (CURRENT_DATE - 1)::text AS expired
          FROM sunday
        `)).rows[0];
        const batches = {};
        for (const [key, expiry, available] of [
          ['earliest', expiryDates.earliest, '2'],
          ['later', expiryDates.later, '5'],
          ['expired', expiryDates.expired, '5'],
        ]) {
          const batchId = id();
          const lotNumber = `SYN-${key.toUpperCase()}-${batchId.slice(0, 8)}`;
          await client.query(
            `INSERT INTO hms.inventory_batches (id, item_id, batch_number, lot_number, expiry_date)
             VALUES ($1, $2, $3, $4, $5::date)`,
            [batchId, inventoryItemId, lotNumber, lotNumber, expiry],
          );
          await client.query(
            `INSERT INTO hms.stock_balances (item_id, inventory_location_id, batch_id, quantity_on_hand, quantity_reserved)
             VALUES ($1, $2, $3, $4::numeric, 0)`,
            [inventoryItemId, locationId, batchId, available],
          );
          batches[key] = { id: batchId, lotNumber, expiry, available };
        }

        const { createMedicationDispenseService, searchMedicationDispensesService } = await import('../src/modules/medication-dispenses/medication-dispense.service.ts');
        const { linkedDispenseInventoryOptions } = await import('../src/modules/inventory/inventory.stock.service.ts');
        const options = await linkedDispenseInventoryOptions(organizationId, medicationId);
        assert.equal(options.hasLinkedItem, true);
        assert.equal(options.items.length, 1);
        assert.equal(options.items[0].unitOfMeasure, 'synthetic-test-unit');
        assert.equal(options.locations.length, 1);
        assert.equal(options.balances.find((balance) => balance.batchId === batches.expired.id)?.expired, true);
        assert.equal(options.balances.find((balance) => balance.batchId === batches.earliest.id)?.expiryDate, batches.earliest.expiry);

        const common = {
          medicationRequestId,
          patientId,
          medicationId,
          quantity: 1,
          unit: 'synthetic-test-unit',
          inventoryItemId,
          inventoryLocationId: locationId,
        };
        const beforeFailures = await client.query('SELECT count(*)::integer AS count FROM hms.medication_dispenses');

        const ineligibleRequests = [
          ['active', 'plan'],
          ['active', 'proposal'],
          ['on-hold', 'order'],
          ['completed', 'order'],
          ['cancelled', 'order'],
          ['stopped', 'order'],
        ];
        for (const [status, intent] of ineligibleRequests) {
          const ineligibleRequestId = id();
          await client.query(
            `INSERT INTO hms.medication_requests
               (id, patient_id, medication_id, status, intent, reason, instructions)
             VALUES ($1, $2, $3, $4, $5,
               'AUTOMATED SYNTHETIC TEST FIXTURE ONLY',
               'AUTOMATED SYNTHETIC TEST ONLY - NOT A CLINICAL DOSING INSTRUCTION')`,
            [ineligibleRequestId, patientId, medicationId, status, intent],
          );
          await assert.rejects(
            createMedicationDispenseService(organizationId, authUserId, { ...common, medicationRequestId: ineligibleRequestId, inventoryBatchId: batches.earliest.id }),
            /Only active medication orders can be dispensed\./,
            `${status}/${intent} requests are ineligible`,
          );
          assert.equal((await client.query('SELECT count(*)::integer AS count FROM hms.medication_dispenses')).rows[0].count, 0, `${status}/${intent} created no dispense`);
          assert.equal((await client.query('SELECT count(*)::integer AS count FROM hms.stock_transactions')).rows[0].count, 0, `${status}/${intent} created no stock transaction`);
          assert.equal((await client.query("SELECT count(*)::integer AS count FROM hms.audit_logs WHERE action IN ('MEDICATION_DISPENSE_RECORDED', 'INVENTORY_DISPENSED')")).rows[0].count, 0, `${status}/${intent} created no audit event`);
        }
        await assert.rejects(
          createMedicationDispenseService(organizationId, authUserId, { ...common, quantity: 0, inventoryBatchId: batches.earliest.id }),
          /Invalid medication dispense data\./,
        );
        await assert.rejects(
          createMedicationDispenseService(organizationId, authUserId, common),
          /A batch is required for this inventory item\./,
        );
        await assert.rejects(
          createMedicationDispenseService(organizationId, unauthorizedAuthUserId, { ...common, inventoryBatchId: batches.later.id, fefoOverrideReason: 'AUTOMATED TEST: unauthorized actor must be denied' }),
          /do not have permission to override FEFO/,
          'medication_dispenses.create alone does not authorize FEFO override, even with a reason',
        );
        await assert.rejects(
          createMedicationDispenseService(organizationId, authUserId, { ...common, inventoryBatchId: batches.later.id }),
          /Provide an authorized FEFO override reason/,
          'an authorized user must still provide a reason',
        );
        await assert.rejects(
          createMedicationDispenseService(organizationId, authUserId, { ...common, inventoryBatchId: batches.expired.id, fefoOverrideReason: 'AUTOMATED TEST: expired batch must remain blocked' }),
          /Expired batches cannot be dispensed/,
          'even an authorized override user cannot dispense expired stock',
        );
        await assert.rejects(
          createMedicationDispenseService(organizationId, authUserId, { ...common, unit: 'wrong-synthetic-unit', inventoryBatchId: batches.earliest.id }),
          /Dispense unit must match the inventory unit/,
        );
        await assert.rejects(
          createMedicationDispenseService(organizationId, authUserId, { ...common, quantity: 3, inventoryBatchId: batches.earliest.id }),
          /Insufficient available stock/,
        );
        const afterFailures = await client.query('SELECT count(*)::integer AS count FROM hms.medication_dispenses');
        assert.equal(afterFailures.rows[0].count, beforeFailures.rows[0].count, 'rejected attempts roll back their dispense rows');
        assert.equal((await client.query('SELECT count(*)::integer AS count FROM hms.stock_transactions')).rows[0].count, 0, 'rejected attempts create no stock transactions');
        assert.equal((await client.query("SELECT count(*)::integer AS count FROM hms.audit_logs WHERE action IN ('MEDICATION_DISPENSE_RECORDED', 'INVENTORY_DISPENSED')")).rows[0].count, 0, 'rejected attempts create no audit events');

        const overrideReason = 'AUTOMATED SYNTHETIC TEST ONLY: verify authorized FEFO override';
        const laterDispense = await createMedicationDispenseService(organizationId, authUserId, {
          ...common,
          inventoryBatchId: batches.later.id,
          fefoOverrideReason: overrideReason,
          instructions: 'AUTOMATED SYNTHETIC TEST ONLY - NOT A CLINICAL DISPENSE',
        });
        assert.equal(laterDispense.lotNumber, batches.later.lotNumber, 'an authorized non-empty reason permits the selected later-expiry batch');
        const overrideAudit = await client.query(
          `SELECT action, entity_type, entity_id, user_id, new_values FROM hms.audit_logs
           WHERE (action='MEDICATION_DISPENSE_RECORDED' AND entity_id=$1)
              OR (action='INVENTORY_DISPENSED' AND new_values->>'dispenseId'=$1::text)
           ORDER BY action`,
          [laterDispense.id],
        );
        assert.equal(overrideAudit.rowCount, 2, 'dispense and stock movement both have audit events');
        assert.ok(overrideAudit.rows.every((row) => row.user_id === appUserId), 'the permission-holding authenticated user is the audit actor');
        assert.ok(overrideAudit.rows.every((row) => row.new_values.fefoOverrideReason === overrideReason));
        assert.ok(overrideAudit.rows.every((row) => row.new_values.fefoOverrideAuthorizedBy === authUserId));
        assert.ok(overrideAudit.rows.every((row) => row.new_values.inventoryBatchId === batches.later.id || row.new_values.batchId === batches.later.id));

        const earlierDispense = await createMedicationDispenseService(organizationId, authUserId, {
          ...common,
          inventoryBatchId: batches.earliest.id,
          daysSupply: 1,
          instructions: 'AUTOMATED SYNTHETIC TEST ONLY - NOT A CLINICAL DISPENSE',
        });
        assert.equal(earlierDispense.lotNumber, batches.earliest.lotNumber, 'normal earliest-expiry dispensing needs no override permission or reason');

        const dispense = earlierDispense;

        assert.ok(dispense.id);
        assert.equal(dispense.patientId, patientId);
        assert.equal(dispense.medicationId, medicationId);
        assert.equal(dispense.medicationRequestId, medicationRequestId);
        assert.equal(dispense.unit, 'synthetic-test-unit');
        assert.equal(dispense.lotNumber, batches.earliest.lotNumber);
        assert.equal(String(dispense.expiryDate).slice(0, 10), batches.earliest.expiry);

        const stock = await client.query(
          `SELECT st.transaction_type, st.quantity::text, st.batch_id, st.reference_type, st.reference_id,
                  sb.quantity_on_hand::text AS remaining
           FROM hms.stock_transactions st
           JOIN hms.stock_balances sb ON sb.item_id=st.item_id AND sb.inventory_location_id=st.from_location_id AND sb.batch_id=st.batch_id
           WHERE st.reference_type='medication_dispense' AND st.reference_id=$1`,
          [dispense.id],
        );
        assert.equal(stock.rowCount, 1, 'the earliest-expiry dispense records its stock transaction');
        assert.equal(stock.rows[0].transaction_type, 'DISPENSE');
        assert.equal(stock.rows[0].quantity, '1');
        assert.equal(stock.rows[0].batch_id, batches.earliest.id);
        assert.equal(stock.rows[0].reference_id, dispense.id);
        assert.equal(stock.rows[0].remaining, '1');

        const listed = await searchMedicationDispensesService(organizationId, { patientId, limit: 20, offset: 0 });
        assert.equal(listed.total, 2, 'the dispense list service returns both saved rows');
        assert.equal(listed.items[0].id, dispense.id);
        assert.equal(listed.items[0].lotNumber, batches.earliest.lotNumber);

        const audit = await client.query(
          `SELECT action, entity_type, entity_id FROM hms.audit_logs
           WHERE entity_type='medication_dispenses' AND entity_id=$1`,
          [dispense.id],
        );
        assert.equal(audit.rowCount, 1, 'the successful dispense has one medication-dispense audit event');
        assert.equal(audit.rows[0].action, 'MEDICATION_DISPENSE_RECORDED');

        return { dispenseId: dispense.id, overrideDispenseId: laterDispense.id, stockTransactions: 2, listRows: listed.total };
      } finally {
        await pool.end();
        if (globalForDatabase.pgPool === pool) {
          if (previousGlobalPool === undefined) delete globalForDatabase.pgPool;
          else globalForDatabase.pgPool = previousGlobalPool;
        }
      }
    } });

    assert.equal(replay.cleaned, true, 'the helper removed the exact run-owned disposable database');
    assert.equal(replay.result.stockTransactions, 2);
    assert.equal(replay.result.listRows, 2);
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalCaFile === undefined) delete process.env.DATABASE_CA_FILE;
    else process.env.DATABASE_CA_FILE = originalCaFile;
  }
});
