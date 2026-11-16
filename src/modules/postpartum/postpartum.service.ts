import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createPostpartumSchema,
  searchPostpartumSchema,
  updatePostpartumSchema,
} from './postpartum.validation';

import {
  antenatalBelongsToPatientAndOrganization,
  createPostpartum,
  deliveryBelongsToPatientAndOrganization,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findPostpartumById,
  findPostpartumByNumber,
  laborBelongsToPatientAndOrganization,
  patientBelongsToOrganization,
  searchPostpartum,
  staffBelongsToOrganization,
  updatePostpartum,
} from './postpartum.repository';

import {
  mapPostpartumRowToDomain,
} from './postpartum.mapper';

export async function createPostpartumService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createPostpartumSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid postpartum data.',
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

  if (data.antenatalId) {
    const valid =
      await antenatalBelongsToPatientAndOrganization(
        data.antenatalId,
        data.patientId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'The selected antenatal record was not found for this patient.'
      );
    }
  }

  if (data.laborId) {
    const valid =
      await laborBelongsToPatientAndOrganization(
        data.laborId,
        data.patientId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'The selected labor record was not found for this patient.'
      );
    }
  }

  if (data.deliveryId) {
    const valid =
      await deliveryBelongsToPatientAndOrganization(
        data.deliveryId,
        data.patientId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'The selected delivery record was not found for this patient.'
      );
    }
  }

  if (data.assessedByStaffId) {
    const valid =
      await staffBelongsToOrganization(
        data.assessedByStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Assessing staff member was not found in this organization.'
      );
    }
  }

  const duplicate =
    await findPostpartumByNumber(
      data.postpartumNumber
    );

  if (duplicate) {
    throw new ConflictError(
      `Postpartum number '${data.postpartumNumber}' already exists.`
    );
  }

  try {
    const row =
      await createPostpartum(
        organizationId,
        data
      );

    return mapPostpartumRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgresError(error) &&
      error.code ===
        '23505'
    ) {
      throw new ConflictError(
        `Postpartum number '${data.postpartumNumber}' already exists.`
      );
    }

    throw error;
  }
}

export async function getPostpartumService(
  organizationId: string,
  postpartumId: string
) {
  const row =
    await findPostpartumById(
      organizationId,
      postpartumId
    );

  if (!row) {
    throw new NotFoundError(
      `Postpartum record '${postpartumId}' was not found.`
    );
  }

  return mapPostpartumRowToDomain(
    row
  );
}

export async function searchPostpartumService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchPostpartumSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid postpartum search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchPostpartum(
      organizationId,
      parsed.data
    );

  return {
    items:
      result.items.map(
        mapPostpartumRowToDomain
      ),

    total:
      result.total,

    limit:
      result.limit,

    offset:
      result.offset,
  };
}

export async function updatePostpartumService(
  organizationId: string,
  postpartumId: string,
  input: unknown
) {
  const parsed =
    updatePostpartumSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid postpartum update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findPostpartumById(
      organizationId,
      postpartumId
    );

  if (!existing) {
    throw new NotFoundError(
      `Postpartum record '${postpartumId}' was not found.`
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

  const laborId =
    data.laborId !==
      undefined
      ? data.laborId
      : existing.labor_id;

  const deliveryId =
    data.deliveryId !==
      undefined
      ? data.deliveryId
      : existing.delivery_id;

  const assessedByStaffId =
    data.assessedByStaffId !==
      undefined
      ? data.assessedByStaffId
      : existing.assessed_by_staff_id;

  if (
    data.postpartumNumber &&
    data.postpartumNumber !==
      existing.postpartum_number
  ) {
    const duplicate =
      await findPostpartumByNumber(
        data.postpartumNumber
      );

    if (
      duplicate &&
      duplicate.id !==
        postpartumId
    ) {
      throw new ConflictError(
        `Postpartum number '${data.postpartumNumber}' already exists.`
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

  if (antenatalId) {
    const valid =
      await antenatalBelongsToPatientAndOrganization(
        antenatalId,
        patientId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'The selected antenatal record was not found for this patient.'
      );
    }
  }

  if (laborId) {
    const valid =
      await laborBelongsToPatientAndOrganization(
        laborId,
        patientId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'The selected labor record was not found for this patient.'
      );
    }
  }

  if (deliveryId) {
    const valid =
      await deliveryBelongsToPatientAndOrganization(
        deliveryId,
        patientId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'The selected delivery record was not found for this patient.'
      );
    }
  }

  if (assessedByStaffId) {
    const valid =
      await staffBelongsToOrganization(
        assessedByStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Assessing staff member was not found in this organization.'
      );
    }
  }

  const finalAssessedAt =
    data.assessedAt ??
    new Date(
      existing.assessed_at
    ).toISOString();

  const finalDischargeAt =
    data.dischargeAt !==
      undefined
      ? data.dischargeAt
      : existing.discharge_at;

  if (finalDischargeAt) {
    const assessed =
      new Date(
        finalAssessedAt
      ).getTime();

    const discharge =
      new Date(
        finalDischargeAt instanceof Date
          ? finalDischargeAt
          : finalDischargeAt
      ).getTime();

    if (
      discharge <
      assessed
    ) {
      throw new ValidationError(
        'dischargeAt cannot be earlier than assessedAt.'
      );
    }
  }

  const row =
    await updatePostpartum(
      organizationId,
      postpartumId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Postpartum record '${postpartumId}' was not found.`
    );
  }

  return mapPostpartumRowToDomain(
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