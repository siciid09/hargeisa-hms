import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createNewbornSchema,
  searchNewbornSchema,
  updateNewbornSchema,
} from './newborn.validation';

import {
  antenatalBelongsToPatientAndOrganization,
  createNewborn,
  deliveryBelongsToPatientAndOrganization,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findNewbornById,
  findNewbornByNumber,
  laborBelongsToPatientAndOrganization,
  patientBelongsToOrganization,
  searchNewborns,
  staffBelongsToOrganization,
  updateNewborn,
} from './newborn.repository';

import {
  mapNewbornRowToDomain,
} from './newborn.mapper';

/**
 * ============================================================
 * CREATE NEWBORN
 * ============================================================
 */
export async function createNewbornService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createNewbornSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid newborn data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  // ----------------------------------------------------------
  // Mother must belong to organization
  // ----------------------------------------------------------

  const motherValid =
    await patientBelongsToOrganization(
      data.motherPatientId,
      organizationId
    );

  if (!motherValid) {
    throw new NotFoundError(
      'Mother patient was not found in this organization.'
    );
  }

  // ----------------------------------------------------------
  // Optional newborn patient
  // ----------------------------------------------------------

  if (data.newbornPatientId) {
    const newbornPatientValid =
      await patientBelongsToOrganization(
        data.newbornPatientId,
        organizationId
      );

    if (!newbornPatientValid) {
      throw new NotFoundError(
        'Newborn patient was not found in this organization.'
      );
    }
  }

  // ----------------------------------------------------------
  // Encounter
  // ----------------------------------------------------------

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
        data.motherPatientId
      );

    if (!patientMatch) {
      throw new ValidationError(
        'The selected encounter does not belong to the mother patient.'
      );
    }
  }

  // ----------------------------------------------------------
  // Antenatal relationship
  // ----------------------------------------------------------

  if (data.antenatalId) {
    const valid =
      await antenatalBelongsToPatientAndOrganization(
        data.antenatalId,
        data.motherPatientId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'The selected antenatal record was not found for this mother.'
      );
    }
  }

  // ----------------------------------------------------------
  // Labor relationship
  // ----------------------------------------------------------

  if (data.laborId) {
    const valid =
      await laborBelongsToPatientAndOrganization(
        data.laborId,
        data.motherPatientId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'The selected labor record was not found for this mother.'
      );
    }
  }

  // ----------------------------------------------------------
  // Delivery relationship
  // ----------------------------------------------------------

  if (data.deliveryId) {
    const valid =
      await deliveryBelongsToPatientAndOrganization(
        data.deliveryId,
        data.motherPatientId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'The selected delivery record was not found for this mother.'
      );
    }
  }

  // ----------------------------------------------------------
  // Attending staff
  // ----------------------------------------------------------

  if (data.attendingStaffId) {
    const valid =
      await staffBelongsToOrganization(
        data.attendingStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Attending staff member was not found in this organization.'
      );
    }
  }

  // ----------------------------------------------------------
  // Pediatric staff
  // ----------------------------------------------------------

  if (data.pediatricStaffId) {
    const valid =
      await staffBelongsToOrganization(
        data.pediatricStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Pediatric staff member was not found in this organization.'
      );
    }
  }

  // ----------------------------------------------------------
  // Duplicate newborn number
  // ----------------------------------------------------------

  const duplicate =
    await findNewbornByNumber(
      data.newbornNumber
    );

  if (duplicate) {
    throw new ConflictError(
      `Newborn number '${data.newbornNumber}' already exists.`
    );
  }

  try {
    const row =
      await createNewborn(
        organizationId,
        data
      );

    return mapNewbornRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgresError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Newborn number '${data.newbornNumber}' already exists.`
      );
    }

    throw error;
  }
}

/**
 * ============================================================
 * GET NEWBORN
 * ============================================================
 */
export async function getNewbornService(
  organizationId: string,
  newbornId: string
) {
  const row =
    await findNewbornById(
      organizationId,
      newbornId
    );

  if (!row) {
    throw new NotFoundError(
      `Newborn '${newbornId}' was not found.`
    );
  }

  return mapNewbornRowToDomain(
    row
  );
}

/**
 * ============================================================
 * SEARCH NEWBORNS
 * ============================================================
 */
export async function searchNewbornService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchNewbornSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid newborn search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchNewborns(
      organizationId,
      parsed.data
    );

  return {
    items:
      result.items.map(
        mapNewbornRowToDomain
      ),

    total:
      result.total,

    limit:
      result.limit,

    offset:
      result.offset,
  };
}

/**
 * ============================================================
 * UPDATE NEWBORN
 * ============================================================
 */
export async function updateNewbornService(
  organizationId: string,
  newbornId: string,
  input: unknown
) {
  const parsed =
    updateNewbornSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid newborn update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findNewbornById(
      organizationId,
      newbornId
    );

  if (!existing) {
    throw new NotFoundError(
      `Newborn '${newbornId}' was not found.`
    );
  }

  const data = parsed.data;

  // ----------------------------------------------------------
  // Resolve final relationship values
  //
  // IMPORTANT:
  // newborn_records has:
  //   labor_id
  //   delivery_id
  //
  // It does NOT have:
  //   antenatal_id
  // ----------------------------------------------------------

  const motherPatientId =
    data.motherPatientId ??
    existing.mother_patient_id;

  const encounterId =
    data.encounterId !== undefined
      ? data.encounterId
      : existing.encounter_id;

  const laborId =
    data.laborId !== undefined
      ? data.laborId
      : existing.labor_id;

  const deliveryId =
    data.deliveryId !== undefined
      ? data.deliveryId
      : existing.delivery_id;

  const attendingStaffId =
    data.attendingStaffId !== undefined
      ? data.attendingStaffId
      : existing.attending_staff_id;

  const pediatricStaffId =
    data.pediatricStaffId !== undefined
      ? data.pediatricStaffId
      : existing.pediatric_staff_id;

  // ----------------------------------------------------------
  // Mother
  // ----------------------------------------------------------

  const patientValid =
    await patientBelongsToOrganization(
      motherPatientId,
      organizationId
    );

  if (!patientValid) {
    throw new NotFoundError(
      'Mother patient was not found in this organization.'
    );
  }

  // ----------------------------------------------------------
  // Newborn patient
  // ----------------------------------------------------------

  if (data.newbornPatientId) {
    const valid =
      await patientBelongsToOrganization(
        data.newbornPatientId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Newborn patient was not found in this organization.'
      );
    }
  }

  // ----------------------------------------------------------
  // Encounter
  // ----------------------------------------------------------

  if (encounterId) {
    const valid =
      await encounterBelongsToOrganization(
        encounterId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Encounter was not found in this organization.'
      );
    }

    const patientMatch =
      await encounterBelongsToPatient(
        encounterId,
        motherPatientId
      );

    if (!patientMatch) {
      throw new ValidationError(
        'The selected encounter does not belong to the mother patient.'
      );
    }
  }

  // ----------------------------------------------------------
  // Labor
  // ----------------------------------------------------------

  if (laborId) {
    const valid =
      await laborBelongsToPatientAndOrganization(
        laborId,
        motherPatientId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'The selected labor record was not found for this mother.'
      );
    }
  }

  // ----------------------------------------------------------
  // Delivery
  // ----------------------------------------------------------

  if (deliveryId) {
    const valid =
      await deliveryBelongsToPatientAndOrganization(
        deliveryId,
        motherPatientId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'The selected delivery record was not found for this mother.'
      );
    }
  }

  // ----------------------------------------------------------
  // Attending staff
  // ----------------------------------------------------------

  if (attendingStaffId) {
    const valid =
      await staffBelongsToOrganization(
        attendingStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Attending staff member was not found in this organization.'
      );
    }
  }

  // ----------------------------------------------------------
  // Pediatric staff
  // ----------------------------------------------------------

  if (pediatricStaffId) {
    const valid =
      await staffBelongsToOrganization(
        pediatricStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Pediatric staff member was not found in this organization.'
      );
    }
  }

  // ----------------------------------------------------------
  // Newborn number uniqueness
  // ----------------------------------------------------------

  if (
    data.newbornNumber &&
    data.newbornNumber !==
      existing.newborn_number
  ) {
    const duplicate =
      await findNewbornByNumber(
        data.newbornNumber
      );

    if (
      duplicate &&
      duplicate.id !==
        newbornId
    ) {
      throw new ConflictError(
        `Newborn number '${data.newbornNumber}' already exists.`
      );
    }
  }

  // ----------------------------------------------------------
  // Birth / discharge validation
  // ----------------------------------------------------------

  const finalBirthAt =
    data.birthAt ??
    new Date(
      existing.birth_at
    ).toISOString();

  const finalDischargeAt =
    data.dischargeAt !== undefined
      ? data.dischargeAt
      : existing.discharge_at;

  if (finalDischargeAt) {
    const birth =
      new Date(
        finalBirthAt
      ).getTime();

    const discharge =
      new Date(
        finalDischargeAt instanceof Date
          ? finalDischargeAt
          : finalDischargeAt
      ).getTime();

    if (
      discharge <
      birth
    ) {
      throw new ValidationError(
        'dischargeAt cannot be earlier than birthAt.'
      );
    }
  }

  // ----------------------------------------------------------
  // Resuscitation validation
  // ----------------------------------------------------------

  const finalResuscitationRequired =
    data.resuscitationRequired ??
    existing.resuscitation_required;

  const finalResuscitationSummary =
    data.resuscitationSummary !==
      undefined
      ? data.resuscitationSummary
      : existing.resuscitation_summary;

  if (
    finalResuscitationRequired &&
    !finalResuscitationSummary
  ) {
    throw new ValidationError(
      'resuscitationSummary is required when resuscitationRequired is true.'
    );
  }

  // ----------------------------------------------------------
  // NICU validation
  // ----------------------------------------------------------

  const finalNicuRequired =
    data.nicuRequired ??
    existing.nicu_required;

  const finalNicuReason =
    data.nicuReason !==
      undefined
      ? data.nicuReason
      : existing.nicu_reason;

  if (
    finalNicuRequired &&
    !finalNicuReason
  ) {
    throw new ValidationError(
      'nicuReason is required when nicuRequired is true.'
    );
  }

  // ----------------------------------------------------------
  // Update
  // ----------------------------------------------------------

  const row =
    await updateNewborn(
      organizationId,
      newbornId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Newborn '${newbornId}' was not found.`
    );
  }

  return mapNewbornRowToDomain(
    row
  );
}

/**
 * ============================================================
 * POSTGRES ERROR TYPE GUARD
 * ============================================================
 */
function isPostgresError(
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