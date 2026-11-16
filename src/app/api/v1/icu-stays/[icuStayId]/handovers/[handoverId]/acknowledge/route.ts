import { NextRequest } from 'next/server';
import { acknowledgeHandoverHandler } from '@/modules/icu-workflow/icu-workflow.controller';

export async function POST(req: NextRequest, context: RouteContext<'/api/v1/icu-stays/[icuStayId]/handovers/[handoverId]/acknowledge'>) {
  const { icuStayId, handoverId } = await context.params;
  return acknowledgeHandoverHandler(req, icuStayId, handoverId);
}
