import { NextRequest } from 'next/server';
import { voidTriageAssessmentHandler } from '@/modules/triage-assessments/triage-assessment.controller';

export async function POST(req: NextRequest, { params }: { params: Promise<{ triageAssessmentId: string }> }) {
  return voidTriageAssessmentHandler(req, (await params).triageAssessmentId);
}
