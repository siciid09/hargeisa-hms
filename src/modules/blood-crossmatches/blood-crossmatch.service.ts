import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createBloodCrossmatchSchema,
  searchBloodCrossmatchesSchema,
  updateBloodCrossmatchSchema,
} from './blood-crossmatch.validation';

import {
  bloodRequestBelongsToOrganization,
  bloodUnitBelongsToOrganization,
  bloodUnitMatchesRequest,
  createBloodCrossmatch,
  findBloodCrossmatchById,
  findBloodCrossmatchByRequestAndUnit,
  searchBloodCrossmatches,
  staffBelongsToOrganization,
  updateBloodCrossmatch,
} from './blood-crossmatch.repository';

import {
  mapBloodCrossmatchRowToDomain,
} from './blood-crossmatch.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createBloodCrossmatchService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createBloodCrossmatchSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood crossmatch data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  const requestValid =
    await bloodRequestBelongsToOrganization(
      data.bloodRequestId,
      organizationId
    );

  if (!requestValid) {
    throw new NotFoundError(
      'Blood request was not found in this organization.'
    );
  }

  const unitValid =
    await bloodUnitBelongsToOrganization(
      data.bloodUnitId,
      organizationId
    );

  if (!unitValid) {
    throw new NotFoundError(
      'Blood unit was not found in this organization.'
    );
  }

  const unitMatchesRequest =
    await bloodUnitMatchesRequest(
      data.bloodRequestId,
      data.bloodUnitId
    );

  if (!unitMatchesRequest) {
    throw new ValidationError(
      'The selected blood unit does not match the blood request requirements.'
    );
  }

  if (
    data.testedByStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        data.testedByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Testing staff member was not found in this organization.'
      );
    }
  }

  const duplicate =
    await findBloodCrossmatchByRequestAndUnit(
      organizationId,
      data.bloodRequestId,
      data.bloodUnitId
    );

  if (duplicate) {
    throw new ConflictError(
      'A crossmatch already exists for this blood request and blood unit.'
    );
  }

  try {
    const row =
      await createBloodCrossmatch(
        organizationId,
        data
      );

    return mapBloodCrossmatchRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced blood crossmatch records does not exist.'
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

export async function getBloodCrossmatchService(
  organizationId: string,
  bloodCrossmatchId: string
) {
  const row =
    await findBloodCrossmatchById(
      organizationId,
      bloodCrossmatchId
    );

  if (!row) {
    throw new NotFoundError(
      `Blood crossmatch '${bloodCrossmatchId}' was not found.`
    );
  }

  return mapBloodCrossmatchRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchBloodCrossmatchesService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchBloodCrossmatchesSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood crossmatch search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchBloodCrossmatches(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapBloodCrossmatchRowToDomain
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

export async function updateBloodCrossmatchService(
  organizationId: string,
  bloodCrossmatchId: string,
  input: unknown
) {
  const parsed =
    updateBloodCrossmatchSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood crossmatch update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findBloodCrossmatchById(
      organizationId,
      bloodCrossmatchId
    );

  if (!existing) {
    throw new NotFoundError(
      `Blood crossmatch '${bloodCrossmatchId}' was not found.`
    );
  }

  const data = parsed.data;

  const bloodRequestId =
    data.bloodRequestId ??
    existing.blood_request_id;

  const bloodUnitId =
    data.bloodUnitId ??
    existing.blood_unit_id;

  const testedByStaffId =
    data.testedByStaffId !==
    undefined
      ? data.testedByStaffId
      : existing.tested_by_staff_id;

  const compatible =
    data.compatible !==
    undefined
      ? data.compatible
      : existing.compatible;

  const result =
    data.result !==
    undefined
      ? data.result
      : existing.result;

  const requestValid =
    await bloodRequestBelongsToOrganization(
      bloodRequestId,
      organizationId
    );

  if (!requestValid) {
    throw new NotFoundError(
      'Blood request was not found in this organization.'
    );
  }

  const unitValid =
    await bloodUnitBelongsToOrganization(
      bloodUnitId,
      organizationId
    );

  if (!unitValid) {
    throw new NotFoundError(
      'Blood unit was not found in this organization.'
    );
  }

  const unitMatchesRequest =
    await bloodUnitMatchesRequest(
      bloodRequestId,
      bloodUnitId
    );

  if (!unitMatchesRequest) {
    throw new ValidationError(
      'The selected blood unit does not match the blood request requirements.'
    );
  }

  if (
    testedByStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        testedByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Testing staff member was not found in this organization.'
      );
    }
  }

  const duplicate =
    await findBloodCrossmatchByRequestAndUnit(
      organizationId,
      bloodRequestId,
      bloodUnitId
    );

  if (
    duplicate &&
    duplicate.id !==
      bloodCrossmatchId
  ) {
    throw new ConflictError(
      'A crossmatch already exists for this blood request and blood unit.'
    );
  }

  if (
    compatible !==
      undefined &&
    compatible !==
      null &&
    !result
  ) {
    throw new ValidationError(
      'result is required when compatible is provided.'
    );
  }

  try {
    const row =
      await updateBloodCrossmatch(
        organizationId,
        bloodCrossmatchId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Blood crossmatch '${bloodCrossmatchId}' was not found.`
      );
    }

    return mapBloodCrossmatchRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced blood crossmatch records does not exist.'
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