import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';

import {
  CreateClinicalHandoverDto,
  ClinicalHandover,
  SearchClinicalHandoversDto,
  UpdateClinicalHandoverDto,
} from './clinical-handover.types';

import {
  createClinicalHandover,
  deleteClinicalHandover,
  findClinicalHandoverById,
  searchClinicalHandovers,
  updateClinicalHandover,
} from './clinical-handover.repository';

import {
  createClinicalHandoverSchema,
  searchClinicalHandoversSchema,
  updateClinicalHandoverSchema,
} from './clinical-handover.validation';

import {
  mapClinicalHandoverRowToClinicalHandover,
} from './clinical-handover.mapper';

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

    case 'DEPARTMENT_NOT_FOUND':
      throw new NotFoundError(
        'Department was not found in this organization.'
      );

    case 'FROM_STAFF_NOT_FOUND':
      throw new NotFoundError(
        'The handover sender was not found in this organization.'
      );

    case 'TO_STAFF_NOT_FOUND':
      throw new NotFoundError(
        'The handover receiver was not found in this organization.'
      );

    case 'ENCOUNTER_PATIENT_MISMATCH':
      throw new ValidationError(
        'The selected encounter does not belong to the selected patient.'
      );

    case 'DEPARTMENT_ENCOUNTER_FACILITY_MISMATCH':
      throw new ValidationError(
        'The selected department does not belong to the encounter facility.'
      );

    case 'SAME_HANDOVER_STAFF':
      throw new ValidationError(
        'The handover sender and receiver cannot be the same staff member.'
      );

    case 'ACKNOWLEDGED_BEFORE_HANDOVER':
      throw new ValidationError(
        'Acknowledgement time cannot be earlier than handover time.'
      );

    default:
      throw error;
  }
}

export async function createClinicalHandoverService(
  organizationId: string,
  input: CreateClinicalHandoverDto
): Promise<ClinicalHandover> {
  const parsed =
    createClinicalHandoverSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid clinical handover data.',
      parsed.error.flatten()
    );
  }

  try {
    const row = await createClinicalHandover(
      organizationId,
      parsed.data
    );

    return mapClinicalHandoverRowToClinicalHandover(
      row
    );
  } catch (error) {
    handleRepositoryError(error);
  }
}

export async function searchClinicalHandoversService(
  organizationId: string,
  input: SearchClinicalHandoversDto
) {
  const parsed =
    searchClinicalHandoversSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid clinical handover search parameters.',
      parsed.error.flatten()
    );
  }

  return searchClinicalHandovers(
    organizationId,
    parsed.data
  );
}

export async function getClinicalHandoverService(
  organizationId: string,
  clinicalHandoverId: string
): Promise<ClinicalHandover> {
  const row =
    await findClinicalHandoverById(
      organizationId,
      clinicalHandoverId
    );

  if (!row) {
    throw new NotFoundError(
      'Clinical handover was not found.'
    );
  }

  return mapClinicalHandoverRowToClinicalHandover(
    row
  );
}

export async function updateClinicalHandoverService(
  organizationId: string,
  clinicalHandoverId: string,
  input: UpdateClinicalHandoverDto
): Promise<ClinicalHandover> {
  const parsed =
    updateClinicalHandoverSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid clinical handover data.',
      parsed.error.flatten()
    );
  }

  const existing =
    await findClinicalHandoverById(
      organizationId,
      clinicalHandoverId
    );

  if (!existing) {
    throw new NotFoundError(
      'Clinical handover was not found.'
    );
  }

  try {
    const row =
      await updateClinicalHandover(
        organizationId,
        clinicalHandoverId,
        parsed.data
      );

    if (!row) {
      throw new NotFoundError(
        'Clinical handover was not found.'
      );
    }

    return mapClinicalHandoverRowToClinicalHandover(
      row
    );
  } catch (error) {
    handleRepositoryError(error);
  }
}

export async function deleteClinicalHandoverService(
  organizationId: string,
  clinicalHandoverId: string
): Promise<void> {
  const deleted =
    await deleteClinicalHandover(
      organizationId,
      clinicalHandoverId
    );

  if (!deleted) {
    throw new NotFoundError(
      'Clinical handover was not found.'
    );
  }
}