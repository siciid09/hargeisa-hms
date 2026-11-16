import { NextRequest } from 'next/server';
import { actOnIcuStayHandler, getIcuStayHandler } from '@/modules/icu-workflow/icu-workflow.controller';

export async function GET(req: NextRequest, context: RouteContext<'/api/v1/icu-stays/[icuStayId]'>) {
  const { icuStayId } = await context.params;
  return getIcuStayHandler(req, icuStayId);
}

export async function PATCH(req: NextRequest, context: RouteContext<'/api/v1/icu-stays/[icuStayId]'>) {
  const { icuStayId } = await context.params;
  return actOnIcuStayHandler(req, icuStayId);
}
