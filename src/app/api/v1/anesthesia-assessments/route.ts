import { NextRequest } from 'next/server';

import {
  createAnesthesiaAssessmentHandler,
  searchAnesthesiaAssessmentsHandler,
} from '@/modules/anesthesia-assessments/anesthesia-assessment.controller';

export async function POST(
  req: NextRequest
) {
  return createAnesthesiaAssessmentHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchAnesthesiaAssessmentsHandler(
    req
  );
}