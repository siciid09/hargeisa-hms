import { NextRequest } from 'next/server';

import {
  requirePermission,
} from '@/lib/authorization';

import {
  successResponse,
  errorResponse,
} from '@/lib/response';

import {
  NotFoundError,
  ValidationError,
} from '@/lib/errors';
import * as service
  from './referral.service';
import {
  isReferralAction,
  REFERRAL_ACTION_RULES,
} from './referral.workflow';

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

const LIFECYCLE_FIELDS =
  ['status', 'acceptedAt', 'completedAt'] as const;

/**
 * Status and its timestamps change only through the lifecycle actions, so that
 * accept/complete permissions and the audit trail cannot be bypassed.
 */
function rejectLifecycleFields(
  body: unknown,
  message: string,
  fields: readonly string[] = LIFECYCLE_FIELDS
) {
  if (
    body &&
    typeof body === 'object' &&
    fields.some((field) => field in body)
  ) {
    throw new ValidationError(message);
  }
}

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

    if (
      body &&
      typeof body === 'object' &&
      'status' in body &&
      (body as { status?: unknown }).status !== 'requested'
    ) {
      throw new ValidationError(
        "New referrals start as 'requested'; accept or complete them through the referral actions."
      );
    }

    rejectLifecycleFields(
      body,
      "New referrals start as 'requested'; accept or complete them through the referral actions.",
      ['acceptedAt', 'completedAt']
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

    rejectLifecycleFields(
      body,
      'Use POST /api/v1/referrals/{id}/actions/{accept|decline|complete|cancel} to change a referral status.'
    );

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
export async function referralActionHandler(
  req: NextRequest,
  {
    referralId,
    action,
  }: {
    referralId: string;
    action: string;
  }
) {
  try {
    if (!isReferralAction(action)) {
      throw new NotFoundError(
        `Unknown referral action '${action}'.`
      );
    }

    const auth =
      await requirePermission(
        req,
        permission(
          REFERRAL_ACTION_RULES[action].permission
        )
      );

    const text =
      await req.text();

    let body: unknown = {};
    if (text.trim()) {
      try {
        body = JSON.parse(text);
      } catch {
        throw new ValidationError(
          'Invalid JSON request body.'
        );
      }
    }

    const referral =
      await service.transitionReferralService(
        auth.organizationId,
        auth.userId,
        referralId,
        action,
        body
      );

    return successResponse(
      referral
    );
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
