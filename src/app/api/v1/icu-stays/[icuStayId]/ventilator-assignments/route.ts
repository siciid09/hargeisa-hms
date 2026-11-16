import { NextRequest } from 'next/server';
import { icuStayVentilatorAssignmentsHandler } from '@/modules/icu-workflow/icu-workflow.controller';

export async function GET(req: NextRequest, context: RouteContext<'/api/v1/icu-stays/[icuStayId]/ventilator-assignments'>) {
  const { icuStayId } = await context.params;
  return icuStayVentilatorAssignmentsHandler(req, icuStayId);
}
