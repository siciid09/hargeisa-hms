import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  createLabOrderSchema,
  searchLabOrdersSchema,
  updateLabOrderSchema,
} from './lab-order.validation';

import {
  createLabOrder,
  findLabOrderById,
  findLabOrderByServiceRequestId,
  encounterBelongsToOrganization,
  encounterBelongsToPatient,
  labTestBelongsToOrganization,
  patientBelongsToOrganization,
  searchLabOrders,
  updateLabOrder,
  validateServiceRequest,
} from './lab-order.repository';

import {
  mapLabOrderRowToDomain,
} from './lab-order.mapper';

function handleRepositoryError(
  error: unknown
): never {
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

    case 'SERVICE_REQUEST_INVALID':
      throw new ValidationError(
        'The selected service request must be a laboratory request for the selected patient and encounter.'
      );

    case 'LAB_TEST_NOT_FOUND':
      throw new NotFoundError(
        'Laboratory test was not found in this organization.'
      );

    default:
      throw error;
  }
}

export async function createLabOrderService(
  organizationId: string,
  input: unknown,
  authUserId: string
) {
  const parsed =
    createLabOrderSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid laboratory order data.',
      parsed.error.flatten()
    );
  }

  const data = parsed.data;

  if (data.status && data.status !== 'draft') {
    throw new ValidationError('A laboratory order must begin in draft. Use the submit action to submit it.');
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
      'The selected service request must be a laboratory request for the selected patient and encounter.'
    );
  }

  if (data.testId) {
    const testValid =
      await labTestBelongsToOrganization(
        data.testId,
        organizationId
      );

    if (!testValid) {
      throw new NotFoundError(
        'Laboratory test was not found in this organization.'
      );
    }
  }

  for (const testId of data.testIds ?? []) {
    const testValid = await labTestBelongsToOrganization(testId, organizationId);
    if (!testValid) throw new NotFoundError('One or more laboratory tests were not found in this organization.');
  }

  const existing =
    await findLabOrderByServiceRequestId(
      organizationId,
      data.serviceRequestId
    );

  if (existing) {
    throw new ConflictError(
      `Service request '${data.serviceRequestId}' already has a laboratory order.`
    );
  }

  try {
    const row =
      await createLabOrder(
        organizationId,
        authUserId,
        data
      );

    return mapLabOrderRowToDomain(
      row
    );
  } catch (error) {
    if (error instanceof Error && error.message === 'LAB_TEST_NOT_ACTIVE_OR_DUPLICATED') {
      throw new ValidationError('Every selected laboratory test must be active and unique in this organization.');
    }
    if (
      isPostgreSQLError(error) &&
      error.code === '23505'
    ) {
      throw new ConflictError(
        `Service request '${data.serviceRequestId}' already has a laboratory order.`
      );
    }

    if (
      isPostgreSQLError(error) &&
      error.code === '23503'
    ) {
      throw new ValidationError(
        'One of the referenced laboratory order records does not exist.'
      );
    }

    throw error;
  }
}

export async function getLabOrderService(
  organizationId: string,
  labOrderId: string
) {
  const row =
    await findLabOrderById(
      organizationId,
      labOrderId
    );

  if (!row) {
    throw new NotFoundError(
      `Laboratory order '${labOrderId}' was not found.`
    );
  }

  return mapLabOrderRowToDomain(
    row
  );
}

export async function searchLabOrdersService(
  organizationId: string,
  input: unknown
) {
  const parsed =
    searchLabOrdersSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid laboratory order search parameters.',
      parsed.error.flatten()
    );
  }

  return searchLabOrders(
    organizationId,
    parsed.data
  );
}

export async function updateLabOrderService(
  organizationId: string,
  labOrderId: string,
  input: unknown
) {
  const parsed =
    updateLabOrderSchema.safeParse(
      input
    );

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid laboratory order update data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findLabOrderById(
      organizationId,
      labOrderId
    );

  if (!existing) {
    throw new NotFoundError(
      `Laboratory order '${labOrderId}' was not found.`
    );
  }

  const data = parsed.data;

  if (data.status !== undefined) throw new ValidationError('Change laboratory order status through the dedicated workflow action.');
  if (existing.status !== 'draft') throw new ConflictError('Only draft laboratory orders can be edited.');
  if (data.testId !== undefined) throw new ValidationError('Change ordered tests through the draft order item workflow.');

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
      'The selected service request must be a laboratory request for the selected patient and encounter.'
    );
  }

  if (
    serviceRequestId !==
    existing.service_request_id
  ) {
    const duplicate =
      await findLabOrderByServiceRequestId(
        organizationId,
        serviceRequestId
      );

    if (
      duplicate &&
      duplicate.id !== labOrderId
    ) {
      throw new ConflictError(
        `Service request '${serviceRequestId}' already has a laboratory order.`
      );
    }
  }

  try {
    const row =
      await updateLabOrder(
        organizationId,
        labOrderId,
        data
      );

    if (!row) {
      throw new NotFoundError(
        `Laboratory order '${labOrderId}' was not found.`
      );
    }

    return mapLabOrderRowToDomain(
      row
    );
  } catch (error) {
    handleRepositoryError(error);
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
