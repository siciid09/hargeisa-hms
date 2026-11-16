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
  createAnesthesiaAssessmentService,
  getAnesthesiaAssessmentService,
  searchAnesthesiaAssessmentsService,
  updateAnesthesiaAssessmentService,
} from './anesthesia-assessment.service';

import type {
  CreateAnesthesiaAssessmentDto,
  UpdateAnesthesiaAssessmentDto,
} from './anesthesia-assessment.types';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createAnesthesiaAssessmentHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ANESTHESIA_ASSESSMENTS.CREATE
      );

    const body =
      (await req.json()) as CreateAnesthesiaAssessmentDto;

    const result =
      await createAnesthesiaAssessmentService(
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

export async function searchAnesthesiaAssessmentsHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ANESTHESIA_ASSESSMENTS.READ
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

      status:
        url.searchParams.get(
          'status'
        ) ?? undefined,

      authorStaffId:
        url.searchParams.get(
          'authorStaffId'
        ) ?? undefined,

      assessmentStatus:
        url.searchParams.get(
          'assessmentStatus'
        ) ?? undefined,

      anesthesiaType:
        url.searchParams.get(
          'anesthesiaType'
        ) ?? undefined,

      asaClass:
        url.searchParams.get(
          'asaClass'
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
      await searchAnesthesiaAssessmentsService(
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

export async function getAnesthesiaAssessmentHandler(
  req: NextRequest,
  assessmentId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ANESTHESIA_ASSESSMENTS.READ
      );

    const result =
      await getAnesthesiaAssessmentService(
        auth.organizationId,
        assessmentId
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

export async function updateAnesthesiaAssessmentHandler(
  req: NextRequest,
  assessmentId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.ANESTHESIA_ASSESSMENTS.UPDATE
      );

    const body =
      (await req.json()) as UpdateAnesthesiaAssessmentDto;

    const result =
      await updateAnesthesiaAssessmentService(
        auth.organizationId,
        assessmentId,
        body
      );

    return successResponse(
      result
    );
  } catch (error) {
    return errorResponse(error);
  }
}