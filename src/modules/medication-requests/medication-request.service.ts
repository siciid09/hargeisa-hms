import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createMedicationRequestSchema,
  searchMedicationRequestsSchema,
  updateMedicationRequestSchema,
} from './medication-request.validation';

import {
  createMedicationRequest,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findMedicationRequestById,
  medicationBelongsToOrganization,
  medicationIsActive,
  patientBelongsToOrganization,
  searchMedicationRequests,
  staffBelongsToOrganization,
  updateMedicationRequest,
} from './medication-request.repository';

import {
  mapMedicationRequestRowToDomain,
} from './medication-request.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createMedicationRequestService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createMedicationRequestSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid medication request data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  if (data.status === 'cancelled' || data.status === 'stopped') {
    throw new ValidationError('Create medication requests in an active workflow state, then use the dedicated cancel or discontinue action.');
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
      'The selected medication is inactive and cannot be prescribed.'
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

  if (data.requestedByStaffId) {
    const staffValid =
      await staffBelongsToOrganization(
        data.requestedByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Requesting staff member was not found in this organization.'
      );
    }
  }

  if (
    data.discontinuedByStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        data.discontinuedByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Discontinuing staff member was not found in this organization.'
      );
    }
  }

  try {
    const row =
      await createMedicationRequest(
        organizationId,
        data
      );

    return mapMedicationRequestRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced medication request records does not exist.'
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

export async function getMedicationRequestService(
  organizationId: string,
  medicationRequestId: string
) {
  const row =
    await findMedicationRequestById(
      organizationId,
      medicationRequestId
    );

  if (!row) {
    throw new NotFoundError(
      `Medication request '${medicationRequestId}' was not found.`
    );
  }

  return mapMedicationRequestRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchMedicationRequestsService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchMedicationRequestsSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid medication request search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchMedicationRequests(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapMedicationRequestRowToDomain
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

export async function updateMedicationRequestService(
  organizationId: string,
  medicationRequestId: string,
  input: unknown
) {
  const parsed =
    updateMedicationRequestSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid medication request update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findMedicationRequestById(
      organizationId,
      medicationRequestId
    );

  if (!existing) {
    throw new NotFoundError(
      `Medication request '${medicationRequestId}' was not found.`
    );
  }

  const data = parsed.data;

  const patientId =
    data.patientId ??
    existing.patient_id;

  const encounterId =
    data.encounterId !==
    undefined
      ? data.encounterId
      : existing.encounter_id;

  const medicationId =
    data.medicationId ??
    existing.medication_id;

  const requestedByStaffId =
    data.requestedByStaffId !==
    undefined
      ? data.requestedByStaffId
      : existing.requested_by_staff_id;

  const discontinuedByStaffId =
    data.discontinuedByStaffId !==
    undefined
      ? data.discontinuedByStaffId
      : existing.discontinued_by_staff_id;

  const finalStatus =
    data.status ??
    existing.status;

  const finalDiscontinuedAt =
    data.discontinuedAt !==
    undefined
      ? data.discontinuedAt
      : existing.discontinued_at;

  const finalDiscontinuationReason =
    data.discontinuationReason !==
    undefined
      ? data.discontinuationReason
      : existing.discontinuation_reason;

  if (
    patientId !==
    existing.patient_id
  ) {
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

  if (
    medicationId !==
    existing.medication_id
  ) {
    const medicationActive =
      await medicationIsActive(
        medicationId,
        organizationId
      );

    if (!medicationActive) {
      throw new ConflictError(
        'The selected medication is inactive and cannot be assigned to the request.'
      );
    }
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

  if (requestedByStaffId) {
    const staffValid =
      await staffBelongsToOrganization(
        requestedByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Requesting staff member was not found in this organization.'
      );
    }
  }

  if (
    discontinuedByStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        discontinuedByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Discontinuing staff member was not found in this organization.'
      );
    }
  }

  if (
    finalStatus === 'stopped' ||
    finalStatus === 'cancelled'
  ) {
    if (!finalDiscontinuedAt) {
      throw new ValidationError(
        'discontinuedAt is required when the medication request is stopped or cancelled.'
      );
    }

    if (!discontinuedByStaffId) {
      throw new ValidationError(
        'discontinuedByStaffId is required when the medication request is stopped or cancelled.'
      );
    }

    if (!finalDiscontinuationReason) {
      throw new ValidationError(
        'discontinuationReason is required when the medication request is stopped or cancelled.'
      );
    }
  }

  if (
    finalStatus !== 'stopped' &&
    finalStatus !== 'cancelled' &&
    finalDiscontinuedAt
  ) {
    throw new ValidationError(
      'discontinuedAt can only be provided for stopped or cancelled medication requests.'
    );
  }

  try {
    const row =
      await updateMedicationRequest(
        organizationId,
        medicationRequestId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Medication request '${medicationRequestId}' was not found.`
      );
    }

    return mapMedicationRequestRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced medication request records does not exist.'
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
