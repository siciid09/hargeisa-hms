import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createImagingReportSchema,
  searchImagingReportsSchema,
  updateImagingReportSchema,
} from './imaging-report.validation';

import {
  createImagingReport,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findImagingReportById,
  imagingOrderBelongsToEncounter,
  imagingOrderBelongsToOrganization,
  imagingOrderBelongsToPatient,
  patientBelongsToOrganization,
  searchImagingReports,
  staffBelongsToOrganization,
  updateImagingReport,
} from './imaging-report.repository';

import {
  mapImagingReportRowToDomain,
} from './imaging-report.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createImagingReportService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createImagingReportSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid imaging report data.',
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

  const imagingOrderValid =
    await imagingOrderBelongsToOrganization(
      data.imagingOrderId,
      organizationId
    );

  if (!imagingOrderValid) {
    throw new NotFoundError(
      'Imaging order was not found in this organization.'
    );
  }

  const imagingOrderPatientValid =
    await imagingOrderBelongsToPatient(
      data.imagingOrderId,
      data.patientId
    );

  if (!imagingOrderPatientValid) {
    throw new ValidationError(
      'The selected imaging order does not belong to the selected patient.'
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

    const orderEncounterValid =
      await imagingOrderBelongsToEncounter(
        data.imagingOrderId,
        data.encounterId
      );

    if (!orderEncounterValid) {
      throw new ValidationError(
        'The selected imaging order does not belong to the selected encounter.'
      );
    }
  }

  if (data.radiologistStaffId) {
    const staffValid =
      await staffBelongsToOrganization(
        data.radiologistStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Radiologist staff member was not found in this organization.'
      );
    }
  }

  try {
    const row =
      await createImagingReport(
        organizationId,
        data
      );

    return mapImagingReportRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced imaging report records does not exist.'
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

export async function getImagingReportService(
  organizationId: string,
  imagingReportId: string
) {
  const row =
    await findImagingReportById(
      organizationId,
      imagingReportId
    );

  if (!row) {
    throw new NotFoundError(
      `Imaging report '${imagingReportId}' was not found.`
    );
  }

  return mapImagingReportRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchImagingReportsService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchImagingReportsSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid imaging report search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchImagingReports(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapImagingReportRowToDomain
    ),
    total: result.total,
    limit: result.limit,
    offset: result.offset,
  };
}

/**
 * ============================================================
 * UPDATE / VERIFY
 * ============================================================
 */

export async function updateImagingReportService(
  organizationId: string,
  imagingReportId: string,
  input: unknown
) {
  const parsed =
    updateImagingReportSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid imaging report update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findImagingReportById(
      organizationId,
      imagingReportId
    );

  if (!existing) {
    throw new NotFoundError(
      `Imaging report '${imagingReportId}' was not found.`
    );
  }

  const data = parsed.data;

  const patientId =
    data.patientId ??
    existing.patient_id;

  const imagingOrderId =
    data.imagingOrderId ??
    existing.imaging_order_id;

  const encounterId =
    data.encounterId !== undefined
      ? data.encounterId
      : existing.encounter_id;

  const radiologistStaffId =
    data.radiologistStaffId !==
    undefined
      ? data.radiologistStaffId
      : existing.radiologist_staff_id;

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

  const imagingOrderValid =
    await imagingOrderBelongsToOrganization(
      imagingOrderId,
      organizationId
    );

  if (!imagingOrderValid) {
    throw new NotFoundError(
      'Imaging order was not found in this organization.'
    );
  }

  const imagingOrderPatientValid =
    await imagingOrderBelongsToPatient(
      imagingOrderId,
      patientId
    );

  if (!imagingOrderPatientValid) {
    throw new ValidationError(
      'The selected imaging order does not belong to the selected patient.'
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

    const orderEncounterValid =
      await imagingOrderBelongsToEncounter(
        imagingOrderId,
        encounterId
      );

    if (!orderEncounterValid) {
      throw new ValidationError(
        'The selected imaging order does not belong to the selected encounter.'
      );
    }
  }

  if (radiologistStaffId) {
    const staffValid =
      await staffBelongsToOrganization(
        radiologistStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Radiologist staff member was not found in this organization.'
      );
    }
  }

  try {
    const row =
      await updateImagingReport(
        organizationId,
        imagingReportId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Imaging report '${imagingReportId}' was not found.`
      );
    }

    return mapImagingReportRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced imaging report records does not exist.'
      );
    }

    throw error;
  }
}

/**
 * Explicit helper for final verification.
 *
 * This uses the same UPDATE pathway and does not invent
 * additional database columns.
 */

export async function verifyImagingReportService(
  organizationId: string,
  imagingReportId: string,
  verifiedAt: string
) {
  return updateImagingReportService(
    organizationId,
    imagingReportId,
    {
      status: 'verified',
      verifiedAt,
    }
  );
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
