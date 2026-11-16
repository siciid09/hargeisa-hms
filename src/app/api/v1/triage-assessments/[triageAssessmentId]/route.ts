import { NextRequest } from 'next/server';

import {
  getTriageAssessmentHandler,
  updateTriageAssessmentHandler,
} from '@/modules/triage-assessments/triage-assessment.controller';

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      triageAssessmentId: string;
    }>;
  }
) {
  const {
    triageAssessmentId,
  } = await params;

  return getTriageAssessmentHandler(
    req,
    {
      triageAssessmentId,
    }
  );
}

export async function PATCH(
  req: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      triageAssessmentId: string;
    }>;
  }
) {
  const {
    triageAssessmentId,
  } = await params;

  return updateTriageAssessmentHandler(
    req,
    {
      triageAssessmentId,
    }
  );
}

