import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createImagingOrderSchema,
  searchImagingOrdersSchema,
  updateImagingOrderSchema,
} from './imaging-order.validation';

import {
  cancelImagingOrder,
  createImagingOrder,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  findImagingOrderById,
  findImagingOrderByServiceRequestId,
  patientBelongsToOrganization,
  searchImagingOrders,
  updateImagingOrder,
  validateServiceRequest,
} from './imaging-order.repository';

import {
  mapImagingOrderRowToDomain,
} from './imaging-order.mapper';

export async function createImagingOrderService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    createImagingOrderSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid imaging order data.',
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
  }

  const serviceRequestValid =
    await validateServiceRequest(
      organizationId,
      data.serviceRequestId,
      data.patientId,
      data.encounterId ?? null
    );

  if (!serviceRequestValid) {
    throw new ValidationError(
      'The selected service request must be an imaging request for the selected patient and encounter.'
    );
  }

  const existing =
    await findImagingOrderByServiceRequestId(
      organizationId,
      data.serviceRequestId
    );

  if (existing) {
    throw new ConflictError(
      `Service request '${data.serviceRequestId}' already has an imaging order.`
    );
  }

  try {
    const row =
      await createImagingOrder(
        organizationId,
        data
      );

    return mapImagingOrderRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Service request '${data.serviceRequestId}' already has an imaging order.`
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced imaging order records does not exist.'
      );
    }

    throw error;
  }
}

export async function getImagingOrderService(
  organizationId: string,
  imagingOrderId: string
) {
  const row =
    await findImagingOrderById(
      organizationId,
      imagingOrderId
    );

  if (!row) {
    throw new NotFoundError(
      `Imaging order '${imagingOrderId}' was not found.`
    );
  }

  return mapImagingOrderRowToDomain(
    row
  );
}

export async function searchImagingOrdersService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchImagingOrdersSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid imaging order search parameters.',
      parsed.error.flatten()
    );
  }

  const result =
    await searchImagingOrders(
      organizationId,
      parsed.data
    );

  return {
    items: result.items.map(
      mapImagingOrderRowToDomain
    ),
    total: result.total,
    limit: result.limit,
    offset: result.offset,
  };
}

export async function updateImagingOrderService(
  organizationId: string,
  imagingOrderId: string,
  input: unknown
) {
  const parsed =
    updateImagingOrderSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid imaging order update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findImagingOrderById(
      organizationId,
      imagingOrderId
    );

  if (!existing) {
    throw new NotFoundError(
      `Imaging order '${imagingOrderId}' was not found.`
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

  const serviceRequestId =
    data.serviceRequestId ??
    existing.service_request_id;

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
  }

  const serviceRequestValid =
    await validateServiceRequest(
      organizationId,
      serviceRequestId,
      patientId,
      encounterId ?? null
    );

  if (!serviceRequestValid) {
    throw new ValidationError(
      'The selected service request must be an imaging request for the selected patient and encounter.'
    );
  }

  if (
    serviceRequestId !==
    existing.service_request_id
  ) {
    const duplicate =
      await findImagingOrderByServiceRequestId(
        organizationId,
        serviceRequestId
      );

    if (
      duplicate &&
      duplicate.id !== imagingOrderId
    ) {
      throw new ConflictError(
        `Service request '${serviceRequestId}' already has an imaging order.`
      );
    }
  }

  try {
    const row =
      await updateImagingOrder(
        organizationId,
        imagingOrderId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Imaging order '${imagingOrderId}' was not found.`
      );
    }

    return mapImagingOrderRowToDomain(
      row
    );
  } catch (error: unknown) {
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        'This service request already has an imaging order.'
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced imaging order records does not exist.'
      );
    }

    throw error;
  }
}

export async function cancelImagingOrderService(
  organizationId: string,
  imagingOrderId: string
) {
  const existing =
    await findImagingOrderById(
      organizationId,
      imagingOrderId
    );

  if (!existing) {
    throw new NotFoundError(
      `Imaging order '${imagingOrderId}' was not found.`
    );
  }

  if (existing.status === 'cancelled') {
    throw new ConflictError(
      `Imaging order '${imagingOrderId}' is already cancelled.`
    );
  }

  const row =
    await cancelImagingOrder(
      organizationId,
      imagingOrderId
    );

  if (!row) {
    throw new NotFoundError(
      `Imaging order '${imagingOrderId}' was not found.`
    );
  }

  return mapImagingOrderRowToDomain(
    row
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