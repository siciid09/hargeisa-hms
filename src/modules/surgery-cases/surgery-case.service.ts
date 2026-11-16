import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createSurgeryCaseSchema,
  searchSurgeryCasesSchema,
  updateSurgeryCaseSchema,
} from './surgery-case.validation';

import {
  createSurgeryCase,
  departmentBelongsToOrganization,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  facilityBelongsToOrganization,
  findSurgeryCaseById,
  findSurgeryCaseByRequestNumber,
  patientBelongsToOrganization,
  searchSurgeryCases,
  staffBelongsToOrganization,
  updateSurgeryCase,
} from './surgery-case.repository';

import {
  mapSurgeryCaseRowToDomain,
} from './surgery-case.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createSurgeryCaseService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createSurgeryCaseSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid surgery case data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  const facilityValid =
    await facilityBelongsToOrganization(
      data.facilityId,
      organizationId
    );

  if (!facilityValid) {
    throw new NotFoundError(
      'Facility was not found in this organization.'
    );
  }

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

    const patientMatch =
      await encounterBelongsToPatient(
        data.encounterId,
        data.patientId
      );

    if (!patientMatch) {
      throw new ValidationError(
        'The selected encounter does not belong to the selected patient.'
      );
    }
  }

  if (
    data.requestedByStaffId
  ) {
    const valid =
      await staffBelongsToOrganization(
        data.requestedByStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Requesting staff member was not found in this organization.'
      );
    }
  }

  if (
    data.requestedDepartmentId
  ) {
    const valid =
      await departmentBelongsToOrganization(
        data.requestedDepartmentId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Requesting department was not found in this organization.'
      );
    }
  }

  if (
    data.performerDepartmentId
  ) {
    const valid =
      await departmentBelongsToOrganization(
        data.performerDepartmentId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Performer department was not found in this organization.'
      );
    }
  }

  if (
    data.performerStaffId
  ) {
    const valid =
      await staffBelongsToOrganization(
        data.performerStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Performer staff member was not found in this organization.'
      );
    }
  }

  const duplicate =
    await findSurgeryCaseByRequestNumber(
      organizationId,
      data.facilityId,
      data.requestNumber
    );

  if (duplicate) {
    throw new ConflictError(
      `Surgery request number '${data.requestNumber}' already exists for this facility.`
    );
  }

  try {
    const row =
      await createSurgeryCase(
        organizationId,
        data
      );

    return mapSurgeryCaseRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Surgery request number '${data.requestNumber}' already exists for this facility.`
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced surgery records does not exist.'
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

export async function getSurgeryCaseService(
  organizationId: string,
  surgeryCaseId: string
) {
  const row =
    await findSurgeryCaseById(
      organizationId,
      surgeryCaseId
    );

  if (!row) {
    throw new NotFoundError(
      `Surgery case '${surgeryCaseId}' was not found.`
    );
  }

  return mapSurgeryCaseRowToDomain(
    row
  );
}

/**
 * ============================================================
 * LIST / SEARCH
 * ============================================================
 */

export async function searchSurgeryCasesService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchSurgeryCasesSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid surgery case search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchSurgeryCases(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapSurgeryCaseRowToDomain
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

export async function updateSurgeryCaseService(
  organizationId: string,
  surgeryCaseId: string,
  input: unknown
) {
  const parsed =
    updateSurgeryCaseSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid surgery case update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findSurgeryCaseById(
      organizationId,
      surgeryCaseId
    );

  if (!existing) {
    throw new NotFoundError(
      `Surgery case '${surgeryCaseId}' was not found.`
    );
  }

  const data = parsed.data;

  const facilityId =
    data.facilityId ??
    existing.facility_id;

  const patientId =
    data.patientId ??
    existing.patient_id;

  const encounterId =
    data.encounterId !==
    undefined
      ? data.encounterId
      : existing.encounter_id;

  const requestedByStaffId =
    data.requestedByStaffId !==
    undefined
      ? data.requestedByStaffId
      : existing.requested_by_staff_id;

  const requestedDepartmentId =
    data.requestedDepartmentId !==
    undefined
      ? data.requestedDepartmentId
      : existing.requested_department_id;

  const performerDepartmentId =
    data.performerDepartmentId !==
    undefined
      ? data.performerDepartmentId
      : existing.performer_department_id;

  const performerStaffId =
    data.performerStaffId !==
    undefined
      ? data.performerStaffId
      : existing.performer_staff_id;

  const facilityValid =
    await facilityBelongsToOrganization(
      facilityId,
      organizationId
    );

  if (!facilityValid) {
    throw new NotFoundError(
      'Facility was not found in this organization.'
    );
  }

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

    const patientMatch =
      await encounterBelongsToPatient(
        encounterId,
        patientId
      );

    if (!patientMatch) {
      throw new ValidationError(
        'The selected encounter does not belong to the selected patient.'
      );
    }
  }

  if (
    requestedByStaffId
  ) {
    const valid =
      await staffBelongsToOrganization(
        requestedByStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Requesting staff member was not found in this organization.'
      );
    }
  }

  if (
    requestedDepartmentId
  ) {
    const valid =
      await departmentBelongsToOrganization(
        requestedDepartmentId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Requesting department was not found in this organization.'
      );
    }
  }

  if (
    performerDepartmentId
  ) {
    const valid =
      await departmentBelongsToOrganization(
        performerDepartmentId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Performer department was not found in this organization.'
      );
    }
  }

  if (
    performerStaffId
  ) {
    const valid =
      await staffBelongsToOrganization(
        performerStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Performer staff member was not found in this organization.'
      );
    }
  }

  const requestNumber =
    data.requestNumber ??
    existing.request_number;

  const duplicate =
    await findSurgeryCaseByRequestNumber(
      organizationId,
      facilityId,
      requestNumber
    );

  if (
    duplicate &&
    duplicate.id !==
      surgeryCaseId
  ) {
    throw new ConflictError(
      `Surgery request number '${requestNumber}' already exists for this facility.`
    );
  }

  try {
    const row =
      await updateSurgeryCase(
        organizationId,
        surgeryCaseId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Surgery case '${surgeryCaseId}' was not found.`
      );
    }

    return mapSurgeryCaseRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Surgery request number '${requestNumber}' already exists for this facility.`
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced surgery records does not exist.'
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