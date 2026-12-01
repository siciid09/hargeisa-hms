import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createBedAssignmentSchema,
  updateBedAssignmentSchema,
  bedAssignmentSearchSchema,
  bedAssignmentAdmissionIdSchema,
} from './bed-assignment.validation';

import {
  mapBedAssignmentRowToDomain,
} from './bed-assignment.mapper';

import * as repository
  from './bed-assignment.repository';

import type {
  BedAssignment,
  BedAssignmentListResult,
} from './bed-assignment.types';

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

function isBedOccupiedError(
  error: unknown
): error is {
  code: 'BED_OCCUPIED';
  message: string;
} {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code ===
      'BED_OCCUPIED'
  );
}

/** Owner decision 2026-12-01: a doctor gives or changes a bed only for a patient they admitted or are the
 *  attending doctor of. Nurses, midwives, admission clerks and administrators: any admitted patient. */
async function assertMayChangeBed(organizationId: string, authUserId: string, admissionId: string) {
  if (!(await repository.mayChangeBed(organizationId, authUserId, admissionId))) {
    throw new ForbiddenError('You can change the bed only for a patient you admitted or are the attending doctor of. Ask the ward nurse or the admission clerk.');
  }
}

export async function createBedAssignmentService(
  organizationId: string,
  authUserId: string,
  admissionId: string,
  payload: unknown
): Promise<BedAssignment> {
  if (!bedAssignmentAdmissionIdSchema.safeParse(admissionId).success) throw new ValidationError('Invalid admission ID.');
  const validation =
    createBedAssignmentSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid bed assignment data.',
      validation.error.issues
    );
  }

  const admission =
    await repository.findAdmissionScope(
      admissionId,
      organizationId
    );

  if (!admission) {
    throw new NotFoundError(
      `Admission '${admissionId}' was not found in this organization.`
    );
  }

  await assertMayChangeBed(organizationId, authUserId, admissionId);

  const bedExists = await repository.bedBelongsToOrganization(validation.data.bedId, organizationId);

  if (!bedExists) {
    throw new ValidationError(
      'The selected bed was not found in this organization.'
    );
  }

  try {
    const row =
      await repository.createBedAssignment(
        organizationId,
        authUserId,
        admissionId,
        validation.data
      );

    return mapBedAssignmentRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isBedOccupiedError(error)
    ) {
      throw new ConflictError(
        'The selected bed is already assigned to another active admission.'
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced admission, patient, bed, or staff records does not exist.'
      );
    }

    throw error;
  }
}

export async function getBedAssignmentService(
  organizationId: string,
  bedAssignmentId: string
): Promise<BedAssignment> {
  const row =
    await repository.findBedAssignmentById(
      organizationId,
      bedAssignmentId
    );

  if (!row) {
    throw new NotFoundError(
      `Bed assignment '${bedAssignmentId}' was not found in this organization.`
    );
  }

  return mapBedAssignmentRowToDomain(
    row
  );
}

export async function searchBedAssignmentsService(
  organizationId: string,
  queryParams: unknown,
  routeAdmissionId?: string
): Promise<BedAssignmentListResult> {
  const validation =
    bedAssignmentSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid bed assignment search parameters.',
      validation.error.issues
    );
  }

  const {
    admissionId,
    patientId,
    bedId,
    status,
    assignedByStaffId,
    startsFrom,
    startsTo,
    q,
    page,
    limit,
  } = validation.data;

  if (
    routeAdmissionId &&
    admissionId &&
    routeAdmissionId !==
      admissionId
  ) {
    throw new ValidationError(
      'Admission ID in the query does not match the route admission ID.'
    );
  }

  const targetAdmissionId =
    routeAdmissionId ??
    admissionId;

  if (
    targetAdmissionId
  ) {
    const admission =
      await repository.findAdmissionScope(
        targetAdmissionId,
        organizationId
      );

    if (!admission) {
      throw new NotFoundError(
        `Admission '${targetAdmissionId}' was not found in this organization.`
      );
    }

    if (
      patientId &&
      admission.patient_id !==
        patientId
    ) {
      throw new ValidationError(
        'The selected patient does not match the admission.'
      );
    }
  }

  if (
    patientId
  ) {
    const patientExists =
      await repository.patientBelongsToOrganization(
        patientId,
        organizationId
      );

    if (!patientExists) {
      throw new NotFoundError(
        `Patient '${patientId}' was not found in this organization.`
      );
    }
  }

  if (
    bedId
  ) {
    const bedExists =
      await repository.bedBelongsToOrganization(
        bedId,
        organizationId
      );

    if (!bedExists) {
      throw new NotFoundError(
        `Bed '${bedId}' was not found in this organization.`
      );
    }
  }

  if (
    assignedByStaffId
  ) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        assignedByStaffId,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Assigned-by staff '${assignedByStaffId}' was not found in this organization.`
      );
    }
  }

  const offset =
    (page - 1) *
    limit;

  const result =
    await repository.searchBedAssignments(
      organizationId,
      {
        admissionId:
          targetAdmissionId,
        patientId,
        bedId,
        status,
        assignedByStaffId,
        startsFrom,
        startsTo,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapBedAssignmentRowToDomain
      ),

    meta: {
      total:
        result.total,
      page,
      limit,
      totalPages:
        result.total === 0
          ? 0
          : Math.ceil(
              result.total /
                limit
            ),
    },
  };
}

export async function updateBedAssignmentService(
  organizationId: string,
  authUserId: string,
  bedAssignmentId: string,
  payload: unknown
): Promise<BedAssignment> {
  const validation = updateBedAssignmentSchema.safeParse(payload);
  if (!validation.success) throw new ValidationError('Invalid bed assignment update data.', validation.error.issues);
  const current = await repository.findBedAssignmentById(organizationId, bedAssignmentId);
  if (current) await assertMayChangeBed(organizationId, authUserId, current.admission_id);
  const row = await repository.updateBedAssignment(organizationId, authUserId, bedAssignmentId, validation.data.reasonForChange);
  if (!row) throw new NotFoundError(`Bed assignment '${bedAssignmentId}' was not found in this organization.`);
  return mapBedAssignmentRowToDomain(row);
}

export async function deleteBedAssignmentService(
  organizationId: string,
  bedAssignmentId: string
): Promise<BedAssignment> {
  const existing =
    await repository.findBedAssignmentById(
      organizationId,
      bedAssignmentId
    );

  if (!existing) {
    throw new NotFoundError(
      `Bed assignment '${bedAssignmentId}' was not found in this organization.`
    );
  }

  const row =
    await repository.deleteBedAssignment(
      organizationId,
      bedAssignmentId
    );

  if (!row) {
    throw new NotFoundError(
      `Bed assignment '${bedAssignmentId}' was not found in this organization.`
    );
  }

  return mapBedAssignmentRowToDomain(
    row
  );
}
