import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createObservationSchema,
  updateObservationSchema,
  observationSearchSchema,
} from './observation.validation';

import {
  mapObservationRowToDomain,
} from './observation.mapper';

import * as repository
  from './observation.repository';

import type {
  Observation,
  ObservationListResult,
  CreateObservationDTO,
} from './observation.types';

export async function createObservationService(
  organizationId: string,
  payload: unknown
): Promise<Observation> {
  const validation =
    createObservationSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid observation data.',
      validation.error.issues
    );
  }

  const data: CreateObservationDTO =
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

  if (data.encounterId) {
    const encounterMatchesPatient =
      await repository.encounterBelongsToPatient(
        data.encounterId,
        data.patientId,
        organizationId
      );

    if (!encounterMatchesPatient) {
      throw new ValidationError(
        'The encounter does not belong to the selected patient.'
      );
    }
  }

  if (data.requestedServiceId) {
    const serviceRequestMatchesPatient =
      await repository.serviceRequestBelongsToPatient(
        data.requestedServiceId,
        data.patientId,
        organizationId
      );

    if (!serviceRequestMatchesPatient) {
      throw new ValidationError(
        'The requested service does not belong to the selected patient and organization.'
      );
    }
  }

  if (data.recordedBy) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        data.recordedBy,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Recording staff '${data.recordedBy}' was not found in this organization.`
      );
    }
  }

  const row =
    await repository.createObservation(
      data
    );

  return mapObservationRowToDomain(
    row
  );
}

export async function getObservationService(
  organizationId: string,
  observationId: string
): Promise<Observation> {
  if (!observationId) {
    throw new ValidationError(
      'Observation ID is required.'
    );
  }

  const row =
    await repository.findObservationById(
      observationId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Observation '${observationId}' was not found in this organization.`
    );
  }

  return mapObservationRowToDomain(
    row
  );
}

export async function searchObservationsService(
  organizationId: string,
  queryParams: unknown,
  routePatientId?: string
): Promise<ObservationListResult> {
  const validation =
    observationSearchSchema.safeParse(
      queryParams
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid observation search parameters.',
      validation.error.issues
    );
  }

  const {
    patientId,
    encounterId,
    requestedServiceId,
    codeSystem,
    code,
    name,
    category,
    status,
    recordedBy,
    observedFrom,
    observedTo,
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

  if (targetPatientId) {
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

  if (encounterId) {
    const encounterExists =
      await repository.encounterBelongsToPatient(
        encounterId,
        targetPatientId ??
          '__NO_PATIENT__',
        organizationId
      );

    if (
      targetPatientId &&
      !encounterExists
    ) {
      throw new ValidationError(
        'The encounter does not belong to the selected patient.'
      );
    }

    if (
      !targetPatientId
    ) {
      const exists =
        await repository.encounterBelongsToPatient(
          encounterId,
          '__NO_PATIENT__',
          organizationId
        );

      if (exists) {
        // No-op. Kept for consistent organization-scoped validation.
      }
    }
  }

  if (requestedServiceId) {
    if (!targetPatientId) {
      throw new ValidationError(
        'patientId is required when filtering by requestedServiceId.'
      );
    }

    const serviceRequestMatchesPatient =
      await repository.serviceRequestBelongsToPatient(
        requestedServiceId,
        targetPatientId,
        organizationId
      );

    if (!serviceRequestMatchesPatient) {
      throw new ValidationError(
        'The requested service does not belong to the selected patient and organization.'
      );
    }
  }

  if (recordedBy) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        recordedBy,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Recording staff '${recordedBy}' was not found in this organization.`
      );
    }
  }

  const offset =
    (page - 1) * limit;

  const result =
    await repository.searchObservations(
      organizationId,
      {
        patientId:
          targetPatientId,
        encounterId,
        requestedServiceId,
        codeSystem,
        code,
        name,
        category,
        status,
        recordedBy,
        observedFrom,
        observedTo,
        q,
        limit,
        offset,
      }
    );

  return {
    data:
      result.rows.map(
        mapObservationRowToDomain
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

export async function updateObservationService(
  organizationId: string,
  observationId: string,
  payload: unknown
): Promise<Observation> {
  if (!observationId) {
    throw new ValidationError(
      'Observation ID is required.'
    );
  }

  const validation =
    updateObservationSchema.safeParse(
      payload
    );

  if (!validation.success) {
    throw new ValidationError(
      'Invalid observation update data.',
      validation.error.issues
    );
  }

  const existing =
    await repository.findObservationById(
      observationId,
      organizationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Observation '${observationId}' was not found in this organization.`
    );
  }

  const data =
    validation.data;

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
        'The encounter does not belong to the observation patient.'
      );
    }
  }

  const targetRequestedServiceId =
    data.requestedServiceId !== undefined
      ? data.requestedServiceId
      : existing.requested_service_id;

  if (
    targetRequestedServiceId
  ) {
    const matches =
      await repository.serviceRequestBelongsToPatient(
        targetRequestedServiceId,
        existing.patient_id,
        organizationId
      );

    if (!matches) {
      throw new ValidationError(
        'The requested service does not belong to the observation patient and organization.'
      );
    }
  }

  const targetRecordedBy =
    data.recordedBy !== undefined
      ? data.recordedBy
      : existing.recorded_by;

  if (
    targetRecordedBy
  ) {
    const staffExists =
      await repository.staffBelongsToOrganization(
        targetRecordedBy,
        organizationId
      );

    if (!staffExists) {
      throw new NotFoundError(
        `Recording staff '${targetRecordedBy}' was not found in this organization.`
      );
    }
  }

  const row =
    await repository.updateObservation(
      observationId,
      organizationId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Observation '${observationId}' was not found in this organization.`
    );
  }

  return mapObservationRowToDomain(
    row
  );
}

export async function deleteObservationService(
  organizationId: string,
  observationId: string
): Promise<Observation> {
  if (!observationId) {
    throw new ValidationError(
      'Observation ID is required.'
    );
  }

  const row =
    await repository.deleteObservation(
      observationId,
      organizationId
    );

  if (!row) {
    throw new NotFoundError(
      `Observation '${observationId}' was not found in this organization.`
    );
  }

  return mapObservationRowToDomain(
    row
  );
}