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
  createBloodRequestService,
  getBloodRequestService,
  searchBloodRequestsService,
  updateBloodRequestService,
} from './blood-request.service';

import type {
  CreateBloodRequestDto,
  UpdateBloodRequestDto,
} from './blood-request.types';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createBloodRequestHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_REQUESTS.CREATE
      );

    const body =
      (await req.json()) as CreateBloodRequestDto;

    const result =
      await createBloodRequestService(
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

export async function searchBloodRequestsHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_REQUESTS.READ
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

      requestedByStaffId:
        url.searchParams.get(
          'requestedByStaffId'
        ) ?? undefined,

      componentType:
        url.searchParams.get(
          'componentType'
        ) ?? undefined,

      bloodGroup:
        url.searchParams.get(
          'bloodGroup'
        ) ?? undefined,

      rhesusFactor:
        url.searchParams.get(
          'rhesusFactor'
        ) ?? undefined,

      priority:
        url.searchParams.get(
          'priority'
        ) ?? undefined,

      status:
        url.searchParams.get(
          'status'
        ) ?? undefined,

      approvedByStaffId:
        url.searchParams.get(
          'approvedByStaffId'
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
      await searchBloodRequestsService(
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

export async function getBloodRequestHandler(
  req: NextRequest,
  bloodRequestId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_REQUESTS.READ
      );

    const result =
      await getBloodRequestService(
        auth.organizationId,
        bloodRequestId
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

export async function updateBloodRequestHandler(
  req: NextRequest,
  bloodRequestId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_REQUESTS.UPDATE
      );

    const body =
      (await req.json()) as UpdateBloodRequestDto;

    const result =
      await updateBloodRequestService(
        auth.organizationId,
        bloodRequestId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}