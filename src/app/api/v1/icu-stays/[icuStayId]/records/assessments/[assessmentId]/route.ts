import { NextRequest } from 'next/server';
import { updateIcuAssessmentDraftHandler } from '@/modules/icu-workflow/icu-workflow.controller';

export async function PATCH(req: NextRequest, context: RouteContext<'/api/v1/icu-stays/[icuStayId]/records/assessments/[assessmentId]'>) {
  const { icuStayId, assessmentId } = await context.params;
  return updateIcuAssessmentDraftHandler(req, icuStayId, assessmentId);
}
