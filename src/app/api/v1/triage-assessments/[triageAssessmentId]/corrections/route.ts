import { NextRequest } from 'next/server';
import { createTriageCorrectionHandler } from '@/modules/triage-assessments/triage-assessment.controller';

export async function POST(req: NextRequest, { params }: { params: Promise<{ triageAssessmentId: string }> }) {
  return createTriageCorrectionHandler(req, (await params).triageAssessmentId);
}
