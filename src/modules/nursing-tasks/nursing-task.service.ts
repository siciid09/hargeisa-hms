import {
  NotFoundError,
  ValidationError,
  ConflictError,
} from '@/lib/errors';

import {
  CreateNursingTaskDto,
  NursingTask,
  SearchNursingTasksDto,
  UpdateNursingTaskDto,
} from './nursing-task.types';

import {
  createNursingTask,
  deleteNursingTask,
  findNursingTaskById,
  searchNursingTasks,
  updateNursingTask,
} from './nursing-task.repository';

import {
  createNursingTaskSchema,
  searchNursingTasksSchema,
  updateNursingTaskSchema,
} from './nursing-task.validation';

import { mapNursingTaskRowToNursingTask } from './nursing-task.mapper';

function validateTaskStatusTransition(
  currentStatus: string,
  nextStatus: string
): void {
  const allowedTransitions: Record<string, string[]> = {
    pending: ['in_progress', 'completed', 'cancelled'],
    in_progress: ['completed', 'cancelled'],
    completed: [],
    cancelled: [],
  };

  const allowedNextStatuses =
    allowedTransitions[currentStatus] ?? [];

  if (!allowedNextStatuses.includes(nextStatus)) {
    throw new ConflictError(
      `Invalid nursing task status transition: '${currentStatus}' → '${nextStatus}'.`
    );
  }
}

export async function createNursingTaskService(
  organizationId: string,
  input: CreateNursingTaskDto
): Promise<NursingTask> {
  const parsed = createNursingTaskSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid nursing task data.',
      parsed.error.flatten()
    );
  }

  try {
    const row = await createNursingTask(
      organizationId,
      parsed.data
    );

    return mapNursingTaskRowToNursingTask(row);
  } catch (error) {
    if (error instanceof Error) {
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

        case 'ASSIGNED_STAFF_NOT_FOUND':
          throw new NotFoundError(
            'Assigned staff member was not found in this organization.'
          );

        case 'CREATED_BY_STAFF_NOT_FOUND':
          throw new NotFoundError(
            'Creator staff member was not found in this organization.'
          );

        default:
          throw error;
      }
    }

    throw error;
  }
}

export async function searchNursingTasksService(
  organizationId: string,
  input: SearchNursingTasksDto
) {
  const parsed = searchNursingTasksSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid nursing task search parameters.',
      parsed.error.flatten()
    );
  }

  return searchNursingTasks(organizationId, parsed.data);
}

export async function getNursingTaskService(
  organizationId: string,
  nursingTaskId: string
): Promise<NursingTask> {
  const row = await findNursingTaskById(
    organizationId,
    nursingTaskId
  );

  if (!row) {
    throw new NotFoundError(
      'Nursing task was not found.'
    );
  }

  return mapNursingTaskRowToNursingTask(row);
}

export async function updateNursingTaskService(
  organizationId: string,
  nursingTaskId: string,
  input: UpdateNursingTaskDto
): Promise<NursingTask> {
  const parsed = updateNursingTaskSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError(
      'Invalid nursing task data.',
      parsed.error.flatten()
    );
  }

  const existing = await findNursingTaskById(
    organizationId,
    nursingTaskId
  );

  if (!existing) {
    throw new NotFoundError(
      'Nursing task was not found.'
    );
  }

  if (
    parsed.data.status &&
    parsed.data.status !== existing.status
  ) {
    validateTaskStatusTransition(
      existing.status,
      parsed.data.status
    );
  }

  let data = parsed.data;

  if (
    data.status === 'completed' &&
    !data.completedAt
  ) {
    data = {
      ...data,
      completedAt: new Date().toISOString(),
    };
  }

  if (
    data.status !== 'completed' &&
    data.completedAt === undefined &&
    existing.status === 'completed'
  ) {
    throw new ConflictError(
      'A completed nursing task cannot be moved to another status without explicitly providing a valid completion state.'
    );
  }

  try {
    const row = await updateNursingTask(
      organizationId,
      nursingTaskId,
      data
    );

    if (!row) {
      throw new NotFoundError(
        'Nursing task was not found.'
      );
    }

    return mapNursingTaskRowToNursingTask(row);
  } catch (error) {
    if (error instanceof Error) {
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

        case 'ASSIGNED_STAFF_NOT_FOUND':
          throw new NotFoundError(
            'Assigned staff member was not found in this organization.'
          );

        case 'CREATED_BY_STAFF_NOT_FOUND':
          throw new NotFoundError(
            'Creator staff member was not found in this organization.'
          );

        default:
          throw error;
      }
    }

    throw error;
  }
}

export async function deleteNursingTaskService(
  organizationId: string,
  nursingTaskId: string
): Promise<void> {
  const deleted = await deleteNursingTask(
    organizationId,
    nursingTaskId
  );

  if (!deleted) {
    throw new NotFoundError(
      'Nursing task was not found.'
    );
  }
}