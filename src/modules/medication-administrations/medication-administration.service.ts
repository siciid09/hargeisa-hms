import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createMedicationAdministrationSchema,
  searchMedicationAdministrationsSchema,
  updateMedicationAdministrationSchema,
} from './medication-administration.validation';

import {
  createMedicationAdministration,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findMedicationAdministrationById,
  medicationBelongsToOrganization,
  medicationIsActive,
  medicationRequestBelongsToOrganization,
  medicationRequestMatchesPatientAndMedication,
  patientBelongsToOrganization,
  searchMedicationAdministrations,
  staffBelongsToOrganization,
  updateMedicationAdministration,
} from './medication-administration.repository';

import {
  mapMedicationAdministrationRowToDomain,
} from './medication-administration.mapper';

const NOT_GIVEN_STATUSES = [
  'not_given',
  'held',
  'refused',
  'cancelled',
] as const;

const ADMINISTERED_STATUSES = [
  'completed',
  'partial',
] as const;

function requiresNotGivenReason(
  status: string
): boolean {
  return (
    NOT_GIVEN_STATUSES.includes(
      status as
        (typeof NOT_GIVEN_STATUSES)[number]
    )
  );
}

function requiresDose(
  status: string
): boolean {
  return (
    ADMINISTERED_STATUSES.includes(
      status as
        (typeof ADMINISTERED_STATUSES)[number]
    )
  );
}

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createMedicationAdministrationService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createMedicationAdministrationSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid medication administration data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  const finalStatus =
    data.status ?? 'completed';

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

  const medicationValid =
    await medicationBelongsToOrganization(
      data.medicationId,
      organizationId
    );

  if (!medicationValid) {
    throw new NotFoundError(
      'Medication was not found in this organization.'
    );
  }

  const medicationActive =
    await medicationIsActive(
      data.medicationId,
      organizationId
    );

  if (!medicationActive) {
    throw new ConflictError(
      'The selected medication is inactive and cannot be administered.'
    );
  }

  if (
    requiresDose(finalStatus) &&
    (
      data.doseQuantity ===
        null ||
      data.doseQuantity ===
        undefined
    )
  ) {
    throw new ValidationError(
      'doseQuantity is required when medication is administered.'
    );
  }

  if (
    requiresNotGivenReason(
      finalStatus
    ) &&
    !data.notGivenReason
  ) {
    throw new ValidationError(
      'notGivenReason is required for this administration status.'
    );
  }

  if (
    !requiresNotGivenReason(
      finalStatus
    ) &&
    data.notGivenReason
  ) {
    throw new ValidationError(
      'notGivenReason can only be provided when medication was not fully administered.'
    );
  }

  if (
    data.administeredByStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        data.administeredByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Administering staff member was not found in this organization.'
      );
    }
  }

  if (
    data.medicationRequestId
  ) {
    const requestValid =
      await medicationRequestBelongsToOrganization(
        data.medicationRequestId,
        organizationId
      );

    if (!requestValid) {
      throw new NotFoundError(
        'Medication request was not found in this organization.'
      );
    }

    const requestMatches =
      await medicationRequestMatchesPatientAndMedication(
        data.medicationRequestId,
        data.patientId,
        data.medicationId
      );

    if (!requestMatches) {
      throw new ValidationError(
        'The medication request does not match the selected patient and medication.'
      );
    }
  }

  try {
    const row =
      await createMedicationAdministration(
        organizationId,
        data
      );

    return mapMedicationAdministrationRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced medication administration records does not exist.'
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

export async function getMedicationAdministrationService(
  organizationId: string,
  medicationAdministrationId: string
) {
  const row =
    await findMedicationAdministrationById(
      organizationId,
      medicationAdministrationId
    );

  if (!row) {
    throw new NotFoundError(
      `Medication administration '${medicationAdministrationId}' was not found.`
    );
  }

  return mapMedicationAdministrationRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH
 * ============================================================
 */

export async function searchMedicationAdministrationsService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchMedicationAdministrationsSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid medication administration search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchMedicationAdministrations(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapMedicationAdministrationRowToDomain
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

export async function updateMedicationAdministrationService(
  organizationId: string,
  medicationAdministrationId: string,
  input: unknown
) {
  const parsed =
    updateMedicationAdministrationSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid medication administration update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findMedicationAdministrationById(
      organizationId,
      medicationAdministrationId
    );

  if (!existing) {
    throw new NotFoundError(
      `Medication administration '${medicationAdministrationId}' was not found.`
    );
  }

  const data = parsed.data;

  const patientId =
    data.patientId ??
    existing.patient_id;

  const encounterId =
    data.encounterId ??
    existing.encounter_id;

  const medicationId =
    data.medicationId ??
    existing.medication_id;

  const medicationRequestId =
    data.medicationRequestId !==
    undefined
      ? data.medicationRequestId
      : existing.medication_request_id;

  const administeredByStaffId =
    data.administeredByStaffId !==
    undefined
      ? data.administeredByStaffId
      : existing.administered_by_staff_id;

  const status =
    data.status ??
    existing.status;

  const doseQuantity =
    data.doseQuantity !==
    undefined
      ? data.doseQuantity
      : existing.dose_quantity;

  const notGivenReason =
    data.notGivenReason !==
    undefined
      ? data.notGivenReason
      : existing.not_given_reason;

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

  const medicationValid =
    await medicationBelongsToOrganization(
      medicationId,
      organizationId
    );

  if (!medicationValid) {
    throw new NotFoundError(
      'Medication was not found in this organization.'
    );
  }

  const medicationActive =
    await medicationIsActive(
      medicationId,
      organizationId
    );

  if (!medicationActive) {
    throw new ConflictError(
      'The selected medication is inactive and cannot be administered.'
    );
  }

  if (
    requiresDose(status) &&
    (
      doseQuantity ===
        null ||
      doseQuantity ===
        undefined
    )
  ) {
    throw new ValidationError(
      'doseQuantity is required when medication is administered.'
    );
  }

  if (
    requiresNotGivenReason(
      status
    ) &&
    !notGivenReason
  ) {
    throw new ValidationError(
      'notGivenReason is required for this administration status.'
    );
  }

  if (
    !requiresNotGivenReason(
      status
    ) &&
    notGivenReason
  ) {
    throw new ValidationError(
      'notGivenReason can only be provided when medication was not fully administered.'
    );
  }

  if (
    administeredByStaffId
  ) {
    const staffValid =
      await staffBelongsToOrganization(
        administeredByStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Administering staff member was not found in this organization.'
      );
    }
  }

  if (
    medicationRequestId
  ) {
    const requestValid =
      await medicationRequestBelongsToOrganization(
        medicationRequestId,
        organizationId
      );

    if (!requestValid) {
      throw new NotFoundError(
        'Medication request was not found in this organization.'
      );
    }

    const requestMatches =
      await medicationRequestMatchesPatientAndMedication(
        medicationRequestId,
        patientId,
        medicationId
      );

    if (!requestMatches) {
      throw new ValidationError(
        'The medication request does not match the selected patient and medication.'
      );
    }
  }

  try {
    const row =
      await updateMedicationAdministration(
        organizationId,
        medicationAdministrationId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Medication administration '${medicationAdministrationId}' was not found.`
      );
    }

    return mapMedicationAdministrationRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced medication administration records does not exist.'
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