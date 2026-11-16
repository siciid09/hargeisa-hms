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
  createPreopAssessmentService,
  getPreopAssessmentService,
  searchPreopAssessmentsService,
  updatePreopAssessmentService,
} from './preop-assessment.service';

import type {
  CreatePreopAssessmentDto,
  UpdatePreopAssessmentDto,
} from './preop-assessment.types';

/**
 * ============================================================
 * CREATE
 * ============================================================
 */

export async function createPreopAssessmentHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.PREOP_ASSESSMENTS.CREATE
      );

    const body =
      (await req.json()) as CreatePreopAssessmentDto;

    const result =
      await createPreopAssessmentService(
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

export async function searchPreopAssessmentsHandler(
  req: NextRequest
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.PREOP_ASSESSMENTS.READ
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

      surgeryCaseId:
        url.searchParams.get(
          'surgeryCaseId'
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

      clearanceStatus:
        url.searchParams.get(
          'clearanceStatus'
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
      await searchPreopAssessmentsService(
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

export async function getPreopAssessmentHandler(
  req: NextRequest,
  assessmentId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.PREOP_ASSESSMENTS.READ
      );

    const result =
      await getPreopAssessmentService(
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

export async function updatePreopAssessmentHandler(
  req: NextRequest,
  assessmentId: string
) {
  try {
    const auth =
      await requirePermission(
        req,
        PERMISSIONS.PREOP_ASSESSMENTS.UPDATE
      );

    const body =
      (await req.json()) as UpdatePreopAssessmentDto;

    const result =
      await updatePreopAssessmentService(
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