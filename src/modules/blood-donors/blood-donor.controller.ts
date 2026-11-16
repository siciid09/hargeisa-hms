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
  createBloodDonorService,
  getBloodDonorService,
  searchBloodDonorsService,
  updateBloodDonorService,
} from './blood-donor.service';

import type {
  CreateBloodDonorDto,
  UpdateBloodDonorDto,
} from './blood-donor.types';

export async function createBloodDonorHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_DONORS.CREATE
      );

    const body =
      (await req.json()) as CreateBloodDonorDto;

    const result =
      await createBloodDonorService(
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

export async function searchBloodDonorsHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_DONORS.READ
      );

    const url =
      new URL(req.url);

    const input = {
      donorNumber:
        url.searchParams.get(
          'donorNumber'
        ) ?? undefined,

      fullName:
        url.searchParams.get(
          'fullName'
        ) ?? undefined,

      bloodGroup:
        url.searchParams.get(
          'bloodGroup'
        ) ?? undefined,

      rhesusFactor:
        url.searchParams.get(
          'rhesusFactor'
        ) ?? undefined,

      eligibilityStatus:
        url.searchParams.get(
          'eligibilityStatus'
        ) ?? undefined,

      phone:
        url.searchParams.get(
          'phone'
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
      await searchBloodDonorsService(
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

export async function getBloodDonorHandler(
  req: NextRequest,
  bloodDonorId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_DONORS.READ
      );

    const result =
      await getBloodDonorService(
        auth.organizationId,
        bloodDonorId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateBloodDonorHandler(
  req: NextRequest,
  bloodDonorId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_DONORS.UPDATE
      );

    const body =
      (await req.json()) as UpdateBloodDonorDto;

    const result =
      await updateBloodDonorService(
        auth.organizationId,
        bloodDonorId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}