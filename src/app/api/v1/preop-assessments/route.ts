import { NextRequest } from 'next/server';

import {
  createPreopAssessmentHandler,
  searchPreopAssessmentsHandler,
} from '@/modules/preop-assessments/preop-assessment.controller';

export async function POST(
  req: NextRequest
) {
  return createPreopAssessmentHandler(
    req
  );
}

export async function GET(
  req: NextRequest
) {
  return searchPreopAssessmentsHandler(
    req
  );
}