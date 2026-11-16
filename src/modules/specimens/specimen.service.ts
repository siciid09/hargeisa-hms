import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createSpecimenSchema,
  searchSpecimensSchema,
  updateSpecimenSchema,
} from './specimen.validation';

import {
  createSpecimen,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findSpecimenById,
  labOrderBelongsToOrganization,
  labOrderBelongsToPatient,
  patientBelongsToOrganization,
  searchSpecimens,
  specimenHasDuplicateAccessionNumber,
  staffBelongsToOrganization,
  updateSpecimen,
} from './specimen.repository';

import {
  mapSpecimenRowToDomain,
} from './specimen.mapper';

export async function createSpecimenService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createSpecimenSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid specimen data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  if (data.status && data.status !== 'pending') {
    throw new ValidationError('A specimen must begin in pending status. Use the specimen workflow actions to advance it.');
  }
  if (data.collectedByStaffId || data.collectedAt || data.receivedByStaffId || data.receivedAt || data.rejectionReason) {
    throw new ValidationError('Collection, receipt, and rejection details must be recorded through the specimen workflow actions.');
  }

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

    const relationshipValid =
      await encounterBelongsToPatient(
        data.encounterId,
        data.patientId
      );

    if (!relationshipValid) {
      throw new ValidationError(
        'The selected encounter does not belong to the selected patient.'
      );
    }
  }

  if (data.labOrderId) {
    const labOrderValid =
      await labOrderBelongsToOrganization(
        data.labOrderId,
        organizationId
      );

    if (!labOrderValid) {
      throw new NotFoundError(
        'Laboratory order was not found in this organization.'
      );
    }

    const labOrderPatientValid =
      await labOrderBelongsToPatient(
        data.labOrderId,
        data.patientId
      );

    if (!labOrderPatientValid) {
      throw new ValidationError(
        'The selected laboratory order does not belong to the selected patient.'
      );
    }
  }

  if (data.collectedByStaffId) {
    const valid =
      await staffBelongsToOrganization(
        data.collectedByStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'The collecting staff member was not found in this organization.'
      );
    }
  }

  if (data.receivedByStaffId) {
    const valid =
      await staffBelongsToOrganization(
        data.receivedByStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'The receiving staff member was not found in this organization.'
      );
    }
  }

  if (data.accessionNumber) {
    const duplicate =
      await specimenHasDuplicateAccessionNumber(
        data.patientId,
        data.accessionNumber
      );

    if (duplicate) {
      throw new ConflictError(
        `Accession number '${data.accessionNumber}' is already in use for this patient.`
      );
    }
  }

  try {
    const row =
      await createSpecimen(
        data
      );

    return mapSpecimenRowToDomain(
      row
    );
  } catch (error) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced patient, encounter, laboratory order, or staff records does not exist.'
      );
    }

    throw error;
  }
}

export async function getSpecimenService(
  organizationId: string,
  specimenId: string
) {
  const row =
    await findSpecimenById(
      organizationId,
      specimenId
    );

  if (!row) {
    throw new NotFoundError(
      `Specimen '${specimenId}' was not found.`
    );
  }

  return mapSpecimenRowToDomain(
    row
  );
}

export async function searchSpecimensService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchSpecimensSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid specimen search parameters.',
      parsed.error.flatten()
    );
  }

  return searchSpecimens(
    organizationId,
    parsed.data
  );
}

export async function updateSpecimenService(
  organizationId: string,
  specimenId: string,
  input: unknown
) {
  const parsed =
    updateSpecimenSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid specimen update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findSpecimenById(
      organizationId,
      specimenId
    );

  if (!existing) {
    throw new NotFoundError(
      `Specimen '${specimenId}' was not found.`
    );
  }

  const data = parsed.data;

  if (data.collectedByStaffId !== undefined || data.collectedAt !== undefined || data.receivedByStaffId !== undefined || data.receivedAt !== undefined || data.rejectionReason !== undefined) {
    throw new ValidationError('Collection, receipt, and rejection details must be recorded through the specimen workflow actions.');
  }

  if (data.status !== undefined) throw new ValidationError('Change specimen status through the dedicated workflow action.');
  if (existing.status !== 'pending') throw new ConflictError('Only pending specimens can be edited.');

  const accessionNumber =
    data.accessionNumber !== undefined
      ? data.accessionNumber
      : existing.accession_number;

  try {
    const row =
      await updateSpecimen(
        organizationId,
        specimenId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Specimen '${specimenId}' was not found.`
      );
    }

    return mapSpecimenRowToDomain(
      row
    );
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error;
    }

    switch (error.message) {
      case 'PATIENT_NOT_FOUND':
        throw new NotFoundError(
          'Patient was not found in this organization.'
        );

      case 'ENCOUNTER_NOT_FOUND':
        throw new NotFoundError(
          'Encounter was not found in this organization.'
        );

      case 'ENCOUNTER_PATIENT_MISMATCH':
        throw new ValidationError(
          'The selected encounter does not belong to the selected patient.'
        );

      case 'LAB_ORDER_NOT_FOUND':
        throw new NotFoundError(
          'Laboratory order was not found in this organization.'
        );

      case 'LAB_ORDER_PATIENT_MISMATCH':
        throw new ValidationError(
          'The selected laboratory order does not belong to the selected patient.'
        );

      case 'COLLECTED_BY_STAFF_NOT_FOUND':
        throw new NotFoundError(
          'The collecting staff member was not found in this organization.'
        );

      case 'RECEIVED_BY_STAFF_NOT_FOUND':
        throw new NotFoundError(
          'The receiving staff member was not found in this organization.'
        );

      case 'DUPLICATE_ACCESSION_NUMBER':
        throw new ConflictError(
          `Accession number '${accessionNumber}' is already in use for this patient.`
        );

      default:
        throw error;
    }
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
