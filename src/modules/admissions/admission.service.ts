import { createHash } from 'node:crypto';

import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createAdmissionSchema,
  updateAdmissionSchema,
  admissionSearchSchema,
  admissionIdSchema,
} from './admission.validation';

import {
  mapAdmissionRowToAdmission,
} from './admission.mapper';

import * as repository
  from './admission.repository';

import type {
  Admission,
  AdmissionListResult,
  CreateAdmissionDTO,
  UpdateAdmissionDTO,
} from './admission.types';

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

export async function createAdmissionService(
  organizationId: string,
  authUserId: string,
  payload: unknown,
  idempotencyKey?: string
): Promise<Admission> {
  const validation =
    createAdmissionSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid admission data.',
      validation.error.issues
    );
  }

  const data:
    CreateAdmissionDTO =
      validation.data;
  const requestKey = idempotencyKey?.trim();
  if (idempotencyKey !== undefined && (!requestKey || requestKey.length < 8 || requestKey.length > 200)) {
    throw new ValidationError('A valid Idempotency-Key header is required.');
  }

  const normalizedRequest = {
    encounterId: data.encounterId,
    patientId: data.patientId,
    admissionType: data.admissionType ?? null,
    admissionSource: data.admissionSource ?? null,
    admissionReason: data.admissionReason ?? null,
    admittedAt: data.admittedAt,
    expectedDischargeAt: data.expectedDischargeAt ?? null,
    ...(data.departmentId ? { departmentId: data.departmentId } : {}),
  };
  const requestHash = requestKey
    ? createHash('sha256').update(JSON.stringify(normalizedRequest)).digest('hex')
    : undefined;

  const encounter =
    await repository.findEncounterScope(
      data.encounterId,
      organizationId
    );

  if (!encounter) {
    throw new NotFoundError(
      `Encounter '${data.encounterId}' was not found in this organization.`
    );
  }

  if (
    encounter.patient_id !==
    data.patientId
  ) {
    throw new ValidationError(
      'The admission patient does not match the encounter patient.'
    );
  }

  const patientExists =
    await repository.patientBelongsToOrganization(
      data.patientId,
      organizationId
    );

  if (!patientExists) {
    throw new NotFoundError(
      `Patient '${data.patientId}' was not found in this organization.`
    );
  }

  try {
    const result =
      await repository.createAdmission(
        organizationId,
        authUserId,
        data,
        requestKey,
        requestHash
      );

    if (result.replayed) return result.replayed;
    if (!result.row) throw new Error('The admission creation transaction returned no result.');
    return mapAdmissionRowToAdmission(result.row);
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error)
    ) {
      if (
        error.code ===
        '23505'
      ) {
        throw new ConflictError(
          'This encounter already has an admission, or the admission number already conflicts.'
        );
      }
    }

    throw error;
  }
}

export async function getAdmissionService(
  organizationId: string,
  admissionId: string
): Promise<Admission> {
  if (!admissionIdSchema.safeParse(admissionId).success) throw new ValidationError('Invalid admission ID.');
  const row =
    await repository.findAdmissionById(
      organizationId,
      admissionId
    );

  if (!row) {
    throw new NotFoundError(
      `Admission '${admissionId}' was not found in this organization.`
    );
  }

  return mapAdmissionRowToAdmission(
    row
  );
}

export async function searchAdmissionsService(
  organizationId: string,
  queryParams: unknown,
  routeEncounterId?: string
): Promise<AdmissionListResult> {
  const validation =
    admissionSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid admission search parameters.',
      validation.error.issues
    );
  }

  const {
    encounterId,
    patientId,
    admissionNumber,
    admissionType,
    admissionSource,
    status,
    admittedFrom,
    admittedTo,
    facilityName,
    departmentName,
    wardName,
    noBed,
    dischargedFrom,
    q,
    page,
    limit,
  } = validation.data;

  if (
    routeEncounterId &&
    encounterId &&
    routeEncounterId !==
      encounterId
  ) {
    throw new ValidationError(
      'Encounter ID in the query does not match the route encounter ID.'
    );
  }

  const targetEncounterId =
    routeEncounterId ??
    encounterId;

  if (
    targetEncounterId
  ) {
    const encounter =
      await repository.findEncounterScope(
        targetEncounterId,
        organizationId
      );

    if (!encounter) {
      throw new NotFoundError(
        `Encounter '${targetEncounterId}' was not found in this organization.`
      );
    }

    if (
      patientId &&
      encounter.patient_id !==
        patientId
    ) {
      throw new ValidationError(
        'The selected patient does not match the encounter.'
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

  const offset =
    (page - 1) *
    limit;

  const result =
    await repository.searchAdmissions(
      organizationId,
      {
        encounterId:
          targetEncounterId,
        patientId,
        admissionNumber,
        admissionType,
        admissionSource,
        status,
        admittedFrom,
        admittedTo,
        noBed,
        dischargedFrom,
        facilityName,
        departmentName,
        wardName,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapAdmissionRowToAdmission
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

export async function updateAdmissionService(
  organizationId: string,
  authUserId: string,
  admissionId: string,
  payload: unknown
): Promise<Admission> {
  if (!admissionIdSchema.safeParse(admissionId).success) throw new ValidationError('Invalid admission ID.');
  const validation =
    updateAdmissionSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid admission update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findAdmissionById(
      organizationId,
      admissionId
    );

  if (!existing) {
    throw new NotFoundError(
      `Admission '${admissionId}' was not found in this organization.`
    );
  }

  if (existing.status !== 'admitted') {
    throw new ConflictError('Only an admitted record can be edited.');
  }

  const data:
    UpdateAdmissionDTO =
      validation.data;

  try {
    const row =
      await repository.updateAdmission(
        organizationId,
        authUserId,
        admissionId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Admission '${admissionId}' was not found in this organization.`
      );
    }

    const refreshed = await repository.findAdmissionById(organizationId, admissionId);
    return mapAdmissionRowToAdmission(refreshed ?? row);
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code ===
        '23505'
    ) {
      throw new ConflictError(
        'This encounter already has an admission, or the admission number already conflicts.'
      );
    }

    throw error;
  }
}

export async function deleteAdmissionService(
  organizationId: string,
  admissionId: string
): Promise<Admission> {
  if (!admissionIdSchema.safeParse(admissionId).success) throw new ValidationError('Invalid admission ID.');
  const existing =
    await repository.findAdmissionById(
      organizationId,
      admissionId
    );

  if (!existing) {
    throw new NotFoundError(
      `Admission '${admissionId}' was not found in this organization.`
    );
  }

  const row =
    await repository.deleteAdmission(
      organizationId,
      admissionId
    );

  if (!row) {
    throw new NotFoundError(
      `Admission '${admissionId}' was not found in this organization.`
    );
  }

  return mapAdmissionRowToAdmission(
    row
  );
}

