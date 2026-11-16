import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createBloodRequestSchema,
  searchBloodRequestsSchema,
  updateBloodRequestSchema,
} from './blood-request.validation';

import {
  createBloodRequest,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findBloodRequestById,
  patientBelongsToOrganization,
  searchBloodRequests,
  staffBelongsToOrganization,
  updateBloodRequest,
} from './blood-request.repository';

import {
  mapBloodRequestRowToDomain,
} from './blood-request.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createBloodRequestService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createBloodRequestSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood request data.',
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
    data.requestedByStaffId
  ) {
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
    data.approvedByStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        data.approvedByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Approving staff member was not found in this organization.'
      );
    }
  }

  const row =
    await createBloodRequest(
      organizationId,
      data
    );

  return mapBloodRequestRowToDomain(
    row
  );
}

/**
 * ============================================================
 * GET
 * ============================================================
 */

export async function getBloodRequestService(
  organizationId: string,
  bloodRequestId: string
) {
  const row =
    await findBloodRequestById(
      organizationId,
      bloodRequestId
    );

  if (!row) {
    throw new NotFoundError(
      `Blood request '${bloodRequestId}' was not found.`
    );
  }

  return mapBloodRequestRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchBloodRequestsService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchBloodRequestsSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood request search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchBloodRequests(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapBloodRequestRowToDomain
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

export async function updateBloodRequestService(
  organizationId: string,
  bloodRequestId: string,
  input: unknown
) {
  const parsed =
    updateBloodRequestSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid blood request update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findBloodRequestById(
      organizationId,
      bloodRequestId
    );

  if (!existing) {
    throw new NotFoundError(
      `Blood request '${bloodRequestId}' was not found.`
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

  const requestedByStaffId =
    data.requestedByStaffId !==
    undefined
      ? data.requestedByStaffId
      : existing.requested_by_staff_id;

  const approvedByStaffId =
    data.approvedByStaffId !==
    undefined
      ? data.approvedByStaffId
      : existing.approved_by_staff_id;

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
    requestedByStaffId
  ) {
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
    approvedByStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        approvedByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Approving staff member was not found in this organization.'
      );
    }
  }

  const row =
    await updateBloodRequest(
      organizationId,
      bloodRequestId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Blood request '${bloodRequestId}' was not found.`
    );
  }

  return mapBloodRequestRowToDomain(
    row
  );
}