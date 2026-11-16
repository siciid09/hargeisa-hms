import { NextRequest } from 'next/server';
import { finalizeAssessmentHandler } from '@/modules/icu-workflow/icu-workflow.controller';

export async function POST(req: NextRequest, context: RouteContext<'/api/v1/icu-stays/[icuStayId]/assessments/[assessmentId]/finalize'>) {
  const { icuStayId, assessmentId } = await context.params;
  return finalizeAssessmentHandler(req, icuStayId, assessmentId);
}
