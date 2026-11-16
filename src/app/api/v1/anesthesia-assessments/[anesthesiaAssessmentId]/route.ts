import { NextRequest } from 'next/server';

import {
  getAnesthesiaAssessmentHandler,
  updateAnesthesiaAssessmentHandler,
} from '@/modules/anesthesia-assessments/anesthesia-assessment.controller';

interface RouteContext {
  params: Promise<{
    anesthesiaAssessmentId: string;
  }>;
}

export async function GET(
  req: NextRequest,
  context: RouteContext
) {
  const {
    anesthesiaAssessmentId,
  } = await context.params;

  return getAnesthesiaAssessmentHandler(
    req,
    anesthesiaAssessmentId
  );
}

export async function PATCH(
  req: NextRequest,
  context: RouteContext
) {
  const {
    anesthesiaAssessmentId,
  } = await context.params;

  return updateAnesthesiaAssessmentHandler(
    req,
    anesthesiaAssessmentId
  );
}