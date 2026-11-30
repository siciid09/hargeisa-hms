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
import { recordAuditEvent } from '@/modules/audit/audit.writer';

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
        body,
        auth.userId
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'SERVICE_REQUEST_CREATED', entityType: 'service_requests', entityId: result.id, patientId: result.patientId, encounterId: result.encounterId ?? undefined, newValues: { status: result.status } });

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

    const before =
      await service.getServiceRequestService(
        auth.organizationId,
        serviceRequestId
      );

    const result =
      await service.updateServiceRequestService(
        auth.organizationId,
        serviceRequestId,
        body
      );

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'SERVICE_REQUEST_UPDATED', entityType: 'service_requests', entityId: result.id, patientId: result.patientId, encounterId: result.encounterId ?? undefined, oldValues: { status: before.status }, newValues: { status: result.status, changedFields: Object.keys(body ?? {}) } });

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

    await recordAuditEvent({ organizationId: auth.organizationId, authUserId: auth.userId, action: 'SERVICE_REQUEST_DELETED', entityType: 'service_requests', entityId: result.id, patientId: result.patientId, encounterId: result.encounterId ?? undefined, oldValues: { status: result.status } });

    return successResponse(
      result
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}