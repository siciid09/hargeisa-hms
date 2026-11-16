import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createBloodIssueSchema,
  searchBloodIssuesSchema,
  updateBloodIssueSchema,
} from './blood-issue.validation';

import {
  bloodRequestBelongsToOrganization,
  bloodRequestMatchesPatient,
  bloodUnitBelongsToOrganization,
  bloodUnitIsAvailable,
  bloodUnitMatchesRequest,
  compatibleCrossmatchExists,
  createBloodIssue,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findBloodIssueById,
  patientBelongsToOrganization,
  searchBloodIssues,
  staffBelongsToOrganization,
  updateBloodIssue,
} from './blood-issue.repository';

import {
  mapBloodIssueRowToDomain,
} from './blood-issue.mapper';

const RETURN_STATUSES = [
  'returned',
  'partially_returned',
] as const;

function isReturnStatus(
  status: string
): boolean {
  return RETURN_STATUSES.includes(
    status as
      (typeof RETURN_STATUSES)[number]
  );
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createBloodIssueService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createBloodIssueSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood issue data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  const finalStatus =
    data.status ?? 'issued';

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

  const requestPatientValid =
    await bloodRequestMatchesPatient(
      data.bloodRequestId,
      data.patientId
    );

  if (!requestPatientValid) {
    throw new ValidationError(
      'The blood request does not belong to the selected patient.'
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

  const unitAvailable =
    await bloodUnitIsAvailable(
      data.bloodUnitId,
      organizationId
    );

  if (!unitAvailable) {
    throw new ConflictError(
      'The selected blood unit is not available for issue.'
    );
  }

  const unitMatches =
    await bloodUnitMatchesRequest(
      data.bloodRequestId,
      data.bloodUnitId
    );

  if (!unitMatches) {
    throw new ValidationError(
      'The selected blood unit does not match the blood request requirements.'
    );
  }

  const compatible =
    await compatibleCrossmatchExists(
      data.bloodRequestId,
      data.bloodUnitId
    );

  if (!compatible) {
    throw new ConflictError(
      'No compatible crossmatch exists for the selected blood request and blood unit.'
    );
  }

  if (
    data.issuedByStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        data.issuedByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Issuing staff member was not found in this organization.'
      );
    }
  }

  if (
    data.receivedByStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        data.receivedByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Receiving staff member was not found in this organization.'
      );
    }
  }

  if (
    isReturnStatus(finalStatus)
  ) {
    if (!data.returnedAt) {
      throw new ValidationError(
        'returnedAt is required for a returned status.'
      );
    }

    if (!data.returnReason) {
      throw new ValidationError(
        'returnReason is required for a returned status.'
      );
    }
  }

  if (
    data.transfusedAt &&
    data.returnedAt
  ) {
    throw new ValidationError(
      'A blood unit cannot be recorded as transfused after it has been returned.'
    );
  }

  try {
    const row =
      await createBloodIssue(
        organizationId,
        data
      );

    return mapBloodIssueRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced blood issue records does not exist.'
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

export async function getBloodIssueService(
  organizationId: string,
  bloodIssueId: string
) {
  const row =
    await findBloodIssueById(
      organizationId,
      bloodIssueId
    );

  if (!row) {
    throw new NotFoundError(
      `Blood issue '${bloodIssueId}' was not found.`
    );
  }

  return mapBloodIssueRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchBloodIssuesService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchBloodIssuesSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood issue search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchBloodIssues(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapBloodIssueRowToDomain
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

export async function updateBloodIssueService(
  organizationId: string,
  bloodIssueId: string,
  input: unknown
) {
  const parsed =
    updateBloodIssueSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood issue update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findBloodIssueById(
      organizationId,
      bloodIssueId
    );

  if (!existing) {
    throw new NotFoundError(
      `Blood issue '${bloodIssueId}' was not found.`
    );
  }

  const data = parsed.data;

  const patientId =
    data.patientId ??
    existing.patient_id;

  const bloodRequestId =
    data.bloodRequestId ??
    existing.blood_request_id;

  const bloodUnitId =
    data.bloodUnitId ??
    existing.blood_unit_id;

  const encounterId =
    data.encounterId !==
    undefined
      ? data.encounterId
      : existing.encounter_id;

  const issuedByStaffId =
    data.issuedByStaffId !==
    undefined
      ? data.issuedByStaffId
      : existing.issued_by_staff_id;

  const receivedByStaffId =
    data.receivedByStaffId !==
    undefined
      ? data.receivedByStaffId
      : existing.received_by_staff_id;

  const finalStatus =
    data.status ??
    existing.status;

  const returnedAt =
    data.returnedAt !==
    undefined
      ? data.returnedAt
      : existing.returned_at;

  const returnReason =
    data.returnReason !==
    undefined
      ? data.returnReason
      : existing.return_reason;

  const transfusedAt =
    data.transfusedAt !==
    undefined
      ? data.transfusedAt
      : existing.transfused_at;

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

  const requestPatientValid =
    await bloodRequestMatchesPatient(
      bloodRequestId,
      patientId
    );

  if (!requestPatientValid) {
    throw new ValidationError(
      'The blood request does not belong to the selected patient.'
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

  const unitMatches =
    await bloodUnitMatchesRequest(
      bloodRequestId,
      bloodUnitId
    );

  if (!unitMatches) {
    throw new ValidationError(
      'The selected blood unit does not match the blood request requirements.'
    );
  }

  if (data.bloodUnitId !==
      undefined) {
    const compatible =
      await compatibleCrossmatchExists(
        bloodRequestId,
        bloodUnitId
      );

    if (!compatible) {
      throw new ConflictError(
        'No compatible crossmatch exists for the selected blood request and blood unit.'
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

  if (
    issuedByStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        issuedByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Issuing staff member was not found in this organization.'
      );
    }
  }

  if (
    receivedByStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        receivedByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Receiving staff member was not found in this organization.'
      );
    }
  }

  if (
    isReturnStatus(
      finalStatus
    )
  ) {
    if (!returnedAt) {
      throw new ValidationError(
        'returnedAt is required for a returned status.'
      );
    }

    if (!returnReason) {
      throw new ValidationError(
        'returnReason is required for a returned status.'
      );
    }
  }

  if (
    transfusedAt &&
    returnedAt
  ) {
    throw new ValidationError(
      'A blood unit cannot be recorded as transfused after it has been returned.'
    );
  }

  try {
    const row =
      await updateBloodIssue(
        organizationId,
        bloodIssueId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Blood issue '${bloodIssueId}' was not found.`
      );
    }

    return mapBloodIssueRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced blood issue records does not exist.'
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