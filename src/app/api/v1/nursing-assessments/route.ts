import { NextRequest } from "next/server";

import {
  createNursingAssessmentController,
  listNursingAssessmentsController,
} from "@/modules/nursing-assessments/nursing-assessment.controller";

export async function GET(
  req: NextRequest
) {
  return listNursingAssessmentsController(
    req
  );
}

export async function POST(
  req: NextRequest
) {
  return createNursingAssessmentController(
    req
  );
}