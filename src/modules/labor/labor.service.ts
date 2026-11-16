import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createLaborSchema,
  searchLaborSchema,
  updateLaborSchema,
} from './labor.validation';

import {
  antenatalBelongsToPatientAndOrganization,
  createLabor,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findLaborById,
  findLaborByNumber,
  patientBelongsToOrganization,
  searchLabor,
  staffBelongsToOrganization,
  updateLabor,
} from './labor.repository';

import {
  mapLaborRowToDomain,
} from './labor.mapper';

export async function createLaborService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createLaborSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid labor data.',
      parsed.error.flatten()
    );
  }

  const data =
    parsed.data;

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

    const encounterPatient =
      await encounterBelongsToPatient(
        data.encounterId,
        data.patientId
      );

    if (!encounterPatient) {
      throw new ValidationError(
        'The selected encounter does not belong to the selected patient.'
      );
    }
  }

  if (data.antenatalId) {
    const antenatalValid =
      await antenatalBelongsToPatientAndOrganization(
        data.antenatalId,
        data.patientId,
        organizationId
      );

    if (!antenatalValid) {
      throw new NotFoundError(
        'The selected antenatal record was not found for this patient.'
      );
    }
  }

  if (data.attendingStaffId) {
    const staffValid =
      await staffBelongsToOrganization(
        data.attendingStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Attending staff member was not found in this organization.'
      );
    }
  }

  const duplicate =
    await findLaborByNumber(
      data.laborNumber
    );

  if (duplicate) {
    throw new ConflictError(
      `Labor number '${data.laborNumber}' already exists.`
    );
  }

  try {
    const row =
      await createLabor(
        organizationId,
        data
      );

    return mapLaborRowToDomain(
      row
    );
  } catch (
    error: unknown
  ) {
    if (
      isPostgresError(error) &&
      error.code ===
        '23505'
    ) {
      throw new ConflictError(
        `Labor number '${data.laborNumber}' already exists.`
      );
    }

    throw error;
  }
}

export async function getLaborService(
  organizationId: string,
  laborId: string
) {
  const row =
    await findLaborById(
      organizationId,
      laborId
    );

  if (!row) {
    throw new NotFoundError(
      `Labor record '${laborId}' was not found.`
    );
  }

  return mapLaborRowToDomain(
    row
  );
}

export async function searchLaborService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchLaborSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid labor search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchLabor(
      organizationId,
      parsed.data
    );

  return {
    items:
      result.items.map(
        mapLaborRowToDomain
      ),
    total:
      result.total,
    limit:
      result.limit,
    offset:
      result.offset,
  };
}

export async function updateLaborService(
  organizationId: string,
  laborId: string,
  input: unknown
) {
  const parsed =
    updateLaborSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid labor update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findLaborById(
      organizationId,
      laborId
    );

  if (!existing) {
    throw new NotFoundError(
      `Labor record '${laborId}' was not found.`
    );
  }

  const data =
    parsed.data;

  const patientId =
    data.patientId ??
    existing.patient_id;

  const encounterId =
    data.encounterId !==
      undefined
      ? data.encounterId
      : existing.encounter_id;

  const antenatalId =
    data.antenatalId !==
      undefined
      ? data.antenatalId
      : existing.antenatal_id;

  const attendingStaffId =
    data.attendingStaffId !==
      undefined
      ? data.attendingStaffId
      : existing.attending_staff_id;

  if (
    data.laborNumber &&
    data.laborNumber !==
      existing.labor_number
  ) {
    const duplicate =
      await findLaborByNumber(
        data.laborNumber
      );

    if (
      duplicate &&
      duplicate.id !==
        laborId
    ) {
      throw new ConflictError(
        `Labor number '${data.laborNumber}' already exists.`
      );
    }
  }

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

    const encounterPatient =
      await encounterBelongsToPatient(
        encounterId,
        patientId
      );

    if (!encounterPatient) {
      throw new ValidationError(
        'The selected encounter does not belong to the selected patient.'
      );
    }
  }

  if (antenatalId) {
    const antenatalValid =
      await antenatalBelongsToPatientAndOrganization(
        antenatalId,
        patientId,
        organizationId
      );

    if (!antenatalValid) {
      throw new NotFoundError(
        'The selected antenatal record was not found for this patient.'
      );
    }
  }

  if (attendingStaffId) {
    const staffValid =
      await staffBelongsToOrganization(
        attendingStaffId,
        organizationId
      );

    if (!staffValid) {
      throw new NotFoundError(
        'Attending staff member was not found in this organization.'
      );
    }
  }

  const finalAdmittedAt =
    data.admittedAt ??
    new Date(
      existing.admitted_at
    ).toISOString();

  const finalRuptureAt =
    data.ruptureOfMembranesAt !==
      undefined
      ? data.ruptureOfMembranesAt
      : existing.rupture_of_membranes_at;

  if (finalRuptureAt) {
    const admitted =
      new Date(
        finalAdmittedAt
      ).getTime();

    const rupture =
      new Date(
        finalRuptureAt instanceof Date
          ? finalRuptureAt
          : finalRuptureAt
      ).getTime();

    if (
      rupture <
      admitted
    ) {
      throw new ValidationError(
        'Rupture of membranes cannot be earlier than admission.'
      );
    }
  }

  const finalDeliveredAt =
    data.deliveredAt !==
      undefined
      ? data.deliveredAt
      : existing.delivered_at;

  if (finalDeliveredAt) {
    const admitted =
      new Date(
        finalAdmittedAt
      ).getTime();

    const delivered =
      new Date(
        finalDeliveredAt instanceof Date
          ? finalDeliveredAt
          : finalDeliveredAt
      ).getTime();

    if (
      delivered <
      admitted
    ) {
      throw new ValidationError(
        'deliveredAt cannot be earlier than admittedAt.'
      );
    }
  }

  const finalOxytocinUsed =
    data.oxytocinUsed ??
    existing.oxytocin_used;

  const finalOxytocinDetails =
    data.oxytocinDetails !==
      undefined
      ? data.oxytocinDetails
      : existing.oxytocin_details;

  if (
    finalOxytocinUsed &&
    !finalOxytocinDetails
  ) {
    throw new ValidationError(
      'oxytocinDetails is required when oxytocinUsed is true.'
    );
  }

  const finalEpiduralUsed =
    data.epiduralUsed ??
    existing.epidural_used;

  const finalAnalgesia =
    data.analgesiaGiven !==
      undefined
      ? data.analgesiaGiven
      : existing.analgesia_given;

  if (
    finalEpiduralUsed &&
    !finalAnalgesia
  ) {
    throw new ValidationError(
      'analgesiaGiven is required when epiduralUsed is true.'
    );
  }

  const row =
    await updateLabor(
      organizationId,
      laborId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Labor record '${laborId}' was not found.`
    );
  }

  return mapLaborRowToDomain(
    row
  );
}

function isPostgresError(
  error: unknown
): error is {
  code?: string;
} {
  return (
    typeof error ===
      'object' &&
    error !== null &&
    'code' in error
  );
}