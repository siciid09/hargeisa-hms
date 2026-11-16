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
  createBloodDonationService,
  deleteBloodDonationService,
  getBloodDonationService,
  searchBloodDonationsService,
  updateBloodDonationService,
} from './blood-donation.service';

import type {
  CreateBloodDonationDto,
  UpdateBloodDonationDto,
} from './blood-donation.types';

export async function createBloodDonationHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_DONATIONS.CREATE
      );

    const body =
      (await req.json()) as CreateBloodDonationDto;

    const result =
      await createBloodDonationService(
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

export async function searchBloodDonationsHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_DONATIONS.READ
      );

    const url =
      new URL(req.url);

    const input = {
      donorId:
        url.searchParams.get(
          'donorId'
        ) ?? undefined,

      facilityId:
        url.searchParams.get(
          'facilityId'
        ) ?? undefined,

      donationNumber:
        url.searchParams.get(
          'donationNumber'
        ) ?? undefined,

      donationType:
        url.searchParams.get(
          'donationType'
        ) ?? undefined,

      collectedByStaffId:
        url.searchParams.get(
          'collectedByStaffId'
        ) ?? undefined,

      screeningStatus:
        url.searchParams.get(
          'screeningStatus'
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
      await searchBloodDonationsService(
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

export async function getBloodDonationHandler(
  req: NextRequest,
  bloodDonationId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_DONATIONS.READ
      );

    const result =
      await getBloodDonationService(
        auth.organizationId,
        bloodDonationId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateBloodDonationHandler(
  req: NextRequest,
  bloodDonationId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_DONATIONS.UPDATE
      );

    const body =
      (await req.json()) as UpdateBloodDonationDto;

    const result =
      await updateBloodDonationService(
        auth.organizationId,
        bloodDonationId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function deleteBloodDonationHandler(
  req: NextRequest,
  bloodDonationId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_DONATIONS.DELETE
      );

    const result =
      await deleteBloodDonationService(
        auth.organizationId,
        bloodDonationId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}