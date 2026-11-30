import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createServiceRequestSchema,
  updateServiceRequestSchema,
  serviceRequestSearchSchema,
} from './service-request.validation';

import {
  mapServiceRequestRowToDomain,
} from './service-request.mapper';

import * as repository
  from './service-request.repository';

import type {
  CreateServiceRequestDTO,
  ServiceRequest,
  ServiceRequestListResult,
} from './service-request.types';

export async function createServiceRequestService(
  organizationId: string,
  payload: unknown,
  authUserId?: string
): Promise<ServiceRequest> {
  const parsed =
    createServiceRequestSchema.safeParse(
      payload
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid service request data.',
      parsed.error.issues
    );
  }

  const data:
    CreateServiceRequestDTO =
      parsed.data;

  // Who asked for it and for which visit (hand test note 22): when the screen does not say, it is the
  // signed-in staff member and the patient's open visit.
  if (!data.requestedByStaffId && authUserId) {
    const me = await repository.staffIdForLogin(authUserId, organizationId);
    if (me) data.requestedByStaffId = me;
  }
  if (!data.encounterId && authUserId) {
    const visit = await repository.openVisitFor(data.patientId, data.facilityId, organizationId);
    if (visit) data.encounterId = visit;
  }

  const facilityExists =
    await repository.facilityBelongsToOrganization(
      data.facilityId,
      organizationId
    );

  if (!facilityExists) {
    throw new NotFoundError(
      `Facility '${data.facilityId}' was not found in this organization.`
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

  if (
    data.encounterId
  ) {
    const encounterExists =
      await repository.encounterBelongsToOrganization(
        data.encounterId,
        organizationId
      );

    if (!encounterExists) {
      throw new NotFoundError(
        `Encounter '${data.encounterId}' was not found in this organization.`
      );
    }

    const encounterPatientMatches =
      await repository.encounterMatchesPatient(
        data.encounterId,
        data.patientId,
        organizationId
      );

    if (!encounterPatientMatches) {
      throw new ValidationError(
        'The encounter does not belong to the selected patient.'
      );
    }
  }

  if (
    data.requestedDepartmentId
  ) {
    const valid =
      await repository.departmentBelongsToFacility(
        data.requestedDepartmentId,
        data.facilityId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        `Requested department '${data.requestedDepartmentId}' was not found in this facility.`
      );
    }
  }

  if (
    data.performerDepartmentId
  ) {
    const valid =
      await repository.departmentBelongsToFacility(
        data.performerDepartmentId,
        data.facilityId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        `Performer department '${data.performerDepartmentId}' was not found in this facility.`
      );
    }
  }

  if (
    data.requestedByStaffId
  ) {
    const valid =
      await repository.staffBelongsToOrganization(
        data.requestedByStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        `Requested-by staff '${data.requestedByStaffId}' was not found in this organization.`
      );
    }
  }

  if (
    data.performerStaffId
  ) {
    const valid =
      await repository.staffBelongsToOrganization(
        data.performerStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        `Performer staff '${data.performerStaffId}' was not found in this organization.`
      );
    }
  }

  const requestNumber =
    data.requestNumber ??
    await repository.nextServiceRequestNumber(
      organizationId,
      data.facilityId
    );

  const row =
    await repository.createServiceRequest(
      data,
      requestNumber
    );

  return mapServiceRequestRowToDomain(
    row
  );
}

export async function getServiceRequestService(
  organizationId: string,
  serviceRequestId: string
): Promise<ServiceRequest> {
  if (!serviceRequestId) {
    throw new ValidationError(
      'Service request ID is required.'
    );
  }

  const row =
    await repository.findServiceRequestById(
      serviceRequestId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Service request '${serviceRequestId}' was not found in this organization.`
    );
  }

  return mapServiceRequestRowToDomain(
    row
  );
}

export async function searchServiceRequestsService(
  organizationId: string,
  queryParams: unknown
): Promise<ServiceRequestListResult> {
  const parsed =
    serviceRequestSearchSchema.safeParse(
      queryParams
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid service request search parameters.',
      parsed.error.issues
    );
  }

  const {
    facilityId,
    patientId,
    encounterId,
    requestNumber,
    requestType,
    category,
    serviceCode,
    serviceName,
    status,
    intent,
    priority,
    requestedByStaffId,
    requestedDepartmentId,
    performerDepartmentId,
    performerStaffId,
    requestedFrom,
    requestedTo,
    q,
    page,
    limit,
  } = parsed.data;

  if (
    facilityId &&
    !(await repository.facilityBelongsToOrganization(
      facilityId,
      organizationId
    ))
  ) {
    throw new NotFoundError(
      `Facility '${facilityId}' was not found in this organization.`
    );
  }

  if (
    patientId &&
    !(await repository.patientBelongsToOrganization(
      patientId,
      organizationId
    ))
  ) {
    throw new NotFoundError(
      `Patient '${patientId}' was not found in this organization.`
    );
  }

  if (
    encounterId &&
    !(await repository.encounterBelongsToOrganization(
      encounterId,
      organizationId
    ))
  ) {
    throw new NotFoundError(
      `Encounter '${encounterId}' was not found in this organization.`
    );
  }

  const offset =
    (page - 1) * limit;

  const result =
    await repository.searchServiceRequests(
      organizationId,
      {
        facilityId,
        patientId,
        encounterId,
        requestNumber,
        requestType,
        category,
        serviceCode,
        serviceName,
        status,
        intent,
        priority,
        requestedByStaffId,
        requestedDepartmentId,
        performerDepartmentId,
        performerStaffId,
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
        mapServiceRequestRowToDomain
      ),
    meta: {
      total: result.total,
      page,
      limit,
      totalPages:
        result.total === 0
          ? 0
          : Math.ceil(
              result.total / limit
            ),
    },
  };
}

export async function updateServiceRequestService(
  organizationId: string,
  serviceRequestId: string,
  payload: unknown
): Promise<ServiceRequest> {
  const parsed =
    updateServiceRequestSchema.safeParse(
      payload
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid service request update data.',
      parsed.error.issues
    );
  }

  const existing =
    await repository.findServiceRequestById(
      serviceRequestId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Service request '${serviceRequestId}' was not found in this organization.`
    );
  }

  const data =
    parsed.data;

  const facilityId =
    data.facilityId ??
    existing.facility_id;

  const patientId =
    data.patientId ??
    existing.patient_id;

  const encounterId =
    data.encounterId !== undefined
      ? data.encounterId
      : existing.encounter_id;

  if (
    !(await repository.facilityBelongsToOrganization(
      facilityId,
      organizationId
    ))
  ) {
    throw new NotFoundError(
      `Facility '${facilityId}' was not found in this organization.`
    );
  }

  if (
    !(await repository.patientBelongsToOrganization(
      patientId,
      organizationId
    ))
  ) {
    throw new NotFoundError(
      `Patient '${patientId}' was not found in this organization.`
    );
  }

  if (
    encounterId
  ) {
    if (
      !(await repository.encounterBelongsToOrganization(
        encounterId,
        organizationId
      ))
    ) {
      throw new NotFoundError(
        `Encounter '${encounterId}' was not found in this organization.`
      );
    }

    if (
      !(await repository.encounterMatchesPatient(
        encounterId,
        patientId,
        organizationId
      ))
    ) {
      throw new ValidationError(
        'The encounter does not belong to the selected patient.'
      );
    }
  }

  if (
    data.requestedDepartmentId
  ) {
    if (
      !(await repository.departmentBelongsToFacility(
        data.requestedDepartmentId,
        facilityId,
        organizationId
      ))
    ) {
      throw new NotFoundError(
        `Requested department '${data.requestedDepartmentId}' was not found in this facility.`
      );
    }
  }

  if (
    data.performerDepartmentId
  ) {
    if (
      !(await repository.departmentBelongsToFacility(
        data.performerDepartmentId,
        facilityId,
        organizationId
      ))
    ) {
      throw new NotFoundError(
        `Performer department '${data.performerDepartmentId}' was not found in this facility.`
      );
    }
  }

  if (
    data.requestedByStaffId
  ) {
    if (
      !(await repository.staffBelongsToOrganization(
        data.requestedByStaffId,
        organizationId
      ))
    ) {
      throw new NotFoundError(
        `Requested-by staff '${data.requestedByStaffId}' was not found in this organization.`
      );
    }
  }

  if (
    data.performerStaffId
  ) {
    if (
      !(await repository.staffBelongsToOrganization(
        data.performerStaffId,
        organizationId
      ))
    ) {
      throw new NotFoundError(
        `Performer staff '${data.performerStaffId}' was not found in this organization.`
      );
    }
  }

  const nextStatus =
    data.status ??
    existing.status;

  const normalizedData = {
    ...data,
  };

  if (
    nextStatus === 'completed' &&
    data.completedAt === undefined
  ) {
    normalizedData.completedAt =
      new Date().toISOString();
  }

  if (
    nextStatus === 'cancelled' &&
    data.cancelledAt === undefined
  ) {
    normalizedData.cancelledAt =
      new Date().toISOString();
  }

  if (
    nextStatus !== 'completed' &&
    data.status !== undefined &&
    nextStatus !== 'cancelled' &&
    data.completedAt === undefined
  ) {
    normalizedData.completedAt =
      null;
  }

  if (
    nextStatus !== 'cancelled' &&
    data.status !== undefined &&
    nextStatus !== 'completed' &&
    data.cancelledAt === undefined
  ) {
    normalizedData.cancelledAt =
      null;
  }

  const row =
    await repository.updateServiceRequest(
      serviceRequestId,
      organizationId,
      normalizedData
    );

  if (!row) {
    throw new NotFoundError(
      `Service request '${serviceRequestId}' was not found in this organization.`
    );
  }

  return mapServiceRequestRowToDomain(
    row
  );
}

export async function deleteServiceRequestService(
  organizationId: string,
  serviceRequestId: string
): Promise<ServiceRequest> {
  const existing =
    await repository.findServiceRequestById(
      serviceRequestId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Service request '${serviceRequestId}' was not found in this organization.`
    );
  }

  const row =
    await repository.deleteServiceRequest(
      serviceRequestId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Service request '${serviceRequestId}' was not found in this organization.`
    );
  }

  return mapServiceRequestRowToDomain(
    row
  );
}

export async function getServiceRequestScopeService(
  organizationId: string,
  serviceRequestId: string
) {
  return repository.findServiceRequestScope(
    serviceRequestId,
    organizationId
  );
}