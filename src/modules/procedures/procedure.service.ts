import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createProcedureSchema,
  updateProcedureSchema,
  procedureSearchSchema,
} from './procedure.validation';

import {
  mapProcedureRowToDomain,
} from './procedure.mapper';

import * as repository
  from './procedure.repository';

import type {
  Procedure,
  ProcedureListResult,
  CreateProcedureDTO,
} from './procedure.types';

export async function createProcedureService(
  organizationId: string,
  payload: unknown
): Promise<Procedure> {
  const validation =
    createProcedureSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid procedure data.',
      validation.error.issues
    );
  }

  const data: CreateProcedureDTO =
    validation.data;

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
    const encounterMatchesPatient =
      await repository.encounterBelongsToPatient(
        data.encounterId,
        data.patientId,
        organizationId
      );

    if (
      !encounterMatchesPatient
    ) {
      throw new ValidationError(
        'The encounter does not belong to the selected patient.'
      );
    }
  }

  if (
    data.serviceRequestId
  ) {
    const requestMatchesPatient =
      await repository.serviceRequestBelongsToPatient(
        data.serviceRequestId,
        data.patientId,
        organizationId
      );

    if (
      !requestMatchesPatient
    ) {
      throw new ValidationError(
        'The service request does not belong to the selected patient and organization.'
      );
    }
  }

  if (
    data.performerStaffId
  ) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        data.performerStaffId,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Performer staff '${data.performerStaffId}' was not found in this organization.`
      );
    }
  }

  if (
    data.locationId
  ) {
    const locationExists =
      await repository.locationBelongsToOrganization(
        data.locationId,
        organizationId
      );

    if (!locationExists) {
      throw new NotFoundError(
        `Location '${data.locationId}' was not found in this organization.`
      );
    }
  }

  const row =
    await repository.createProcedure(
      data
    );

  return mapProcedureRowToDomain(
    row
  );
}

export async function getProcedureService(
  organizationId: string,
  procedureId: string
): Promise<Procedure> {
  if (!procedureId) {
    throw new ValidationError(
      'Procedure ID is required.'
    );
  }

  const row =
    await repository.findProcedureById(
      procedureId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Procedure '${procedureId}' was not found in this organization.`
    );
  }

  return mapProcedureRowToDomain(
    row
  );
}

export async function searchProceduresService(
  organizationId: string,
  queryParams: unknown,
  routePatientId?: string
): Promise<ProcedureListResult> {
  const validation =
    procedureSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid procedure search parameters.',
      validation.error.issues
    );
  }

  const {
    patientId,
    encounterId,
    serviceRequestId,
    codeSystem,
    code,
    name,
    status,
    performerStaffId,
    locationId,
    performedFrom,
    performedTo,
    q,
    page,
    limit,
  } = validation.data;

  if (
    routePatientId &&
    patientId &&
    routePatientId !== patientId
  ) {
    throw new ValidationError(
      'Patient ID in the query does not match the route patient ID.'
    );
  }

  const targetPatientId =
    routePatientId ??
    patientId;

  if (
    targetPatientId
  ) {
    const patientExists =
      await repository.patientBelongsToOrganization(
        targetPatientId,
        organizationId
      );

    if (!patientExists) {
      throw new NotFoundError(
        `Patient '${targetPatientId}' was not found in this organization.`
      );
    }
  }

  if (
    encounterId
  ) {
    if (!targetPatientId) {
      throw new ValidationError(
        'patientId is required when filtering by encounterId.'
      );
    }

    const encounterMatchesPatient =
      await repository.encounterBelongsToPatient(
        encounterId,
        targetPatientId,
        organizationId
      );

    if (
      !encounterMatchesPatient
    ) {
      throw new ValidationError(
        'The encounter does not belong to the selected patient.'
      );
    }
  }

  if (
    serviceRequestId
  ) {
    if (!targetPatientId) {
      throw new ValidationError(
        'patientId is required when filtering by serviceRequestId.'
      );
    }

    const requestMatchesPatient =
      await repository.serviceRequestBelongsToPatient(
        serviceRequestId,
        targetPatientId,
        organizationId
      );

    if (
      !requestMatchesPatient
    ) {
      throw new ValidationError(
        'The service request does not belong to the selected patient and organization.'
      );
    }
  }

  if (
    performerStaffId
  ) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        performerStaffId,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Performer staff '${performerStaffId}' was not found in this organization.`
      );
    }
  }

  if (
    locationId
  ) {
    const locationExists =
      await repository.locationBelongsToOrganization(
        locationId,
        organizationId
      );

    if (!locationExists) {
      throw new NotFoundError(
        `Location '${locationId}' was not found in this organization.`
      );
    }
  }

  const offset =
    (page - 1) * limit;

  const result =
    await repository.searchProcedures(
      organizationId,
      {
        patientId:
          targetPatientId,
        encounterId,
        serviceRequestId,
        codeSystem,
        code,
        name,
        status,
        performerStaffId,
        locationId,
        performedFrom,
        performedTo,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapProcedureRowToDomain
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
              result.total / limit
            ),
    },
  };
}

export async function updateProcedureService(
  organizationId: string,
  procedureId: string,
  payload: unknown
): Promise<Procedure> {
  if (!procedureId) {
    throw new ValidationError(
      'Procedure ID is required.'
    );
  }

  const validation =
    updateProcedureSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid procedure update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findProcedureById(
      procedureId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Procedure '${procedureId}' was not found in this organization.`
    );
  }

  const data =
    validation.data;

  if (
    data.status !== undefined &&
    data.status !== existing.status
  ) {
    throw new ValidationError(
      'Use POST /api/v1/procedures/{id}/actions/{start|complete|cancel|mark_error} to change a procedure status.'
    );
  }

  const targetEncounterId =
    data.encounterId !== undefined
      ? data.encounterId
      : existing.encounter_id;

  if (
    targetEncounterId
  ) {
    const matches =
      await repository.encounterBelongsToPatient(
        targetEncounterId,
        existing.patient_id,
        organizationId
      );

    if (!matches) {
      throw new ValidationError(
        'The encounter does not belong to the procedure patient.'
      );
    }
  }

  const targetServiceRequestId =
    data.serviceRequestId !==
    undefined
      ? data.serviceRequestId
      : existing.service_request_id;

  if (
    targetServiceRequestId
  ) {
    const matches =
      await repository.serviceRequestBelongsToPatient(
        targetServiceRequestId,
        existing.patient_id,
        organizationId
      );

    if (!matches) {
      throw new ValidationError(
        'The service request does not belong to the procedure patient and organization.'
      );
    }
  }

  const targetPerformer =
    data.performerStaffId !==
    undefined
      ? data.performerStaffId
      : existing.performer_staff_id;

  if (
    targetPerformer
  ) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        targetPerformer,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Performer staff '${targetPerformer}' was not found in this organization.`
      );
    }
  }

  const targetLocation =
    data.locationId !==
    undefined
      ? data.locationId
      : existing.location_id;

  if (
    targetLocation
  ) {
    const locationExists =
      await repository.locationBelongsToOrganization(
        targetLocation,
        organizationId
      );

    if (!locationExists) {
      throw new NotFoundError(
        `Location '${targetLocation}' was not found in this organization.`
      );
    }
  }

  const finalStart =
    data.performedStart !==
    undefined
      ? data.performedStart
      : existing.performed_start instanceof Date
        ? existing.performed_start.toISOString()
        : existing.performed_start;

  const finalEnd =
    data.performedEnd !==
    undefined
      ? data.performedEnd
      : existing.performed_end instanceof Date
        ? existing.performed_end.toISOString()
        : existing.performed_end;

  if (
    finalStart &&
    finalEnd &&
    finalStart > finalEnd
  ) {
    throw new ValidationError(
      'performedStart must be earlier than or equal to performedEnd.'
    );
  }

  const row =
    await repository.updateProcedure(
      procedureId,
      organizationId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Procedure '${procedureId}' was not found in this organization.`
    );
  }

  return mapProcedureRowToDomain(
    row
  );
}

export async function deleteProcedureService(
  organizationId: string,
  procedureId: string
): Promise<Procedure> {
  if (!procedureId) {
    throw new ValidationError(
      'Procedure ID is required.'
    );
  }

  const row =
    await repository.deleteProcedure(
      procedureId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Procedure '${procedureId}' was not found in this organization.`
    );
  }

  return mapProcedureRowToDomain(
    row
  );
}