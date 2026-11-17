import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  PERMISSIONS,
} from '@/lib/permission-codes';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service
  from './provider-schedule.service';
import { recordAuditEvent } from '@/modules/audit/audit.writer';

export async function createProviderScheduleHandler(
  req: NextRequest
) {
  try {
    const body =
      await req.json();

    const departmentId =
      typeof body === 'object' &&
      body !== null &&
      typeof body.departmentId === 'string'
        ? body.departmentId
        : null;

    const {
      organizationId,
      userId,
    } = await requirePermission(
      req,
      PERMISSIONS.PROVIDER_SCHEDULES.CREATE,
      {
        departmentId,
      }
    );

    const schedule =
      await service.createProviderScheduleService(
        organizationId,
        body
      );

    await recordAuditEvent({ organizationId: organizationId, authUserId: userId, action: 'PROVIDER_SCHEDULE_CREATED', entityType: 'provider_schedules', entityId: schedule.id, newValues: schedule });

    return successResponse(
      schedule,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchProviderSchedulesHandler(
  req: NextRequest
) {
  try {
    const departmentId =
      req.nextUrl.searchParams.get(
        'departmentId'
      );

    const {
      organizationId,
    } = await requirePermission(
      req,
      PERMISSIONS.PROVIDER_SCHEDULES.READ,
      {
        departmentId,
      }
    );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchProviderSchedulesService(
        organizationId,
        searchParams
      );

    return successResponse(
      result.data,
      200,
      result.meta
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function getProviderScheduleHandler(
  req: NextRequest,
  {
    scheduleId,
  }: {
    scheduleId: string;
  }
) {
  try {
    const {
      organizationId,
    } = await requirePermission(
      req,
      PERMISSIONS.PROVIDER_SCHEDULES.READ
    );

    const schedule =
      await service.getProviderScheduleService(
        organizationId,
        scheduleId
      );

    return successResponse(
      schedule
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateProviderScheduleHandler(
  req: NextRequest,
  {
    scheduleId,
  }: {
    scheduleId: string;
  }
) {
  try {
    const body =
      await req.json();

    const departmentId =
      typeof body === 'object' &&
      body !== null &&
      typeof body.departmentId === 'string'
        ? body.departmentId
        : null;

    const {
      organizationId,
      userId,
    } = await requirePermission(
      req,
      PERMISSIONS.PROVIDER_SCHEDULES.UPDATE,
      {
        departmentId,
      }
    );

    const schedule =
      await service.updateProviderScheduleService(
        organizationId,
        scheduleId,
        body
      );

    await recordAuditEvent({ organizationId: organizationId, authUserId: userId, action: 'PROVIDER_SCHEDULE_UPDATED', entityType: 'provider_schedules', entityId: schedule.id, newValues: { ...schedule, changedFields: Object.keys(body ?? {}) } });

    return successResponse(
      schedule
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}