import { NextRequest } from 'next/server';
import { triageHistoryHandler } from '@/modules/triage-assessments/triage-assessment.controller';

export async function GET(req: NextRequest, { params }: { params: Promise<{ triageAssessmentId: string }> }) {
  return triageHistoryHandler(req, (await params).triageAssessmentId);
}
