import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  PERMISSIONS,
} from '@/lib/permission-codes';
import { ConflictError, ValidationError } from '@/lib/errors';
import { actOnNursingTask, createNursingTask as createNursingTaskAtomic } from '@/modules/nursing/nursing-workflow.service';

import {
  errorResponse,
  successResponse,
} from '@/lib/response';

import {
  getNursingTaskService,
  searchNursingTasksService,
} from './nursing-task.service';

import {
  CreateNursingTaskDto,
  UpdateNursingTaskDto,
} from './nursing-task.types';

export async function createNursingTaskHandler(
  req: NextRequest
) {
  try {
    const auth = await requirePermission(
      req,
      PERMISSIONS.NURSING_TASKS.CREATE
    );

    const body =
      (await req.json()) as CreateNursingTaskDto;

    const result = await createNursingTaskAtomic(
      auth.organizationId,
      auth.userId,
      body,
      { requestId: req.headers.get('x-request-id') ?? undefined }
    );

    return successResponse(result, 201);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function searchNursingTasksHandler(
  req: NextRequest
) {
  try {
    const auth = await requirePermission(
      req,
      PERMISSIONS.NURSING_TASKS.READ
    );

    const url = new URL(req.url);

    const limitParam = url.searchParams.get('limit');
    const offsetParam = url.searchParams.get('offset');

    const input = {
      patientId:
        url.searchParams.get('patientId') ?? undefined,

      encounterId:
        url.searchParams.get('encounterId') ?? undefined,

      assignedToStaffId:
        url.searchParams.get('assignedToStaffId') ?? undefined,

      createdByStaffId:
        url.searchParams.get('createdByStaffId') ?? undefined,

      status:
        url.searchParams.get('status') ?? undefined,

      priority:
        url.searchParams.get('priority') ?? undefined,

      taskType:
        url.searchParams.get('taskType') ?? undefined,

      limit:
        limitParam !== null
          ? Number(limitParam)
          : undefined,

      offset:
        offsetParam !== null
          ? Number(offsetParam)
          : undefined,
    };

    const result = await searchNursingTasksService(
      auth.organizationId,
      input
    );

    return successResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function getNursingTaskHandler(
  req: NextRequest,
  nursingTaskId: string
) {
  try {
    const auth = await requirePermission(
      req,
      PERMISSIONS.NURSING_TASKS.READ
    );

    const result = await getNursingTaskService(
      auth.organizationId,
      nursingTaskId
    );

    return successResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateNursingTaskHandler(
  req: NextRequest,
  nursingTaskId: string
) {
  try {
    const auth = await requirePermission(
      req,
      PERMISSIONS.NURSING_TASKS.UPDATE
    );

    const body =
      (await req.json()) as UpdateNursingTaskDto & { action?: string; reason?: string; resultNote?: string; assignedToStaffId?: string };
    const action = body.action ?? (
      body.status === 'in_progress' ? 'start' :
      body.status === 'completed' ? 'complete' :
      body.status === 'cancelled' ? 'cancel' : undefined
    );
    if (!action) throw new ValidationError('Use start, complete, cancel, or assign as an explicit task action.');
    if (action === 'assign') await requirePermission(req, PERMISSIONS.NURSING_TASKS.ASSIGN);
    const result = await actOnNursingTask(
      auth.organizationId, auth.userId, nursingTaskId,
      { action, reason: body.reason, resultNote: body.resultNote, assignedToStaffId: body.assignedToStaffId },
      { requestId: req.headers.get('x-request-id') ?? undefined }
    );

    return successResponse(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function deleteNursingTaskHandler(
  req: NextRequest,
  nursingTaskId: string
) {
  try {
    const auth = await requirePermission(
      req,
      PERMISSIONS.NURSING_TASKS.DELETE
    );

    throw new ConflictError('Nursing task history cannot be deleted. Use a reasoned cancellation or disposition.');
  } catch (error) {
    return errorResponse(error);
  }
}
