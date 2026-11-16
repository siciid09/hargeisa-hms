import {
  NextRequest,
  NextResponse,
} from "next/server";

import {
  getAuthContext,
} from "@/lib/auth";
import { ConflictError } from "@/lib/errors";
import { createNursingAssessment as createNursingAssessmentAtomic } from '@/modules/nursing/nursing-workflow.service';

import {
  requirePermission,
} from "@/lib/authorization";

import {
  PERMISSIONS,
} from "@/lib/permission-codes";

import {
  getNursingAssessment,
  listNursingAssessments,
} from "./nursing-assessment.service";

function successResponse(
  data: unknown,
  status = 200
) {
  return NextResponse.json(
    {
      success: true,
      data,
    },
    { status }
  );
}

function errorResponse(error: unknown) {
  const typedError =
    error as {
      statusCode?: number;
      status?: number;
      code?: string;
      message?: string;
      details?: unknown;
    };

  const status =
    typedError.statusCode ??
    typedError.status ??
    500;

  return NextResponse.json(
    {
      success: false,
      error: {
        message:
          typedError.message ??
          "Internal server error.",
        code:
          typedError.code ??
          "InternalServerError",
        ...(typedError.details !== undefined
          ? {
              details:
                typedError.details,
            }
          : {}),
      },
    },
    {
      status,
    }
  );
}

export async function listNursingAssessmentsController(
  req: NextRequest
) {
  try {
    const auth =
      await getAuthContext(req);

    await requirePermission(
      req,
      PERMISSIONS.NURSING_ASSESSMENTS.READ
    );

    const url =
      new URL(req.url);

    const filters = {
      patientId:
        url.searchParams.get(
          "patientId"
        ) ?? undefined,

      encounterId:
        url.searchParams.get(
          "encounterId"
        ) ?? undefined,

      admissionId:
        url.searchParams.get(
          "admissionId"
        ) ?? undefined,

      assessedByStaffId:
        url.searchParams.get(
          "assessedByStaffId"
        ) ?? undefined,

      assessmentType:
        url.searchParams.get(
          "assessmentType"
        ) ?? undefined,

      limit:
        url.searchParams.get(
          "limit"
        ) ?? undefined,

      offset:
        url.searchParams.get(
          "offset"
        ) ?? undefined,
    };

    const data =
      await listNursingAssessments(
        auth.organizationId,
        filters
      );

    return successResponse(data);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function createNursingAssessmentController(
  req: NextRequest
) {
  try {
    const auth =
      await getAuthContext(req);

    await requirePermission(
      req,
      PERMISSIONS.NURSING_ASSESSMENTS.CREATE
    );

    const body =
      await req.json();

    const data =
      await createNursingAssessmentAtomic(
        auth.organizationId,
        auth.userId,
        body,
        { requestId: req.headers.get('x-request-id') ?? undefined }
      );

    return successResponse(
      data,
      201
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function getNursingAssessmentController(
  req: NextRequest,
  nursingAssessmentId: string
) {
  try {
    const auth =
      await getAuthContext(req);

    await requirePermission(
      req,
      PERMISSIONS.NURSING_ASSESSMENTS.READ
    );

    const data =
      await getNursingAssessment(
        auth.organizationId,
        nursingAssessmentId
      );

    return successResponse(data);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function updateNursingAssessmentController(
  req: NextRequest,
  nursingAssessmentId: string
) {
  try {
    const auth =
      await getAuthContext(req);

    await requirePermission(
      req,
      PERMISSIONS.NURSING_ASSESSMENTS.UPDATE
    );

    throw new ConflictError('Nursing assessments are finalized through the dedicated correction workflow; silent replacement is disabled.');
  } catch (error) {
    return errorResponse(error);
  }
}

export async function deleteNursingAssessmentController(
  req: NextRequest,
  nursingAssessmentId: string
) {
  try {
    const auth =
      await getAuthContext(req);

    await requirePermission(
      req,
      PERMISSIONS.NURSING_ASSESSMENTS.DELETE
    );

    throw new ConflictError('Clinical assessment history cannot be deleted. Use the reasoned correction workflow.');
  } catch (error) {
    return errorResponse(error);
  }
}
