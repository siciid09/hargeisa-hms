import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createSurgeryProcedureSchema,
  searchSurgeryProceduresSchema,
  updateSurgeryProcedureSchema,
} from './surgery-procedure.validation';

import {
  createSurgeryProcedure,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findSurgeryProcedureById,
  locationBelongsToOrganization,
  locationIsOperatingTheatre,
  patientBelongsToOrganization,
  searchSurgeryProcedures,
  //serviceRequestBelongsToPatientAndOrganization,
  staffBelongsToOrganization,
  surgeryServiceRequestBelongsToPatientAndOrganization,
  updateSurgeryProcedure,
} from './surgery-procedure.repository';

import {
  mapSurgeryProcedureRowToDomain,
} from './surgery-procedure.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createSurgeryProcedureService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createSurgeryProcedureSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid surgery procedure data.',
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

    const patientMatch =
      await encounterBelongsToPatient(
        data.encounterId,
        data.patientId
      );

    if (!patientMatch) {
      throw new ValidationError(
        'The selected encounter does not belong to the selected patient.'
      );
    }
  }

  if (
    data.serviceRequestId
  ) {
    const surgeryRequestValid =
      await surgeryServiceRequestBelongsToPatientAndOrganization(
        data.serviceRequestId,
        data.patientId,
        organizationId
      );

    if (!surgeryRequestValid) {
      throw new NotFoundError(
        'The service request was not found as a surgery request for this patient.'
      );
    }
  }

  if (
    data.performerStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        data.performerStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Performing staff member was not found in this organization.'
      );
    }
  }

  if (data.locationId) {
    const locationValid =
      await locationBelongsToOrganization(
        data.locationId,
        organizationId
      );

    if (!locationValid) {
      throw new NotFoundError(
        'Procedure location was not found in this organization.'
      );
    }

    const theatreValid =
      await locationIsOperatingTheatre(
        data.locationId
      );

    if (!theatreValid) {
      throw new ValidationError(
        'The procedure location must be an operating theatre.'
      );
    }
  }

  const row =
    await createSurgeryProcedure(
      organizationId,
      data
    );

  return mapSurgeryProcedureRowToDomain(
    row
  );
}

/**
 * ============================================================
 * GET
 * ============================================================
 */

export async function getSurgeryProcedureService(
  organizationId: string,
  surgeryProcedureId: string
) {
  const row =
    await findSurgeryProcedureById(
      organizationId,
      surgeryProcedureId
    );

  if (!row) {
    throw new NotFoundError(
      `Surgery procedure '${surgeryProcedureId}' was not found.`
    );
  }

  return mapSurgeryProcedureRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchSurgeryProceduresService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchSurgeryProceduresSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid surgery procedure search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchSurgeryProcedures(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapSurgeryProcedureRowToDomain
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

export async function updateSurgeryProcedureService(
  organizationId: string,
  surgeryProcedureId: string,
  input: unknown
) {
  const parsed =
    updateSurgeryProcedureSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid surgery procedure update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findSurgeryProcedureById(
      organizationId,
      surgeryProcedureId
    );

  if (!existing) {
    throw new NotFoundError(
      `Surgery procedure '${surgeryProcedureId}' was not found.`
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

  const serviceRequestId =
    data.serviceRequestId !==
    undefined
      ? data.serviceRequestId
      : existing.service_request_id;

  const performerStaffId =
    data.performerStaffId !==
    undefined
      ? data.performerStaffId
      : existing.performer_staff_id;

  const locationId =
    data.locationId !==
    undefined
      ? data.locationId
      : existing.location_id;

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

    const patientMatch =
      await encounterBelongsToPatient(
        encounterId,
        patientId
      );

    if (!patientMatch) {
      throw new ValidationError(
        'The selected encounter does not belong to the selected patient.'
      );
    }
  }

  if (
    serviceRequestId
  ) {
    const requestValid =
      await surgeryServiceRequestBelongsToPatientAndOrganization(
        serviceRequestId,
        patientId,
        organizationId
      );

    if (!requestValid) {
      throw new NotFoundError(
        'The selected service request is not a valid surgery request for this patient.'
      );
    }
  }

  if (
    performerStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        performerStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Performing staff member was not found in this organization.'
      );
    }
  }

  if (locationId) {
    const locationValid =
      await locationBelongsToOrganization(
        locationId,
        organizationId
      );

    if (!locationValid) {
      throw new NotFoundError(
        'Procedure location was not found in this organization.'
      );
    }

    const theatreValid =
      await locationIsOperatingTheatre(
        locationId
      );

    if (!theatreValid) {
      throw new ValidationError(
        'The procedure location must be an operating theatre.'
      );
    }
  }

  const finalStart =
    data.performedStart !==
    undefined
      ? data.performedStart
      : existing.performed_start;

  const finalEnd =
    data.performedEnd !==
    undefined
      ? data.performedEnd
      : existing.performed_end;

  if (
    finalStart &&
    finalEnd
  ) {
    const startMs =
      new Date(
        finalStart instanceof Date
          ? finalStart
          : finalStart
      ).getTime();

    const endMs =
      new Date(
        finalEnd instanceof Date
          ? finalEnd
          : finalEnd
      ).getTime();

    if (endMs < startMs) {
      throw new ValidationError(
        'performedEnd must not be earlier than performedStart.'
      );
    }
  }

  const finalStatus =
    data.status ??
    existing.status;

  if (
    finalStatus ===
      'completed' &&
    !finalEnd
  ) {
    throw new ValidationError(
      'performedEnd is required when status is completed.'
    );
  }

  const row =
    await updateSurgeryProcedure(
      organizationId,
      surgeryProcedureId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Surgery procedure '${surgeryProcedureId}' was not found.`
    );
  }

  return mapSurgeryProcedureRowToDomain(
    row
  );
}