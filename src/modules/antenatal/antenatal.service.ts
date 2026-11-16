import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createAntenatalSchema,
  searchAntenatalSchema,
  updateAntenatalSchema,
} from './antenatal.validation';

import {
  createAntenatal,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findAntenatalById,
  findAntenatalByNumber,
  patientBelongsToOrganization,
  searchAntenatal,
  staffBelongsToOrganization,
  updateAntenatal,
} from './antenatal.repository';

import {
  mapAntenatalRowToDomain,
} from './antenatal.mapper';

export async function createAntenatalService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createAntenatalSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid antenatal data.',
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
    await findAntenatalByNumber(
      data.antenatalNumber
    );

  if (duplicate) {
    throw new ConflictError(
      `Antenatal number '${data.antenatalNumber}' already exists.`
    );
  }

  try {
    const row =
      await createAntenatal(
        organizationId,
        data
      );

    return mapAntenatalRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgresError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Antenatal number '${data.antenatalNumber}' already exists.`
      );
    }

    throw error;
  }
}

export async function getAntenatalService(
  organizationId: string,
  antenatalId: string
) {
  const row =
    await findAntenatalById(
      organizationId,
      antenatalId
    );

  if (!row) {
    throw new NotFoundError(
      `Antenatal record '${antenatalId}' was not found.`
    );
  }

  return mapAntenatalRowToDomain(
    row
  );
}

export async function searchAntenatalService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchAntenatalSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid antenatal search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchAntenatal(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapAntenatalRowToDomain
    ),
    total: result.total,
    limit: result.limit,
    offset: result.offset,
  };
}

export async function updateAntenatalService(
  organizationId: string,
  antenatalId: string,
  input: unknown
) {
  const parsed =
    updateAntenatalSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid antenatal update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findAntenatalById(
      organizationId,
      antenatalId
    );

  if (!existing) {
    throw new NotFoundError(
      `Antenatal record '${antenatalId}' was not found.`
    );
  }

  const data = parsed.data;

  const patientId =
    data.patientId ??
    existing.patient_id;

  const encounterId =
    data.encounterId !== undefined
      ? data.encounterId
      : existing.encounter_id;

  const attendingStaffId =
    data.attendingStaffId !== undefined
      ? data.attendingStaffId
      : existing.attending_staff_id;

  if (
    data.antenatalNumber &&
    data.antenatalNumber !==
      existing.antenatal_number
  ) {
    const duplicate =
      await findAntenatalByNumber(
        data.antenatalNumber
      );

    if (
      duplicate &&
      duplicate.id !== antenatalId
    ) {
      throw new ConflictError(
        `Antenatal number '${data.antenatalNumber}' already exists.`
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

  const row =
    await updateAntenatal(
      organizationId,
      antenatalId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Antenatal record '${antenatalId}' was not found.`
    );
  }

  return mapAntenatalRowToDomain(
    row
  );
}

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