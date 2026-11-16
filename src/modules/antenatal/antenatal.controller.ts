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
  createAntenatalService,
  getAntenatalService,
  searchAntenatalService,
  updateAntenatalService,
} from './antenatal.service';

import type {
  CreateAntenatalDto,
  UpdateAntenatalDto,
} from './antenatal.types';

export async function createAntenatalHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ANTENATAL.CREATE
      );

    const body =
      (await req.json()) as CreateAntenatalDto;

    const result =
      await createAntenatalService(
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

export async function searchAntenatalHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ANTENATAL.READ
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

      antenatalNumber:
        url.searchParams.get(
          'antenatalNumber'
        ) ?? undefined,

      status:
        url.searchParams.get(
          'status'
        ) ?? undefined,

      highRisk:
        url.searchParams.get(
          'highRisk'
        ) ?? undefined,

      pregnancyType:
        url.searchParams.get(
          'pregnancyType'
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
      await searchAntenatalService(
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

export async function getAntenatalHandler(
  req: NextRequest,
  antenatalId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ANTENATAL.READ
      );

    const result =
      await getAntenatalService(
        auth.organizationId,
        antenatalId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateAntenatalHandler(
  req: NextRequest,
  antenatalId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ANTENATAL.UPDATE
      );

    const body =
      (await req.json()) as UpdateAntenatalDto;

    const result =
      await updateAntenatalService(
        auth.organizationId,
        antenatalId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}