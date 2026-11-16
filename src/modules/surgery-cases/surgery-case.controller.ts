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
  createSurgeryCaseService,
  getSurgeryCaseService,
  searchSurgeryCasesService,
  updateSurgeryCaseService,
} from './surgery-case.service';

import type {
  CreateSurgeryCaseDto,
  UpdateSurgeryCaseDto,
} from './surgery-case.types';

/**
 * CREATE
 */

export async function createSurgeryCaseHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.SURGERY_CASES.CREATE
      );

    const body =
      (await req.json()) as CreateSurgeryCaseDto;

    const result =
      await createSurgeryCaseService(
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

export async function searchSurgeryCasesHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.SURGERY_CASES.READ
      );

    const url =
      new URL(req.url);

    const input = {
      facilityId:
        url.searchParams.get(
          'facilityId'
        ) ?? undefined,

      patientId:
        url.searchParams.get(
          'patientId'
        ) ?? undefined,

      encounterId:
        url.searchParams.get(
          'encounterId'
        ) ?? undefined,

      requestNumber:
        url.searchParams.get(
          'requestNumber'
        ) ?? undefined,

      serviceCode:
        url.searchParams.get(
          'serviceCode'
        ) ?? undefined,

      serviceName:
        url.searchParams.get(
          'serviceName'
        ) ?? undefined,

      status:
        url.searchParams.get(
          'status'
        ) ?? undefined,

      priority:
        url.searchParams.get(
          'priority'
        ) ?? undefined,

      requestedByStaffId:
        url.searchParams.get(
          'requestedByStaffId'
        ) ?? undefined,

      performerStaffId:
        url.searchParams.get(
          'performerStaffId'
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
      await searchSurgeryCasesService(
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

export async function getSurgeryCaseHandler(
  req: NextRequest,
  surgeryCaseId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.SURGERY_CASES.READ
      );

    const result =
      await getSurgeryCaseService(
        auth.organizationId,
        surgeryCaseId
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

export async function updateSurgeryCaseHandler(
  req: NextRequest,
  surgeryCaseId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.SURGERY_CASES.UPDATE
      );

    const body =
      (await req.json()) as UpdateSurgeryCaseDto;

    const result =
      await updateSurgeryCaseService(
        auth.organizationId,
        surgeryCaseId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}