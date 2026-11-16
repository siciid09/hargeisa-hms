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
  createLabResultService,
  getLabResultService,
  searchLabResultsService,
  updateLabResultService,
} from './lab-result.service';

import {
  CreateLabResultDto,
  UpdateLabResultDto,
} from './lab-result.types';

export async function createLabResultHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LAB_RESULTS.CREATE
      );

    const body =
      (await req.json()) as CreateLabResultDto;

    const result =
      await createLabResultService(
        auth.organizationId,
        auth.userId,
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

export async function searchLabResultsHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LAB_RESULTS.READ
      );

    const url =
      new URL(req.url);

    const limitParam =
      url.searchParams.get('limit');

    const offsetParam =
      url.searchParams.get('offset');

    const criticalResultParam =
      url.searchParams.get(
        'criticalResult'
      );

    const input = {
      labOrderId:
        url.searchParams.get(
          'labOrderId'
        ) ?? undefined,

      specimenId:
        url.searchParams.get(
          'specimenId'
        ) ?? undefined,

      patientId:
        url.searchParams.get(
          'patientId'
        ) ?? undefined,

      encounterId:
        url.searchParams.get(
          'encounterId'
        ) ?? undefined,

      resultStatus:
        url.searchParams.get(
          'resultStatus'
        ) ?? undefined,

      performedByStaffId:
        url.searchParams.get(
          'performedByStaffId'
        ) ?? undefined,

      verifiedByStaffId:
        url.searchParams.get(
          'verifiedByStaffId'
        ) ?? undefined,

      criticalResult:
        criticalResultParam === 'true'
          ? true
          : criticalResultParam === 'false'
            ? false
            : undefined,

      limit:
        limitParam !== null
          ? Number(limitParam)
          : undefined,

      offset:
        offsetParam !== null
          ? Number(offsetParam)
          : undefined,
    };

    const result =
      await searchLabResultsService(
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

export async function getLabResultHandler(
  req: NextRequest,
  labResultId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LAB_RESULTS.READ
      );

    const result =
      await getLabResultService(
        auth.organizationId,
        labResultId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateLabResultHandler(
  req: NextRequest,
  labResultId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LAB_RESULTS.UPDATE
      );

    const body =
      (await req.json()) as UpdateLabResultDto;

    const result =
      await updateLabResultService(
        auth.organizationId,
        auth.userId,
        labResultId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}
