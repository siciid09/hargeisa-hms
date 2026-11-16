import { NextRequest } from 'next/server';

import {
  createTriageAssessmentHandler,
  searchTriageAssessmentsHandler,
} from '@/modules/triage-assessments/triage-assessment.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      patientId: string;
    }>;
  }
) {
  const {
    patientId,
  } = await params;

  return searchTriageAssessmentsHandler(
    req,
    patientId
  );
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ patientId: string }> }
) {
  const { patientId } = await params;
  return createTriageAssessmentHandler(
    req,
    patientId
  );
}
