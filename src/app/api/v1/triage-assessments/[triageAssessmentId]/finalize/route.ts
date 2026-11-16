import { NextRequest } from 'next/server';
import { finalizeTriageAssessmentHandler } from '@/modules/triage-assessments/triage-assessment.controller';

export async function POST(req: NextRequest, { params }: { params: Promise<{ triageAssessmentId: string }> }) {
  return finalizeTriageAssessmentHandler(req, (await params).triageAssessmentId);
}
