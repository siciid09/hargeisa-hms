import type { NextRequest } from 'next/server';
import { postNursingAssessmentCorrection } from '@/modules/nursing/nursing.controller';

export async function POST(request: NextRequest, context: { params: Promise<{ assessmentId: string }> }) {
  const { assessmentId } = await context.params;
  return postNursingAssessmentCorrection(request, assessmentId);
}
