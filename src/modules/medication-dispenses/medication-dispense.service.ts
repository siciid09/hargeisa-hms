import { assertDispenseAllowed } from '@/modules/billing/pay-first';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';
import type { PoolClient } from 'pg';
import { transaction } from '@/lib/database';
import { writeAuditEvent } from '@/modules/audit/audit.writer';
import { consumeInventoryForDispense } from '@/modules/inventory/inventory.stock.service';

import {
  createMedicationDispenseSchema,
  searchMedicationDispensesSchema,
  updateMedicationDispenseSchema,
} from './medication-dispense.validation';

import {
  createMedicationDispense,
  deleteMedicationDispense,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findMedicationDispenseById,
  medicationBelongsToOrganization,
  medicationIsActive,
  medicationRequestBelongsToOrganization,
  medicationRequestMatchesPatientAndMedication,
  patientBelongsToOrganization,
  searchMedicationDispenses,
  staffBelongsToOrganization,
  updateMedicationDispense,
} from './medication-dispense.repository';

import {
  mapMedicationDispenseRowToDomain,
} from './medication-dispense.mapper';
import { isMedicationRequestEligibleForDispense } from './medication-dispense.rules';

/** Quantity already given on a prescription (cancelled dispenses do not count). */
export async function dispensedQuantity(client: PoolClient, medicationRequestId: string): Promise<number> {
  const r = await client.query<{ given: string }>(`SELECT COALESCE(SUM(quantity), 0)::text AS given FROM hms.medication_dispenses WHERE medication_request_id = $1 AND status NOT IN ('cancelled', 'entered-in-error')`, [medicationRequestId]);
  return Number(r.rows[0]?.given ?? 0);
}
const fmt = (n: number) => String(Number(n.toFixed(3)));

async function resolveDispenseActor(client: PoolClient, organizationId: string, authUserId: string) {
  const result = await client.query<{ app_user_id: string; staff_id: string }>(`
    SELECT u.id AS app_user_id,s.id AS staff_id
    FROM hms.app_users u JOIN hms.staff s ON s.user_id=u.id
    WHERE u.auth_user_id=$1 AND u.status='active' AND s.organization_id=$2
    ORDER BY s.updated_at DESC,s.id LIMIT 1
  `, [authUserId, organizationId]);
  return result.rows[0] ?? null;
}

function withoutInventorySelection(metadata: Record<string, unknown> | undefined) {
  if (!metadata) return undefined;
  const clean = { ...metadata };
  delete clean.inventorySelection;
  return clean;
}

function hasInventorySelection(row: { metadata?: Record<string, unknown> | null }) {
  return typeof row.metadata === 'object' && row.metadata !== null && 'inventorySelection' in row.metadata;
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createMedicationDispenseService(
  organizationId: string,
  authUserId: string,
  input: unknown
) {
  const parsed =
    createMedicationDispenseSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid medication dispense data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  const patientValid =
    await patientBelongsToOrganization(
      data.patientId,
      organizationId
    );

  if (!patientValid) {
    throw new NotFoundError(
      'Patient was not found in this organization.'
    );
  }

  const medicationValid =
    await medicationBelongsToOrganization(
      data.medicationId,
      organizationId
    );

  if (!medicationValid) {
    throw new NotFoundError(
      'Medication was not found in this organization.'
    );
  }

  const medicationActive =
    await medicationIsActive(
      data.medicationId,
      organizationId
    );

  if (!medicationActive) {
    throw new ConflictError(
      'The selected medication is inactive and cannot be dispensed.'
    );
  }

  if (data.encounterId) {
    const encounterValid =
      await encounterBelongsToOrganization(
        data.encounterId,
        organizationId
      );

    if (!encounterValid) {
      throw new NotFoundError(
        'Encounter was not found in this organization.'
      );
    }

    const encounterPatientValid =
      await encounterBelongsToPatient(
        data.encounterId,
        data.patientId
      );

    if (!encounterPatientValid) {
      throw new ValidationError(
        'The selected encounter does not belong to the selected patient.'
      );
    }
  }

  if (
    data.medicationRequestId
  ) {
    const requestValid =
      await medicationRequestBelongsToOrganization(
        data.medicationRequestId,
        organizationId
      );

    if (!requestValid) {
      throw new NotFoundError(
        'Medication request was not found in this organization.'
      );
    }

    const requestMatch =
      await medicationRequestMatchesPatientAndMedication(
        data.medicationRequestId,
        data.patientId,
        data.medicationId
      );

    if (!requestMatch) {
      throw new ValidationError(
        'The medication request does not match the selected patient and medication.'
      );
    }
  }

  try {
    return await transaction(async (client) => {
      let completesRequest = false;
      if (data.medicationRequestId) {
        const requestResult = await client.query<{
          patient_id: string;
          medication_id: string;
          status: string;
          intent: string;
          quantity_prescribed: string | null;
        }>(`
          SELECT mr.patient_id, mr.medication_id, mr.status, mr.intent, mr.quantity_prescribed::text AS quantity_prescribed
          FROM hms.medication_requests mr
          JOIN hms.patients p ON p.id = mr.patient_id
          WHERE mr.id = $1 AND p.organization_id = $2
          FOR UPDATE OF mr
        `, [data.medicationRequestId, organizationId]);
        const request = requestResult.rows[0];
        if (!request) throw new NotFoundError('Medication request was not found in this organization.');
        // Pharmacy is pay-first (owner decision 1); emergency, inpatients and allowed-unpaid are exempt.
        await assertDispenseAllowed(client, organizationId, data.medicationRequestId);
        if (request.patient_id !== data.patientId || request.medication_id !== data.medicationId) {
          throw new ValidationError('The medication request does not match the selected patient and medication.');
        }
        if (!isMedicationRequestEligibleForDispense(request)) {
          // A prescription completed by dispensing all of it: say so plainly.
          if (request.status === 'completed' && request.quantity_prescribed !== null) {
            const given = await dispensedQuantity(client, data.medicationRequestId);
            if (given >= Number(request.quantity_prescribed)) throw new ConflictError(`This prescription is fully dispensed (${fmt(given)} of ${fmt(Number(request.quantity_prescribed))}).`);
          }
          throw new ConflictError('Only active medication orders can be dispensed.');
        }
        // M4 partial dispensing: never more than what's left on the prescription (row locked above).
        if (request.quantity_prescribed !== null && data.status !== 'cancelled') {
          const given = await dispensedQuantity(client, data.medicationRequestId);
          const prescribed = Number(request.quantity_prescribed);
          const remaining = Math.max(0, prescribed - given);
          if (Number(data.quantity) > remaining) {
            throw new ConflictError(remaining === 0
              ? `This prescription is fully dispensed (${fmt(given)} of ${fmt(prescribed)}).`
              : `Only ${fmt(remaining)} left to dispense on this prescription (${fmt(given)} of ${fmt(prescribed)} already dispensed).`);
          }
          completesRequest = given + Number(data.quantity) >= prescribed;
        }
      }

      const linkResult = await client.query<{ id: string; active: boolean }>(`
        SELECT id,active FROM hms.inventory_items WHERE organization_id=$1 AND medication_id=$2 ORDER BY id FOR UPDATE
      `, [organizationId, data.medicationId]);
      const linkedInventory = linkResult.rows;
      const inventoryBacked = linkedInventory.length > 0;
      if (inventoryBacked && (!data.inventoryItemId || !data.inventoryLocationId)) {
        throw new ValidationError('This medication is linked to inventory. Select an inventory item and location to record the dispense.');
      }
      if (inventoryBacked && !linkedInventory.some((row) => row.id === data.inventoryItemId && row.active === true)) {
        throw new ValidationError('The selected active inventory item is not linked to this medication.');
      }
      if (!inventoryBacked && (data.inventoryItemId || data.inventoryLocationId || data.inventoryBatchId)) {
        throw new ValidationError('This medication has no linked inventory item.');
      }
      const actor = await resolveDispenseActor(client, organizationId, authUserId);
      if (!actor) throw new NotFoundError('Authenticated staff member was not found in this organization.');
      let writeData = { ...data, metadata: withoutInventorySelection(data.metadata), dispensedByStaffId: actor.staff_id };
      let linkedItem: Record<string, unknown> | null = null;
      let fefoOverrideReason: string | null = null;
      if (inventoryBacked) {
        const result = await client.query(`SELECT i.* FROM hms.inventory_items i WHERE i.id=$1 AND i.organization_id=$2 AND i.medication_id=$3 AND i.active=true FOR UPDATE`, [data.inventoryItemId, organizationId, data.medicationId]);
        linkedItem = result.rows[0] ?? null;
        if (!linkedItem) throw new NotFoundError('The selected active inventory item was not found for this medication in this organization.');
        const selection = {
          itemId: data.inventoryItemId,
          locationId: data.inventoryLocationId,
          batchId: data.inventoryBatchId ?? null,
        };
        writeData = {
          ...writeData,
          unit: data.unit ?? String(linkedItem.unit_of_measure),
          metadata: { ...(data.metadata ?? {}), inventorySelection: selection },
        };
      }
      const row = await createMedicationDispense(organizationId, writeData, client);
      if (inventoryBacked && linkedItem) {
        const consumed = await consumeInventoryForDispense(client, {
          organizationId, authUserId, actorAppUserId: actor.app_user_id,
          itemId: String(data.inventoryItemId), locationId: String(data.inventoryLocationId),
          batchId: data.inventoryBatchId, quantity: data.quantity,
          fefoOverrideReason: data.fefoOverrideReason, dispenseId: row.id, unit: writeData.unit,
        });
        fefoOverrideReason = consumed.fefoOverrideReason;
        await client.query(`UPDATE hms.medication_dispenses SET lot_number=$2,expiry_date=$3 WHERE id=$1`, [row.id, consumed.batch ? consumed.batch.lot_number ?? consumed.batch.batch_number ?? null : data.lotNumber ?? null, consumed.batch?.expiry_date ?? data.expiryDate ?? null]);
        row.lot_number = consumed.batch ? String(consumed.batch.lot_number ?? consumed.batch.batch_number ?? '') || null : data.lotNumber ?? null;
        row.expiry_date = (consumed.batch?.expiry_date as Date | string | null | undefined) ?? data.expiryDate ?? null;
      }
      // Everything prescribed has been given: the prescription is completed (it stays charged).
      if (completesRequest && data.medicationRequestId && row.status === 'completed') {
        await client.query(`UPDATE hms.medication_requests SET status = 'completed' WHERE id = $1 AND status = 'active'`, [data.medicationRequestId]);
      }
      await writeAuditEvent(client, {
        organizationId, authUserId, action: 'MEDICATION_DISPENSE_RECORDED',
        entityType: 'medication_dispenses', entityId: row.id,
        patientId: row.patient_id, encounterId: row.encounter_id ?? undefined,
        newValues: { status: row.status, medicationId: row.medication_id, inventoryBacked, inventoryItemId: data.inventoryItemId ?? null, inventoryLocationId: data.inventoryLocationId ?? null, inventoryBatchId: data.inventoryBatchId ?? null, fefoOverrideReason, fefoOverrideAuthorizedBy: fefoOverrideReason ? authUserId : null },
      });
      return mapMedicationDispenseRowToDomain(row);
    });
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced medication dispense records does not exist.'
      );
    }

    throw error;
  }
}

/**
 * ============================================================
 * GET
 * ============================================================
 */

export async function getMedicationDispenseService(
  organizationId: string,
  medicationDispenseId: string
) {
  const row =
    await findMedicationDispenseById(
      organizationId,
      medicationDispenseId
    );

  if (!row) {
    throw new NotFoundError(
      `Medication dispense '${medicationDispenseId}' was not found.`
    );
  }

  return mapMedicationDispenseRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchMedicationDispensesService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchMedicationDispensesSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid medication dispense search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchMedicationDispenses(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapMedicationDispenseRowToDomain
    ),
    total: result.total,
    limit: result.limit,
    offset: result.offset,
  };
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateMedicationDispenseService(
  organizationId: string,
  medicationDispenseId: string,
  input: unknown
) {
  const parsed =
    updateMedicationDispenseSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid medication dispense update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findMedicationDispenseById(
      organizationId,
      medicationDispenseId
    );

  if (!existing) {
    throw new NotFoundError(
      `Medication dispense '${medicationDispenseId}' was not found.`
    );
  }

  if (hasInventorySelection(existing)) {
    throw new ConflictError('This dispense consumed inventory and cannot be edited. Record a separate stock adjustment for any correction.');
  }

  const data = parsed.data;

  const patientId =
    data.patientId ??
    existing.patient_id;

  const medicationId =
    data.medicationId ??
    existing.medication_id;

  const encounterId =
    data.encounterId !==
    undefined
      ? data.encounterId
      : existing.encounter_id;

  const medicationRequestId =
    data.medicationRequestId !==
    undefined
      ? data.medicationRequestId
      : existing.medication_request_id;

  const dispensedByStaffId =
    data.dispensedByStaffId !==
    undefined
      ? data.dispensedByStaffId
      : existing.dispensed_by_staff_id;

  const patientValid =
    await patientBelongsToOrganization(
      patientId,
      organizationId
    );

  if (!patientValid) {
    throw new NotFoundError(
      'Patient was not found in this organization.'
    );
  }

  const medicationValid =
    await medicationBelongsToOrganization(
      medicationId,
      organizationId
    );

  if (!medicationValid) {
    throw new NotFoundError(
      'Medication was not found in this organization.'
    );
  }

  const medicationActive =
    await medicationIsActive(
      medicationId,
      organizationId
    );

  if (!medicationActive) {
    throw new ConflictError(
      'The selected medication is inactive and cannot be used for dispensing.'
    );
  }

  if (encounterId) {
    const encounterValid =
      await encounterBelongsToOrganization(
        encounterId,
        organizationId
      );

    if (!encounterValid) {
      throw new NotFoundError(
        'Encounter was not found in this organization.'
      );
    }

    const encounterPatientValid =
      await encounterBelongsToPatient(
        encounterId,
        patientId
      );

    if (!encounterPatientValid) {
      throw new ValidationError(
        'The selected encounter does not belong to the selected patient.'
      );
    }
  }

  if (dispensedByStaffId) {
    const staffValid =
      await staffBelongsToOrganization(
        dispensedByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Dispensing staff member was not found in this organization.'
      );
    }
  }

  if (medicationRequestId) {
    const requestValid =
      await medicationRequestBelongsToOrganization(
        medicationRequestId,
        organizationId
      );

    if (!requestValid) {
      throw new NotFoundError(
        'Medication request was not found in this organization.'
      );
    }

    const requestMatch =
      await medicationRequestMatchesPatientAndMedication(
        medicationRequestId,
        patientId,
        medicationId
      );

    if (!requestMatch) {
      throw new ValidationError(
        'The medication request does not match the selected patient and medication.'
      );
    }
  }

  try {
    const row =
      await updateMedicationDispense(
        organizationId,
        medicationDispenseId,
        data.metadata === undefined ? data : { ...data, metadata: withoutInventorySelection(data.metadata) }
      );

    if (!row) {
      throw new NotFoundError(
        `Medication dispense '${medicationDispenseId}' was not found.`
      );
    }

    return mapMedicationDispenseRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced medication dispense records does not exist.'
      );
    }

    throw error;
  }
}

/**
 * ============================================================
 * DELETE
 * ============================================================
 */

export async function deleteMedicationDispenseService(
  organizationId: string,
  medicationDispenseId: string
) {
  const existing =
    await findMedicationDispenseById(
      organizationId,
      medicationDispenseId
    );

  if (!existing) {
    throw new NotFoundError(
      `Medication dispense '${medicationDispenseId}' was not found.`
    );
  }

  if (hasInventorySelection(existing)) {
    throw new ConflictError('This dispense consumed inventory and cannot be deleted. Record a separate stock adjustment for any correction.');
  }

  const deleted =
    await deleteMedicationDispense(
      organizationId,
      medicationDispenseId
    );

  if (!deleted) {
    throw new NotFoundError(
      `Medication dispense '${medicationDispenseId}' was not found.`
    );
  }

  return {
    deleted: true,
    id: medicationDispenseId,
  };
}

function isPostgreSQLError(
  error: unknown
): error is {
  code?: string;
} {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error
  );
}
