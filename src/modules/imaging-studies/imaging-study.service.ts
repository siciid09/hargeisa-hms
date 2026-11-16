import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createImagingStudySchema,
  searchImagingStudiesSchema,
  updateImagingStudySchema,
} from './imaging-study.validation';

import {
  createImagingStudy,
  findImagingStudyById,
  imagingOrderBelongsToOrganization,
  imagingOrderBelongsToPatient,
  patientBelongsToOrganization,
  searchImagingStudies,
  updateImagingStudy,
} from './imaging-study.repository';

import {
  mapImagingStudyRowToDomain,
} from './imaging-study.mapper';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createImagingStudyService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createImagingStudySchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid imaging study data.',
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

  const orderValid =
    await imagingOrderBelongsToOrganization(
      data.imagingOrderId,
      organizationId
    );

  if (!orderValid) {
    throw new NotFoundError(
      'Imaging order was not found in this organization.'
    );
  }

  const orderPatientValid =
    await imagingOrderBelongsToPatient(
      data.imagingOrderId,
      data.patientId
    );

  if (!orderPatientValid) {
    throw new ValidationError(
      'The selected imaging order does not belong to the selected patient.'
    );
  }

  try {
    const row =
      await createImagingStudy(
        organizationId,
        data
      );

    return mapImagingStudyRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced imaging study records does not exist.'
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

export async function getImagingStudyService(
  organizationId: string,
  imagingStudyId: string
) {
  const row =
    await findImagingStudyById(
      organizationId,
      imagingStudyId
    );

  if (!row) {
    throw new NotFoundError(
      `Imaging study '${imagingStudyId}' was not found.`
    );
  }

  return mapImagingStudyRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchImagingStudiesService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchImagingStudiesSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid imaging study search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchImagingStudies(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapImagingStudyRowToDomain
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

export async function updateImagingStudyService(
  organizationId: string,
  imagingStudyId: string,
  input: unknown
) {
  const parsed =
    updateImagingStudySchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid imaging study update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findImagingStudyById(
      organizationId,
      imagingStudyId
    );

  if (!existing) {
    throw new NotFoundError(
      `Imaging study '${imagingStudyId}' was not found.`
    );
  }

  const data = parsed.data;

  const patientId =
    data.patientId ??
    existing.patient_id;

  const imagingOrderId =
    data.imagingOrderId ??
    existing.imaging_order_id;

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

  const orderValid =
    await imagingOrderBelongsToOrganization(
      imagingOrderId,
      organizationId
    );

  if (!orderValid) {
    throw new NotFoundError(
      'Imaging order was not found in this organization.'
    );
  }

  const orderPatientValid =
    await imagingOrderBelongsToPatient(
      imagingOrderId,
      patientId
    );

  if (!orderPatientValid) {
    throw new ValidationError(
      'The selected imaging order does not belong to the selected patient.'
    );
  }

  try {
    const row =
      await updateImagingStudy(
        organizationId,
        imagingStudyId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Imaging study '${imagingStudyId}' was not found.`
      );
    }

    return mapImagingStudyRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced imaging study records does not exist.'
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