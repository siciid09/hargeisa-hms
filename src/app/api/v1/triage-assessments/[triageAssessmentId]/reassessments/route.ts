import { NextRequest } from 'next/server';
import { createTriageReassessmentHandler } from '@/modules/triage-assessments/triage-assessment.controller';

export async function POST(req: NextRequest, { params }: { params: Promise<{ triageAssessmentId: string }> }) {
  return createTriageReassessmentHandler(req, (await params).triageAssessmentId);
}
