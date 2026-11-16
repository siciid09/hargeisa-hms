import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';
import { ValidationError } from '@/lib/errors';

import * as service
  from './admission.service';

const ADMISSION_PERMISSIONS = {
  READ:
    'admissions.read',

  CREATE:
    'admissions.create',

  UPDATE:
    'admissions.update',

  DELETE:
    'admissions.delete',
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

export async function createAdmissionHandler(
  req: NextRequest
) {
  try {
    const body =
      await req.json();

    const auth =
      await requirePermission(
        req,
        permission(
          ADMISSION_PERMISSIONS.CREATE
        )
      );

    const idempotencyKey = req.headers.get('Idempotency-Key')?.trim();
    if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 200) {
      throw new ValidationError('A valid Idempotency-Key header is required.');
    }

    const admission =
      await service.createAdmissionService(
        auth.organizationId,
        auth.userId,
        body,
        idempotencyKey
      );

    return successResponse(
      admission,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchAdmissionsHandler(
  req: NextRequest,
  routeEncounterId?: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          ADMISSION_PERMISSIONS.READ
        )
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const result =
      await service.searchAdmissionsService(
        auth.organizationId,
        searchParams,
        routeEncounterId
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

export async function getAdmissionHandler(
  req: NextRequest,
  {
    admissionId,
  }: {
    admissionId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          ADMISSION_PERMISSIONS.READ
        )
      );

    const admission =
      await service.getAdmissionService(
        auth.organizationId,
        admissionId
      );

    return successResponse(
      admission
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateAdmissionHandler(
  req: NextRequest,
  {
    admissionId,
  }: {
    admissionId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          ADMISSION_PERMISSIONS.UPDATE
        )
      );

    const body =
      await req.json();

    const admission =
      await service.updateAdmissionService(
        auth.organizationId,
        auth.userId,
        admissionId,
        body
      );

    return successResponse(
      admission
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteAdmissionHandler(
  req: NextRequest,
  {
    admissionId,
  }: {
    admissionId: string;
  }
) {
  try {
    const auth =
      await requirePermission(
        req,
        permission(
          ADMISSION_PERMISSIONS.DELETE
        )
      );

    const admission =
      await service.deleteAdmissionService(
        auth.organizationId,
        admissionId
      );

    return successResponse(
      admission
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
