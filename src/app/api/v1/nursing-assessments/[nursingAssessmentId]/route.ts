import {
  NextRequest,
} from "next/server";

import {
  deleteNursingAssessmentController,
  getNursingAssessmentController,
  updateNursingAssessmentController,
} from "@/modules/nursing-assessments/nursing-assessment.controller";

interface RouteContext {
  params: Promise<{
    nursingAssessmentId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    nursingAssessmentId,
  } = await context.params;

  return getNursingAssessmentController(
    req,
    nursingAssessmentId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    nursingAssessmentId,
  } = await context.params;

  return updateNursingAssessmentController(
    req,
    nursingAssessmentId
  );
}

export async function DELETE(
  req: NextRequest,
  context: RouteContext
) {
  const {
    nursingAssessmentId,
  } = await context.params;

  return deleteNursingAssessmentController(
    req,
    nursingAssessmentId
  );
}