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
  createSurgeryProcedureService,
  getSurgeryProcedureService,
  searchSurgeryProceduresService,
  updateSurgeryProcedureService,
} from './surgery-procedure.service';

import type {
  CreateSurgeryProcedureDto,
  UpdateSurgeryProcedureDto,
} from './surgery-procedure.types';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createSurgeryProcedureHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.SURGERY_PROCEDURES.CREATE
      );

    const body =
      (await req.json()) as CreateSurgeryProcedureDto;

    const result =
      await createSurgeryProcedureService(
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
 * ============================================================
 * LIST / SEARCH
 * ============================================================
 */

export async function searchSurgeryProceduresHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.SURGERY_PROCEDURES.READ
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

      serviceRequestId:
        url.searchParams.get(
          'serviceRequestId'
        ) ?? undefined,

      code:
        url.searchParams.get(
          'code'
        ) ?? undefined,

      name:
        url.searchParams.get(
          'name'
        ) ?? undefined,

      status:
        url.searchParams.get(
          'status'
        ) ?? undefined,

      performerStaffId:
        url.searchParams.get(
          'performerStaffId'
        ) ?? undefined,

      locationId:
        url.searchParams.get(
          'locationId'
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
      await searchSurgeryProceduresService(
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
 * ============================================================
 * GET ONE
 * ============================================================
 */

export async function getSurgeryProcedureHandler(
  req: NextRequest,
  surgeryProcedureId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.SURGERY_PROCEDURES.READ
      );

    const result =
      await getSurgeryProcedureService(
        auth.organizationId,
        surgeryProcedureId
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * ============================================================
 * UPDATE
 * ============================================================
 */

export async function updateSurgeryProcedureHandler(
  req: NextRequest,
  surgeryProcedureId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.SURGERY_PROCEDURES.UPDATE
      );

    const body =
      (await req.json()) as UpdateSurgeryProcedureDto;

    const result =
      await updateSurgeryProcedureService(
        auth.organizationId,
        surgeryProcedureId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}