import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createMedicationSchema,
  searchMedicationsSchema,
  updateMedicationSchema,
} from './medication.validation';

import {
  createMedication,
  findMedicationByCode,
  findMedicationById,
  searchMedications,
  updateMedication,
} from './medication.repository';

import {
  mapMedicationRowToDomain,
} from './medication.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createMedicationService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createMedicationSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid medication data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  const existing =
    await findMedicationByCode(
      organizationId,
      data.code
    );

  if (existing) {
    throw new ConflictError(
      `Medication code '${data.code}' already exists in this organization.`
    );
  }

  try {
    const row =
      await createMedication(
        organizationId,
        data
      );

    return mapMedicationRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Medication code '${data.code}' already exists in this organization.`
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced medication records does not exist.'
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

export async function getMedicationService(
  organizationId: string,
  medicationId: string
) {
  const row =
    await findMedicationById(
      organizationId,
      medicationId
    );

  if (!row) {
    throw new NotFoundError(
      `Medication '${medicationId}' was not found.`
    );
  }

  return mapMedicationRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchMedicationsService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchMedicationsSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid medication search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchMedications(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapMedicationRowToDomain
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

export async function updateMedicationService(
  organizationId: string,
  medicationId: string,
  input: unknown
) {
  const parsed =
    updateMedicationSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid medication update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findMedicationById(
      organizationId,
      medicationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Medication '${medicationId}' was not found.`
    );
  }

  const data = parsed.data;

  if (data.code !== undefined) {
    const duplicate =
      await findMedicationByCode(
        organizationId,
        data.code
      );

    if (
      duplicate &&
      duplicate.id !== medicationId
    ) {
      throw new ConflictError(
        `Medication code '${data.code}' already exists in this organization.`
      );
    }
  }

  try {
    const row =
      await updateMedication(
        organizationId,
        medicationId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Medication '${medicationId}' was not found.`
      );
    }

    return mapMedicationRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'A medication with this code already exists in this organization.'
      );
    }

    throw error;
  }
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