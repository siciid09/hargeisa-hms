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
  createAnesthesiaRecoveryService,
  getAnesthesiaRecoveryService,
  searchAnesthesiaRecoveriesService,
  updateAnesthesiaRecoveryService,
} from './anesthesia-recovery.service';

import type {
  CreateAnesthesiaRecoveryDto,
  UpdateAnesthesiaRecoveryDto,
} from './anesthesia-recovery.types';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createAnesthesiaRecoveryHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ANESTHESIA_RECOVERIES.CREATE
      );

    const body =
      (await req.json()) as CreateAnesthesiaRecoveryDto;

    const result =
      await createAnesthesiaRecoveryService(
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
 * LIST
 * ============================================================
 */

export async function searchAnesthesiaRecoveriesHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ANESTHESIA_RECOVERIES.READ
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

      anesthesiaRecordId:
        url.searchParams.get(
          'anesthesiaRecordId'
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

      recoveryLocation:
        url.searchParams.get(
          'recoveryLocation'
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
      await searchAnesthesiaRecoveriesService(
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
 * GET ONE
 * ============================================================
 */

export async function getAnesthesiaRecoveryHandler(
  req: NextRequest,
  recoveryId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ANESTHESIA_RECOVERIES.READ
      );

    const result =
      await getAnesthesiaRecoveryService(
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

export async function updateAnesthesiaRecoveryHandler(
  req: NextRequest,
  recoveryId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ANESTHESIA_RECOVERIES.UPDATE
      );

    const body =
      (await req.json()) as UpdateAnesthesiaRecoveryDto;

    const result =
      await updateAnesthesiaRecoveryService(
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