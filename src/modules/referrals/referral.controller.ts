import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import * as service
  from './referral.service';

const REFERRAL_PERMISSIONS = {
  READ:
    'referrals.read',
  CREATE:
    'referrals.create',
  UPDATE:
    'referrals.update',
  DELETE:
    'referrals.delete',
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

export async function createReferralHandler(
  req: NextRequest
) {
  try {
    const body =
      await req.json();

    const result =
      await requirePermission(
        req,
        permission(
          REFERRAL_PERMISSIONS.CREATE
        )
      );

    const referral =
      await service.createReferralService(
        result.organizationId,
        body
      );

    return successResponse(
      referral,
      201
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function searchReferralsHandler(
  req: NextRequest,
  routePatientId?: string
) {
  try {
    const result =
      await requirePermission(
        req,
        permission(
          REFERRAL_PERMISSIONS.READ
        )
      );

    const searchParams =
      Object.fromEntries(
        req.nextUrl.searchParams.entries()
      );

    const referrals =
      await service.searchReferralsService(
        result.organizationId,
        searchParams,
        routePatientId
      );

    return successResponse(
      referrals.data,
      200,
      referrals.meta
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function getReferralHandler(
  req: NextRequest,
  {
    referralId,
  }: {
    referralId: string;
  }
) {
  try {
    const result =
      await requirePermission(
        req,
        permission(
          REFERRAL_PERMISSIONS.READ
        )
      );

    const referral =
      await service.getReferralService(
        result.organizationId,
        referralId
      );

    return successResponse(
      referral
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function updateReferralHandler(
  req: NextRequest,
  {
    referralId,
  }: {
    referralId: string;
  }
) {
  try {
    const result =
      await requirePermission(
        req,
        permission(
          REFERRAL_PERMISSIONS.UPDATE
        )
      );

    const body =
      await req.json();

    const referral =
      await service.updateReferralService(
        result.organizationId,
        referralId,
        body
      );

    return successResponse(
      referral
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function deleteReferralHandler(
  req: NextRequest,
  {
    referralId,
  }: {
    referralId: string;
  }
) {
  try {
    const result =
      await requirePermission(
        req,
        permission(
          REFERRAL_PERMISSIONS.DELETE
        )
      );

    const referral =
      await service.deleteReferralService(
        result.organizationId,
        referralId
      );

    return successResponse(
      referral
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}