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
  createLaborService,
  getLaborService,
  searchLaborService,
  updateLaborService,
} from './labor.service';

import type {
  CreateLaborDto,
  UpdateLaborDto,
} from './labor.types';

export async function createLaborHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LABOR.CREATE
      );

    const body =
      (await req.json()) as CreateLaborDto;

    const result =
      await createLaborService(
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

export async function searchLaborHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LABOR.READ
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

      antenatalId:
        url.searchParams.get(
          'antenatalId'
        ) ?? undefined,

      laborNumber:
        url.searchParams.get(
          'laborNumber'
        ) ?? undefined,

      status:
        url.searchParams.get(
          'status'
        ) ?? undefined,

      admissionSource:
        url.searchParams.get(
          'admissionSource'
        ) ?? undefined,

      onsetType:
        url.searchParams.get(
          'onsetType'
        ) ?? undefined,

      attendingStaffId:
        url.searchParams.get(
          'attendingStaffId'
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
      await searchLaborService(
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

export async function getLaborHandler(
  req: NextRequest,
  laborId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LABOR.READ
      );

    const result =
      await getLaborService(
        auth.organizationId,
        laborId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateLaborHandler(
  req: NextRequest,
  laborId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.LABOR.UPDATE
      );

    const body =
      (await req.json()) as UpdateLaborDto;

    const result =
      await updateLaborService(
        auth.organizationId,
        laborId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}