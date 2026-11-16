import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createDeliverySchema,
  searchDeliverySchema,
  updateDeliverySchema,
} from './delivery.validation';

import {
  antenatalBelongsToPatientAndOrganization,
  createDelivery,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findDeliveryById,
  findDeliveryByNumber,
  laborBelongsToPatientAndOrganization,
  patientBelongsToOrganization,
  searchDeliveries,
  staffBelongsToOrganization,
  updateDelivery,
} from './delivery.repository';

import {
  mapDeliveryRowToDomain,
} from './delivery.mapper';

export async function createDeliveryService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createDeliverySchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid delivery data.',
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

  if (data.deliveringStaffId) {
    const valid =
      await staffBelongsToOrganization(
        data.deliveringStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Delivering staff member was not found in this organization.'
      );
    }
  }

  if (data.assistantStaffId) {
    const valid =
      await staffBelongsToOrganization(
        data.assistantStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Assistant staff member was not found in this organization.'
      );
    }
  }

  const duplicate =
    await findDeliveryByNumber(
      data.deliveryNumber
    );

  if (duplicate) {
    throw new ConflictError(
      `Delivery number '${data.deliveryNumber}' already exists.`
    );
  }

  try {
    const row =
      await createDelivery(
        organizationId,
        data
      );

    return mapDeliveryRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgresError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Delivery number '${data.deliveryNumber}' already exists.`
      );
    }

    throw error;
  }
}

export async function getDeliveryService(
  organizationId: string,
  deliveryId: string
) {
  const row =
    await findDeliveryById(
      organizationId,
      deliveryId
    );

  if (!row) {
    throw new NotFoundError(
      `Delivery '${deliveryId}' was not found.`
    );
  }

  return mapDeliveryRowToDomain(
    row
  );
}

export async function searchDeliveryService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchDeliverySchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid delivery search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchDeliveries(
      organizationId,
      parsed.data
    );

  return {
    items:
      result.items.map(
        mapDeliveryRowToDomain
      ),
    total:
      result.total,
    limit:
      result.limit,
    offset:
      result.offset,
  };
}

export async function updateDeliveryService(
  organizationId: string,
  deliveryId: string,
  input: unknown
) {
  const parsed =
    updateDeliverySchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid delivery update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findDeliveryById(
      organizationId,
      deliveryId
    );

  if (!existing) {
    throw new NotFoundError(
      `Delivery '${deliveryId}' was not found.`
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

  const deliveringStaffId =
    data.deliveringStaffId !==
      undefined
      ? data.deliveringStaffId
      : existing.delivering_staff_id;

  const assistantStaffId =
    data.assistantStaffId !==
      undefined
      ? data.assistantStaffId
      : existing.assistant_staff_id;

  if (
    data.deliveryNumber &&
    data.deliveryNumber !==
      existing.delivery_number
  ) {
    const duplicate =
      await findDeliveryByNumber(
        data.deliveryNumber
      );

    if (
      duplicate &&
      duplicate.id !==
        deliveryId
    ) {
      throw new ConflictError(
        `Delivery number '${data.deliveryNumber}' already exists.`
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

  if (deliveringStaffId) {
    const valid =
      await staffBelongsToOrganization(
        deliveringStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Delivering staff member was not found in this organization.'
      );
    }
  }

  if (assistantStaffId) {
    const valid =
      await staffBelongsToOrganization(
        assistantStaffId,
        organizationId
      );

    if (!valid) {
      throw new NotFoundError(
        'Assistant staff member was not found in this organization.'
      );
    }
  }

  const finalDeliveryAt =
    data.deliveryAt ??
    new Date(
      existing.delivery_at
    ).toISOString();

  const finalPlacentaAt =
    data.placentaDeliveryAt !==
      undefined
      ? data.placentaDeliveryAt
      : existing.placenta_delivery_at;

  if (finalPlacentaAt) {
    const delivery =
      new Date(
        finalDeliveryAt
      ).getTime();

    const placenta =
      new Date(
        finalPlacentaAt instanceof Date
          ? finalPlacentaAt
          : finalPlacentaAt
      ).getTime();

    if (
      placenta <
      delivery
    ) {
      throw new ValidationError(
        'placentaDeliveryAt cannot be earlier than deliveryAt.'
      );
    }
  }

  const finalHemorrhage =
    data.postpartumHemorrhage ??
    existing.postpartum_hemorrhage;

  const finalHemorrhageManagement =
    data.hemorrhageManagement !==
      undefined
      ? data.hemorrhageManagement
      : existing.hemorrhage_management;

  if (
    finalHemorrhage &&
    !finalHemorrhageManagement
  ) {
    throw new ValidationError(
      'hemorrhageManagement is required when postpartumHemorrhage is true.'
    );
  }

  const row =
    await updateDelivery(
      organizationId,
      deliveryId,
      data
    );

  if (!row) {
    throw new NotFoundError(
      `Delivery '${deliveryId}' was not found.`
    );
  }

  return mapDeliveryRowToDomain(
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