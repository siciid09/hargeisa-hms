import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service
  from './service-request.service';

const SERVICE_REQUEST_PERMISSIONS = {
  READ:
    'service_requests.read',
  CREATE:
    'service_requests.create',
  UPDATE:
    'service_requests.update',
  DELETE:
    'service_requests.delete',
} as const;

type RequiredPermission =
  Parameters<
    typeof requirePermission
  >[1];

function permission(
  value: string
): RequiredPermission {
  return value as RequiredPermission;
}

export async function createServiceRequestHandler(
  req: NextRequest
) {
  try {
    const body =
      await req.json();

    const auth =
      await requirePermission(
        req,
        permission(
          SERVICE_REQUEST_PERMISSIONS.CREATE
        )
      );

    const result =
      await service.createServiceRequestService(
        auth.organizationId,
        body
      );

    return successResponse(
      result,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchServiceRequestsHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          SERVICE_REQUEST_PERMISSIONS.READ
        )
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchServiceRequestsService(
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

export async function getServiceRequestHandler(
  req: NextRequest,
  {
    serviceRequestId,
  }: {
    serviceRequestId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          SERVICE_REQUEST_PERMISSIONS.READ
        )
      );

    const result =
      await service.getServiceRequestService(
        auth.organizationId,
        serviceRequestId
      );

    return successResponse(
      result
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateServiceRequestHandler(
  req: NextRequest,
  {
    serviceRequestId,
  }: {
    serviceRequestId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          SERVICE_REQUEST_PERMISSIONS.UPDATE
        )
      );

    const body =
      await req.json();

    const result =
      await service.updateServiceRequestService(
        auth.organizationId,
        serviceRequestId,
        body
      );

    return successResponse(
      result
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteServiceRequestHandler(
  req: NextRequest,
  {
    serviceRequestId,
  }: {
    serviceRequestId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          SERVICE_REQUEST_PERMISSIONS.DELETE
        )
      );

    const result =
      await service.deleteServiceRequestService(
        auth.organizationId,
        serviceRequestId
      );

    return successResponse(
      result
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}