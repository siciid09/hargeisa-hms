import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createLabResultSchema,
  searchLabResultsSchema,
  updateLabResultSchema,
} from './lab-result.validation';

import {
  createLabResult,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findLabResultById,
  labOrderBelongsToOrganization,
  labOrderBelongsToPatient,
  patientBelongsToOrganization,
  searchLabResults,
  specimenBelongsToOrganization,
  specimenBelongsToPatient,
  staffBelongsToOrganization,
  updateLabResult,
} from './lab-result.repository';

import {
  mapLabResultRowToDomain,
} from './lab-result.mapper';

function translateRepositoryError(
  error: unknown
): never {
  if (!(error instanceof Error)) {
    throw error;
  }

  switch (error.message) {
    case 'PATIENT_NOT_FOUND':
      throw new NotFoundError(
        'Patient was not found in this organization.'
      );

    case 'LAB_ORDER_NOT_FOUND':
      throw new NotFoundError(
        'Laboratory order was not found in this organization.'
      );

    case 'LAB_ORDER_PATIENT_MISMATCH':
      throw new ValidationError(
        'The laboratory order does not belong to the selected patient.'
      );

    case 'LAB_ORDER_ITEM_REQUIRED':
    case 'LAB_ORDER_ITEM_REQUIRED_FOR_MULTIPLE_TESTS':
      throw new ValidationError('Select the specific ordered test this result represents.');

    case 'LAB_ORDER_ITEM_NOT_FOUND':
      throw new NotFoundError('The ordered test was not found in this laboratory order.');

    case 'ENCOUNTER_NOT_FOUND':
      throw new NotFoundError(
        'Encounter was not found in this organization.'
      );

    case 'ENCOUNTER_PATIENT_MISMATCH':
      throw new ValidationError(
        'The selected encounter does not belong to the selected patient.'
      );

    case 'SPECIMEN_NOT_FOUND':
      throw new NotFoundError(
        'Specimen was not found in this organization.'
      );

    case 'SPECIMEN_PATIENT_MISMATCH':
      throw new ValidationError(
        'The specimen does not belong to the selected patient.'
      );

    case 'SPECIMEN_ORDER_MISMATCH':
      throw new ValidationError('The selected specimen is linked to a different laboratory order.');

    case 'FINALIZED_RESULT_PROTECTED':
      throw new ConflictError('Finalized laboratory results are protected. Use the correction workflow to amend them.');

    case 'RESULT_STATUS_WORKFLOW_ONLY':
      throw new ValidationError('Change result status through the dedicated release or verification action.');

    case 'PERFORMED_BY_STAFF_NOT_FOUND':
      throw new NotFoundError(
        'The performing staff member was not found in this organization.'
      );

    case 'VERIFIED_BY_STAFF_NOT_FOUND':
      throw new NotFoundError(
        'The verifying staff member was not found in this organization.'
      );

    case 'CRITICAL_NOTIFICATION_STAFF_NOT_FOUND':
      throw new NotFoundError(
        'The critical-result notification recipient was not found in this organization.'
      );

    default:
      throw error;
  }
}

export async function createLabResultService(
  organizationId: string,
  authUserId: string,
  input: unknown
) {
  const parsed =
    createLabResultSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid laboratory result data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  if (data.resultStatus && data.resultStatus !== 'draft') {
    throw new ValidationError('A laboratory result must begin in draft. Use the release action to make it preliminary.');
  }
  if (data.verifiedByStaffId || data.verifiedAt || data.criticalResult || data.criticalNotifiedAt || data.criticalNotifiedToStaffId) {
    throw new ValidationError('Verification and critical-result actions must use their dedicated authorized workflows.');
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

  const labOrderValid =
    await labOrderBelongsToOrganization(
      data.labOrderId,
      organizationId
    );

  if (!labOrderValid) {
    throw new NotFoundError(
      'Laboratory order was not found in this organization.'
    );
  }

  const labOrderPatientValid =
    await labOrderBelongsToPatient(
      data.labOrderId,
      data.patientId
    );

  if (!labOrderPatientValid) {
    throw new ValidationError(
      'The laboratory order does not belong to the selected patient.'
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

  if (data.specimenId) {
    const specimenValid =
      await specimenBelongsToOrganization(
        data.specimenId,
        organizationId
      );

    if (!specimenValid) {
      throw new NotFoundError(
        'Specimen was not found in this organization.'
      );
    }

    const specimenPatientValid =
      await specimenBelongsToPatient(
        data.specimenId,
        data.patientId
      );

    if (!specimenPatientValid) {
      throw new ValidationError(
        'The specimen does not belong to the selected patient.'
      );
    }
  }

  if (data.performedByStaffId) {
    const valid =
      await staffBelongsToOrganization(
        data.performedByStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'The performing staff member was not found in this organization.'
      );
    }
  }

  if (data.verifiedByStaffId) {
    const valid =
      await staffBelongsToOrganization(
        data.verifiedByStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'The verifying staff member was not found in this organization.'
      );
    }
  }

  if (
    data.criticalNotifiedToStaffId
  ) {
    const valid =
      await staffBelongsToOrganization(
        data.criticalNotifiedToStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'The critical-result notification recipient was not found in this organization.'
      );
    }
  }

  try {
    const row =
      await createLabResult(
        organizationId,
        authUserId,
        data
      );

    return mapLabResultRowToDomain(
      row
    );
  } catch (error) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced laboratory result records does not exist.'
      );
    }
    translateRepositoryError(error);
  }
}

export async function getLabResultService(
  organizationId: string,
  labResultId: string
) {
  const row =
    await findLabResultById(
      organizationId,
      labResultId
    );

  if (!row) {
    throw new NotFoundError(
      `Laboratory result '${labResultId}' was not found.`
    );
  }

  return mapLabResultRowToDomain(
    row
  );
}

export async function searchLabResultsService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchLabResultsSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid laboratory result search parameters.',
      parsed.error.flatten()
    );
  }

  return searchLabResults(
    organizationId,
    parsed.data
  );
}

export async function updateLabResultService(
  organizationId: string,
  authUserId: string,
  labResultId: string,
  input: unknown
) {
  const parsed =
    updateLabResultSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid laboratory result update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findLabResultById(
      organizationId,
      labResultId
    );

  if (!existing) {
    throw new NotFoundError(
      `Laboratory result '${labResultId}' was not found.`
    );
  }

  const data = parsed.data;

  if (existing.result_status === 'final' || existing.result_status === 'corrected') {
    throw new ConflictError('Finalized laboratory results are protected. Use the correction workflow to amend them.');
  }
  if (data.resultStatus !== undefined) throw new ValidationError('Change result status through the dedicated release or verification action.');
  if (data.labOrderId !== undefined || data.patientId !== undefined || data.specimenId !== undefined || data.encounterId !== undefined) {
    throw new ValidationError('Result patient, order, test, specimen, and encounter associations are immutable after creation.');
  }
  if (data.verifiedByStaffId !== undefined || data.verifiedAt !== undefined) {
    throw new ValidationError('Verification fields can only be set by the authorized verification action.');
  }
  if (data.criticalResult !== undefined) {
    throw new ValidationError('Critical designation can only be set through the dedicated critical-result action.');
  }
  if (data.criticalNotifiedAt !== undefined || data.criticalNotifiedToStaffId !== undefined) {
    throw new ValidationError('Critical-result notification fields can only be set by the notification action.');
  }

  const criticalResult =
    data.criticalResult !== undefined
      ? data.criticalResult
      : existing.critical_result;

  const criticalNotifiedAt =
    data.criticalNotifiedAt !== undefined
      ? data.criticalNotifiedAt
      : existing.critical_notified_at;

  const criticalNotifiedToStaffId =
    data.criticalNotifiedToStaffId !== undefined
      ? data.criticalNotifiedToStaffId
      : existing.critical_notified_to_staff_id;

  if (
    !criticalResult &&
    (
      criticalNotifiedAt ||
      criticalNotifiedToStaffId
    )
  ) {
    throw new ValidationError(
      'Critical-result notification fields require criticalResult to be true.'
    );
  }

  if (
    criticalNotifiedAt &&
    !criticalNotifiedToStaffId
  ) {
    throw new ValidationError(
      'criticalNotifiedToStaffId is required when criticalNotifiedAt is provided.'
    );
  }

  if (
    criticalNotifiedToStaffId &&
    !criticalNotifiedAt
  ) {
    throw new ValidationError(
      'criticalNotifiedAt is required when criticalNotifiedToStaffId is provided.'
    );
  }

  if (
    data.verifiedAt &&
    !(
      data.verifiedByStaffId ??
      existing.verified_by_staff_id
    )
  ) {
    throw new ValidationError(
      'verifiedByStaffId is required when verifiedAt is provided.'
    );
  }

  if (
    data.verifiedByStaffId &&
    !(
      data.verifiedAt ??
      existing.verified_at
    )
  ) {
    throw new ValidationError(
      'verifiedAt is required when verifiedByStaffId is provided.'
    );
  }

  try {
    const row =
      await updateLabResult(
        organizationId,
        authUserId,
        labResultId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Laboratory result '${labResultId}' was not found.`
      );
    }

    return mapLabResultRowToDomain(
      row
    );
  } catch (error) {
    translateRepositoryError(
      error
    );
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
