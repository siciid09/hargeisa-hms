import type { NextRequest } from 'next/server';
import { postNursingAssessmentFinalize } from '@/modules/nursing/nursing.controller';

export async function POST(request: NextRequest, context: { params: Promise<{ assessmentId: string }> }) {
  const { assessmentId } = await context.params;
  return postNursingAssessmentFinalize(request, assessmentId);
}
