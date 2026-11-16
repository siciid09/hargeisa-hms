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
  createSpecimenService,
  getSpecimenService,
  searchSpecimensService,
  updateSpecimenService,
} from './specimen.service';

import {
  CreateSpecimenDto,
  UpdateSpecimenDto,
} from './specimen.types';

export async function createSpecimenHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.SPECIMENS.CREATE
      );

    const body =
      (await req.json()) as CreateSpecimenDto;

    const result =
      await createSpecimenService(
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

export async function searchSpecimensHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.SPECIMENS.READ
      );

    const url =
      new URL(req.url);

    const limitParam =
      url.searchParams.get('limit');

    const offsetParam =
      url.searchParams.get('offset');

    const input = {
      patientId:
        url.searchParams.get(
          'patientId'
        ) ?? undefined,

      encounterId:
        url.searchParams.get(
          'encounterId'
        ) ?? undefined,

      labOrderId:
        url.searchParams.get(
          'labOrderId'
        ) ?? undefined,

      accessionNumber:
        url.searchParams.get(
          'accessionNumber'
        ) ?? undefined,

      specimenType:
        url.searchParams.get(
          'specimenType'
        ) ?? undefined,

      status:
        url.searchParams.get(
          'status'
        ) ?? undefined,

      collectedByStaffId:
        url.searchParams.get(
          'collectedByStaffId'
        ) ?? undefined,

      receivedByStaffId:
        url.searchParams.get(
          'receivedByStaffId'
        ) ?? undefined,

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
      await searchSpecimensService(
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

export async function getSpecimenHandler(
  req: NextRequest,
  specimenId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.SPECIMENS.READ
      );

    const result =
      await getSpecimenService(
        auth.organizationId,
        specimenId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateSpecimenHandler(
  req: NextRequest,
  specimenId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.SPECIMENS.UPDATE
      );

    const body =
      (await req.json()) as UpdateSpecimenDto;

    const result =
      await updateSpecimenService(
        auth.organizationId,
        specimenId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}