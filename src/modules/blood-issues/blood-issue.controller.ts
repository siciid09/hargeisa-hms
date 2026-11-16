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
  createBloodIssueService,
  getBloodIssueService,
  searchBloodIssuesService,
  updateBloodIssueService,
} from './blood-issue.service';

import type {
  CreateBloodIssueDto,
  UpdateBloodIssueDto,
} from './blood-issue.types';

/**
 * CREATE
 */

export async function createBloodIssueHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_ISSUES.CREATE
      );

    const body =
      (await req.json()) as CreateBloodIssueDto;

    const result =
      await createBloodIssueService(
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
 * LIST / SEARCH
 */

export async function searchBloodIssuesHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_ISSUES.READ
      );

    const url =
      new URL(req.url);

    const input = {
      bloodRequestId:
        url.searchParams.get(
          'bloodRequestId'
        ) ?? undefined,

      bloodUnitId:
        url.searchParams.get(
          'bloodUnitId'
        ) ?? undefined,

      patientId:
        url.searchParams.get(
          'patientId'
        ) ?? undefined,

      encounterId:
        url.searchParams.get(
          'encounterId'
        ) ?? undefined,

      issuedByStaffId:
        url.searchParams.get(
          'issuedByStaffId'
        ) ?? undefined,

      receivedByStaffId:
        url.searchParams.get(
          'receivedByStaffId'
        ) ?? undefined,

      status:
        url.searchParams.get(
          'status'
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
      await searchBloodIssuesService(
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
 * GET ONE
 */

export async function getBloodIssueHandler(
  req: NextRequest,
  bloodIssueId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_ISSUES.READ
      );

    const result =
      await getBloodIssueService(
        auth.organizationId,
        bloodIssueId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * UPDATE
 */

export async function updateBloodIssueHandler(
  req: NextRequest,
  bloodIssueId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.BLOOD_ISSUES.UPDATE
      );

    const body =
      (await req.json()) as UpdateBloodIssueDto;

    const result =
      await updateBloodIssueService(
        auth.organizationId,
        bloodIssueId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}