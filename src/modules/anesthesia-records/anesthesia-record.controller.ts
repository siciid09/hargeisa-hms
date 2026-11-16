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
  createAnesthesiaRecordService,
  getAnesthesiaRecordService,
  searchAnesthesiaRecordsService,
  updateAnesthesiaRecordService,
} from './anesthesia-record.service';

import type {
  CreateAnesthesiaRecordDto,
  UpdateAnesthesiaRecordDto,
} from './anesthesia-record.types';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createAnesthesiaRecordHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ANESTHESIA_RECORDS.CREATE
      );

    const body =
      (await req.json()) as CreateAnesthesiaRecordDto;

    const result =
      await createAnesthesiaRecordService(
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

export async function searchAnesthesiaRecordsHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ANESTHESIA_RECORDS.READ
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

      procedureId:
        url.searchParams.get(
          'procedureId'
        ) ?? undefined,

      assessmentId:
        url.searchParams.get(
          'assessmentId'
        ) ?? undefined,

      status:
        url.searchParams.get(
          'status'
        ) ?? undefined,

      authorStaffId:
        url.searchParams.get(
          'authorStaffId'
        ) ?? undefined,

      recordStatus:
        url.searchParams.get(
          'recordStatus'
        ) ?? undefined,

      anesthesiaType:
        url.searchParams.get(
          'anesthesiaType'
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
      await searchAnesthesiaRecordsService(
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
 * GET
 * ============================================================
 */

export async function getAnesthesiaRecordHandler(
  req: NextRequest,
  anesthesiaRecordId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ANESTHESIA_RECORDS.READ
      );

    const result =
      await getAnesthesiaRecordService(
        auth.organizationId,
        anesthesiaRecordId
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

export async function updateAnesthesiaRecordHandler(
  req: NextRequest,
  anesthesiaRecordId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ANESTHESIA_RECORDS.UPDATE
      );

    const body =
      (await req.json()) as UpdateAnesthesiaRecordDto;

    const result =
      await updateAnesthesiaRecordService(
        auth.organizationId,
        anesthesiaRecordId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}