import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createGasCylinderMovementSchema,
  searchGasCylinderMovementsSchema,
  updateGasCylinderMovementSchema,
} from './gas-cylinder-movement.validation';

import {
  createGasCylinderMovement,
  cylinderBelongsToOrganization,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findGasCylinderMovementById,
  locationBelongsToCylinderFacility,
  patientBelongsToOrganization,
  searchGasCylinderMovements,
  staffBelongsToOrganization,
  updateGasCylinderMovement,
} from './gas-cylinder-movement.repository';

import {
  mapGasCylinderMovementRowToDomain,
} from './gas-cylinder-movement.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createGasCylinderMovementService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createGasCylinderMovementSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid gas cylinder movement data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  const cylinderValid =
    await cylinderBelongsToOrganization(
      data.cylinderId,
      organizationId
    );

  if (!cylinderValid) {
    throw new NotFoundError(
      'Gas cylinder was not found in this organization.'
    );
  }

  if (
    data.fromLocationId
  ) {
    const valid =
      await locationBelongsToCylinderFacility(
        data.fromLocationId,
        data.cylinderId
      );

    if (!valid) {
      throw new ValidationError(
        'fromLocationId does not belong to the cylinder facility.'
      );
    }
  }

  if (
    data.toLocationId
  ) {
    const valid =
      await locationBelongsToCylinderFacility(
        data.toLocationId,
        data.cylinderId
      );

    if (!valid) {
      throw new ValidationError(
        'toLocationId does not belong to the cylinder facility.'
      );
    }
  }

  if (data.patientId) {
    const valid =
      await patientBelongsToOrganization(
        data.patientId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Patient was not found in this organization.'
      );
    }
  }

  if (data.encounterId) {
    const valid =
      await encounterBelongsToOrganization(
        data.encounterId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Encounter was not found in this organization.'
      );
    }

    if (
      data.patientId
    ) {
      const belongs =
        await encounterBelongsToPatient(
          data.encounterId,
          data.patientId
        );

      if (!belongs) {
        throw new ValidationError(
          'The selected encounter does not belong to the selected patient.'
        );
      }
    }
  }

  if (
    data.movedByStaffId
  ) {
    const valid =
      await staffBelongsToOrganization(
        data.movedByStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Movement staff member was not found in this organization.'
      );
    }
  }

  const row =
    await createGasCylinderMovement(
      organizationId,
      data
    );

  return mapGasCylinderMovementRowToDomain(
    row
  );
}

/**
 * ============================================================
 * GET
 * ============================================================
 */

export async function getGasCylinderMovementService(
  organizationId: string,
  movementId: string
) {
  const row =
    await findGasCylinderMovementById(
      organizationId,
      movementId
    );

  if (!row) {
    throw new NotFoundError(
      `Gas cylinder movement '${movementId}' was not found.`
    );
  }

  return mapGasCylinderMovementRowToDomain(
    row
  );
}

/**
 * ============================================================
 * LIST / SEARCH
 * ============================================================
 */

export async function searchGasCylinderMovementsService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchGasCylinderMovementsSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid gas cylinder movement search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchGasCylinderMovements(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapGasCylinderMovementRowToDomain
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

export async function updateGasCylinderMovementService(
  organizationId: string,
  movementId: string,
  input: unknown
) {
  const parsed =
    updateGasCylinderMovementSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid gas cylinder movement update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findGasCylinderMovementById(
      organizationId,
      movementId
    );

  if (!existing) {
    throw new NotFoundError(
      `Gas cylinder movement '${movementId}' was not found.`
    );
  }

  const data = parsed.data;

  const cylinderId =
    data.cylinderId ??
    existing.cylinder_id;

  const patientId =
    data.patientId !==
    undefined
      ? data.patientId
      : existing.patient_id;

  const encounterId =
    data.encounterId !==
    undefined
      ? data.encounterId
      : existing.encounter_id;

  const movedByStaffId =
    data.movedByStaffId !==
    undefined
      ? data.movedByStaffId
      : existing.moved_by_staff_id;

  const fromLocationId =
    data.fromLocationId !==
    undefined
      ? data.fromLocationId
      : existing.from_location_id;

  const toLocationId =
    data.toLocationId !==
    undefined
      ? data.toLocationId
      : existing.to_location_id;

  const cylinderValid =
    await cylinderBelongsToOrganization(
      cylinderId,
      organizationId
    );

  if (!cylinderValid) {
    throw new NotFoundError(
      'Gas cylinder was not found in this organization.'
    );
  }

  if (
    fromLocationId
  ) {
    const valid =
      await locationBelongsToCylinderFacility(
        fromLocationId,
        cylinderId
      );

    if (!valid) {
      throw new ValidationError(
        'fromLocationId does not belong to the cylinder facility.'
      );
    }
  }

  if (
    toLocationId
  ) {
    const valid =
      await locationBelongsToCylinderFacility(
        toLocationId,
        cylinderId
      );

    if (!valid) {
      throw new ValidationError(
        'toLocationId does not belong to the cylinder facility.'
      );
    }
  }

  if (patientId) {
    const valid =
      await patientBelongsToOrganization(
        patientId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Patient was not found in this organization.'
      );
    }
  }

  if (encounterId) {
    const valid =
      await encounterBelongsToOrganization(
        encounterId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Encounter was not found in this organization.'
      );
    }

    if (patientId) {
      const belongs =
        await encounterBelongsToPatient(
          encounterId,
          patientId
        );

      if (!belongs) {
        throw new ValidationError(
          'The selected encounter does not belong to the selected patient.'
        );
      }
    }
  }

  if (movedByStaffId) {
    const valid =
      await staffBelongsToOrganization(
        movedByStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Movement staff member was not found in this organization.'
      );
    }
  }

  const row =
    await updateGasCylinderMovement(
      organizationId,
      movementId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Gas cylinder movement '${movementId}' was not found.`
    );
  }

  return mapGasCylinderMovementRowToDomain(
    row
  );
}