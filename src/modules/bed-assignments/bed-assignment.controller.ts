import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service
  from './bed-assignment.service';

const BED_ASSIGNMENT_PERMISSIONS = {
  READ:
    'bed_assignments.read',
  CREATE:
    'bed_assignments.create',
  UPDATE:
    'bed_assignments.update',
  DELETE:
    'bed_assignments.delete',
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

export async function createBedAssignmentHandler(
  req: NextRequest,
  admissionId: string
) {
  try {
    const body =
      await req.json();

    const auth =
      await requirePermission(
        req,
        permission(
          BED_ASSIGNMENT_PERMISSIONS.CREATE
        )
      );

    const result =
      await service.createBedAssignmentService(
        auth.organizationId,
        auth.userId,
        admissionId,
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

export async function searchBedAssignmentsHandler(
  req: NextRequest,
  routeAdmissionId?: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          BED_ASSIGNMENT_PERMISSIONS.READ
        )
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchBedAssignmentsService(
        auth.organizationId,
        searchParams,
        routeAdmissionId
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

export async function getBedAssignmentHandler(
  req: NextRequest,
  {
    bedAssignmentId,
  }: {
    bedAssignmentId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          BED_ASSIGNMENT_PERMISSIONS.READ
        )
      );

    const result =
      await service.getBedAssignmentService(
        auth.organizationId,
        bedAssignmentId
      );

    return successResponse(
      result
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateBedAssignmentHandler(
  req: NextRequest,
  {
    bedAssignmentId,
  }: {
    bedAssignmentId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          BED_ASSIGNMENT_PERMISSIONS.UPDATE
        )
      );

    const body =
      await req.json();

    const result =
      await service.updateBedAssignmentService(
        auth.organizationId,
        auth.userId,
        bedAssignmentId,
        body
      );

    return successResponse(
      result
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteBedAssignmentHandler(
  req: NextRequest,
  {
    bedAssignmentId,
  }: {
    bedAssignmentId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          BED_ASSIGNMENT_PERMISSIONS.DELETE
        )
      );

    const result =
      await service.deleteBedAssignmentService(
        auth.organizationId,
        bedAssignmentId
      );

    return successResponse(
      result
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
