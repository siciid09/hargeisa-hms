import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createPatientTransferSchema,
  updatePatientTransferSchema,
  patientTransferSearchSchema,
  transferEncounterIdSchema,
} from './patient-transfer.validation';

import {
  mapPatientTransferRowToDomain,
} from './patient-transfer.mapper';

import * as repository
  from './patient-transfer.repository';
import { resolveActorStaffId } from '@/modules/audit/audit.writer';

import type {
  PatientTransfer,
  PatientTransferListResult,
  CreatePatientTransferDTO,
} from './patient-transfer.types';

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
function validateTransferStatusTransition(
  currentStatus: string,
  nextStatus: string
): void {
  const allowedTransitions: Record<string, string[]> = {
    requested: ['accepted', 'cancelled'],
    accepted: ['departed', 'cancelled'],
    departed: ['arrived', 'cancelled'],
    arrived: ['completed', 'cancelled'],
    completed: [],
    cancelled: [],
  };

  const allowedNextStatuses =
    allowedTransitions[currentStatus] ?? [];

  if (!allowedNextStatuses.includes(nextStatus)) {
    throw new ConflictError(
      `Invalid transfer status transition: '${currentStatus}' → '${nextStatus}'.`
    );
  }
}
async function validateFacility(
  facilityId: string,
  organizationId: string,
  fieldName: string
) {
  const exists =
    await repository.facilityBelongsToOrganization(
      facilityId,
      organizationId
    );

  if (!exists) {
    throw new NotFoundError(
      `${fieldName} '${facilityId}' was not found in this organization.`
    );
  }
}

async function validateDepartment(
  departmentId: string,
  facilityId: string,
  fieldName: string
) {
  const exists =
    await repository.departmentBelongsToFacility(
      departmentId,
      facilityId
    );

  if (!exists) {
    throw new ValidationError(
      `${fieldName} does not belong to the selected facility.`
    );
  }
}

async function validateLocation(
  locationId: string,
  facilityId: string,
  fieldName: string
) {
  const exists =
    await repository.locationBelongsToFacility(
      locationId,
      facilityId
    );

  if (!exists) {
    throw new ValidationError(
      `${fieldName} does not belong to the selected facility.`
    );
  }
}

async function validateBed(
  bedId: string,
  facilityId: string,
  fieldName: string
) {
  const exists =
    await repository.bedBelongsToFacility(
      bedId,
      facilityId
    );

  if (!exists) {
    throw new ValidationError(
      `${fieldName} does not belong to the selected facility.`
    );
  }
}

export async function createPatientTransferService(
  organizationId: string,
  authUserId: string,
  routeEncounterId: string,
  payload: unknown
): Promise<PatientTransfer> {
  if (!transferEncounterIdSchema.safeParse(routeEncounterId).success) throw new ValidationError('Invalid encounter ID.');
  const validation =
    createPatientTransferSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid patient transfer data.',
      validation.error.issues
    );
  }

  const requestData:
    CreatePatientTransferDTO =
      validation.data;

  const encounter =
    await repository.findEncounterScope(
      routeEncounterId,
      organizationId
    );

  if (!encounter) {
    throw new NotFoundError(
      `Encounter '${routeEncounterId}' was not found in this organization.`
    );
  }

  const requestedByStaffId = await resolveActorStaffId(organizationId, authUserId);
  if (!requestedByStaffId) throw new NotFoundError('The signed-in staff account could not be resolved in this organization.');
  const data: CreatePatientTransferDTO = {
    facilityId: encounter.facility_id,
    patientId: encounter.patient_id,
    encounterId: routeEncounterId,
    admissionId: requestData.admissionId ?? null,
    transferNumber: requestData.transferNumber,
    transferType: requestData.transferType,
    priority: requestData.priority ?? null,
    fromFacilityId: requestData.fromFacilityId ?? null,
    toFacilityId: requestData.toFacilityId ?? null,
    fromDepartmentId: requestData.fromDepartmentId ?? null,
    toDepartmentId: requestData.toDepartmentId ?? null,
    fromLocationId: requestData.fromLocationId ?? null,
    toLocationId: requestData.toLocationId ?? null,
    fromBedId: requestData.fromBedId ?? null,
    toBedId: requestData.toBedId ?? null,
    requestedByStaffId,
    requestedAt: new Date().toISOString(),
    reason: requestData.reason,
    clinicalSummary: requestData.clinicalSummary ?? null,
    transportRequirements: requestData.transportRequirements ?? null,
    status: 'requested',
    acceptedByStaffId: null,
    acceptedAt: null,
    departedAt: null,
    arrivedAt: null,
    completedAt: null,
    cancelledAt: null,
    cancellationReason: null,
    externalDestinationName: requestData.externalDestinationName ?? null,
    metadata: {},
  };

  await validateFacility(
    data.facilityId,
    organizationId,
    'Facility'
  );

  if (
    data.admissionId
  ) {
    const admissionExists =
      await repository.admissionBelongsToEncounter(
        data.admissionId,
        data.encounterId,
        organizationId
      );

    if (!admissionExists) {
      throw new ValidationError(
        'The admission does not belong to the selected encounter.'
      );
    }
  }

  if (
    data.fromFacilityId
  ) {
    await validateFacility(
      data.fromFacilityId,
      organizationId,
      'From facility'
    );
  }

  if (
    data.toFacilityId
  ) {
    await validateFacility(
      data.toFacilityId,
      organizationId,
      'To facility'
    );
  }

  const fromFacility =
    data.fromFacilityId ??
    data.facilityId;

  const toFacility =
    data.toFacilityId ??
    data.facilityId;

  if (
    data.fromDepartmentId
  ) {
    await validateDepartment(
      data.fromDepartmentId,
      fromFacility,
      'From department'
    );
  }

  if (
    data.toDepartmentId
  ) {
    await validateDepartment(
      data.toDepartmentId,
      toFacility,
      'To department'
    );
  }

  if (
    data.fromLocationId
  ) {
    await validateLocation(
      data.fromLocationId,
      fromFacility,
      'From location'
    );
  }

  if (
    data.toLocationId
  ) {
    await validateLocation(
      data.toLocationId,
      toFacility,
      'To location'
    );
  }

  if (
    data.fromBedId
  ) {
    await validateBed(
      data.fromBedId,
      fromFacility,
      'From bed'
    );
  }

  if (
    data.toBedId
  ) {
    await validateBed(
      data.toBedId,
      toFacility,
      'To bed'
    );
  }

  if (
    data.requestedByStaffId
  ) {
    const exists =
      await repository.staffBelongsToOrganization(
        data.requestedByStaffId,
        organizationId
      );

    if (!exists) {
      throw new NotFoundError(
        `Requested-by staff '${data.requestedByStaffId}' was not found in this organization.`
      );
    }
  }

  if (
    data.acceptedByStaffId
  ) {
    const exists =
      await repository.staffBelongsToOrganization(
        data.acceptedByStaffId,
        organizationId
      );

    if (!exists) {
      throw new NotFoundError(
        `Accepted-by staff '${data.acceptedByStaffId}' was not found in this organization.`
      );
    }
  }

  try {
    const row =
      await repository.createPatientTransfer(
        organizationId,
        authUserId,
        data
      );

    return mapPatientTransferRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        data.transferNumber ? `Transfer number '${data.transferNumber}' already exists in this facility.` : 'The transfer number is already used. Please try again.'
      );
    }

    throw error;
  }
}

export async function getPatientTransferService(
  organizationId: string,
  transferId: string
): Promise<PatientTransfer> {
  const row =
    await repository.findPatientTransferById(
      organizationId,
      transferId
    );

  if (!row) {
    throw new NotFoundError(
      `Patient transfer '${transferId}' was not found in this organization.`
    );
  }

  return mapPatientTransferRowToDomain(
    row
  );
}

export async function searchPatientTransfersService(
  organizationId: string,
  queryParams: unknown,
  routeEncounterId?: string
): Promise<PatientTransferListResult> {
  const validation =
    patientTransferSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid patient transfer search parameters.',
      validation.error.issues
    );
  }

  const {
    facilityId,
    patientId,
    encounterId,
    admissionId,
    transferNumber,
    transferType,
    priority,
    status,
    fromFacilityId,
    toFacilityId,
    fromDepartmentId,
    toDepartmentId,
    fromBedId,
    toBedId,
    requestedByStaffId,
    requestedFrom,
    requestedTo,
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

    if (
      facilityId &&
      encounter.facility_id !==
        facilityId
    ) {
      throw new ValidationError(
        'The selected facility does not match the encounter facility.'
      );
    }
  }

  if (
    facilityId
  ) {
    await validateFacility(
      facilityId,
      organizationId,
      'Facility'
    );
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
    fromFacilityId
  ) {
    await validateFacility(
      fromFacilityId,
      organizationId,
      'From facility'
    );
  }

  if (
    toFacilityId
  ) {
    await validateFacility(
      toFacilityId,
      organizationId,
      'To facility'
    );
  }

  if (
    requestedByStaffId
  ) {
    const exists =
      await repository.staffBelongsToOrganization(
        requestedByStaffId,
        organizationId
      );

    if (!exists) {
      throw new NotFoundError(
        `Requested-by staff '${requestedByStaffId}' was not found in this organization.`
      );
    }
  }

  const offset =
    (page - 1) *
    limit;

  const result =
    await repository.searchPatientTransfers(
      organizationId,
      {
        facilityId,
        patientId,
        encounterId:
          targetEncounterId,
        admissionId,
        transferNumber,
        transferType,
        priority,
        status,
        fromFacilityId,
        toFacilityId,
        fromDepartmentId,
        toDepartmentId,
        fromBedId,
        toBedId,
        requestedByStaffId,
        requestedFrom,
        requestedTo,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapPatientTransferRowToDomain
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

export async function updatePatientTransferService(
  organizationId: string,
  authUserId: string,
  transferId: string,
  payload: unknown
): Promise<PatientTransfer> {
  const validation = updatePatientTransferSchema.safeParse(payload);
  if (!validation.success) throw new ValidationError('Invalid patient transfer update data.', validation.error.issues);
  const existing = await repository.findPatientTransferById(organizationId, transferId);
  if (!existing) throw new NotFoundError(`Patient transfer '${transferId}' was not found in this organization.`);
  const nextStatus = validation.data.status;
  if (!nextStatus || nextStatus === existing.status) return mapPatientTransferRowToDomain(existing);
  validateTransferStatusTransition(existing.status, nextStatus);
  if (nextStatus === 'cancelled' && !validation.data.cancellationReason?.trim()) throw new ValidationError('A cancellation reason is required when cancelling a transfer.');
  const actorStaffId = await resolveActorStaffId(organizationId, authUserId);
  if (!actorStaffId) throw new NotFoundError('The signed-in staff account could not be resolved in this organization.');
  const row = await repository.transitionPatientTransfer(organizationId, authUserId, transferId, nextStatus, actorStaffId, validation.data.cancellationReason ?? null);
  if (!row) throw new NotFoundError(`Patient transfer '${transferId}' was not found in this organization.`);
  return mapPatientTransferRowToDomain(row);
}

export async function deletePatientTransferService(
  organizationId: string,
  transferId: string
): Promise<PatientTransfer> {
  const existing =
    await repository.findPatientTransferById(
      organizationId,
      transferId
    );

  if (!existing) {
    throw new NotFoundError(
      `Patient transfer '${transferId}' was not found in this organization.`
    );
  }

  const row =
    await repository.deletePatientTransfer(
      organizationId,
      transferId
    );

  if (!row) {
    throw new NotFoundError(
      `Patient transfer '${transferId}' was not found in this organization.`
    );
  }

  return mapPatientTransferRowToDomain(row);
}
