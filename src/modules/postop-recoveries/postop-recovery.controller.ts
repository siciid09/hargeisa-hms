import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  PERMISSIONS,
} from '@/lib/permission-codes';

import {
  errorResponse,
  successResponse,
} from '@/lib/response';

import {
  createPostopRecoveryService,
  getPostopRecoveryService,
  searchPostopRecoveriesService,
  updatePostopRecoveryService,
} from './postop-recovery.service';

import type {
  CreatePostopRecoveryDto,
  UpdatePostopRecoveryDto,
} from './postop-recovery.types';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createPostopRecoveryHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.POSTOP_RECOVERIES.CREATE
      );

    const body =
      (await req.json()) as CreatePostopRecoveryDto;

    const result =
      await createPostopRecoveryService(
        auth.organizationId,
        body
      );

    return successResponse(
      result,
      201
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * ============================================================
 * LIST / SEARCH
 * ============================================================
 */

export async function searchPostopRecoveriesHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.POSTOP_RECOVERIES.READ
      );

    const url =
      new URL(req.url);

    const input = {
      patientId:
        url.searchParams.get(
          'patientId'
        ) ?? undefined,

      encounterId:
        url.searchParams.get(
          'encounterId'
        ) ?? undefined,

      procedureId:
        url.searchParams.get(
          'procedureId'
        ) ?? undefined,

      status:
        url.searchParams.get(
          'status'
        ) ?? undefined,

      authorStaffId:
        url.searchParams.get(
          'authorStaffId'
        ) ?? undefined,

      recoveryStatus:
        url.searchParams.get(
          'recoveryStatus'
        ) ?? undefined,

      recoveryPhase:
        url.searchParams.get(
          'recoveryPhase'
        ) ?? undefined,

      limit:
        url.searchParams.get(
          'limit'
        ) ?? undefined,

      offset:
        url.searchParams.get(
          'offset'
        ) ?? undefined,
    };

    const result =
      await searchPostopRecoveriesService(
        auth.organizationId,
        input
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * ============================================================
 * GET
 * ============================================================
 */

export async function getPostopRecoveryHandler(
  req: NextRequest,
  recoveryId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.POSTOP_RECOVERIES.READ
      );

    const result =
      await getPostopRecoveryService(
        auth.organizationId,
        recoveryId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updatePostopRecoveryHandler(
  req: NextRequest,
  recoveryId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.POSTOP_RECOVERIES.UPDATE
      );

    const body =
      (await req.json()) as UpdatePostopRecoveryDto;

    const result =
      await updatePostopRecoveryService(
        auth.organizationId,
        recoveryId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}