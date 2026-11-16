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
  from './queue.service';

export async function createQueueHandler(
  req: NextRequest
) {
  try {
    const body =
      await req.json();

    const facilityId =
      typeof body === 'object' &&
      body !== null &&
      typeof body.facilityId === 'string'
        ? body.facilityId
        : null;

    const departmentId =
      typeof body === 'object' &&
      body !== null &&
      typeof body.departmentId === 'string'
        ? body.departmentId
        : null;

    const auth =
      await requirePermission(
        req,
        PERMISSIONS.QUEUES.CREATE,
        {
          facilityId,
          departmentId,
        }
      );

    const queue =
      await service.createQueueService(
        auth.organizationId,
        body
      );

    return successResponse(
      queue,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchQueuesHandler(
  req: NextRequest
) {
  try {
    const facilityId =
      req.nextUrl.searchParams.get(
        'facilityId'
      );

    const departmentId =
      req.nextUrl.searchParams.get(
        'departmentId'
      );

    const auth =
      await requirePermission(
        req,
        PERMISSIONS.QUEUES.READ,
        {
          facilityId,
          departmentId,
        }
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchQueuesService(
        auth.organizationId,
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

export async function getQueueHandler(
  req: NextRequest,
  {
    queueId,
  }: {
    queueId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.QUEUES.READ
      );

    const queue =
      await service.getQueueService(
        auth.organizationId,
        queueId
      );

    return successResponse(
      queue
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateQueueHandler(
  req: NextRequest,
  {
    queueId,
  }: {
    queueId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.QUEUES.UPDATE
      );

    const body =
      await req.json();

    const queue =
      await service.updateQueueService(
        auth.organizationId,
        queueId,
        body
      );

    return successResponse(
      queue
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}