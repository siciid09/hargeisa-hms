import { NextRequest } from 'next/server';
import { getIcuUnitHandler, updateIcuUnitHandler } from '@/modules/icu-workflow/icu-workflow.controller';

export async function GET(req: NextRequest, context: RouteContext<'/api/v1/icu-units/[icuUnitId]'>) {
  const { icuUnitId } = await context.params;
  return getIcuUnitHandler(req, icuUnitId);
}

export async function PATCH(req: NextRequest, context: RouteContext<'/api/v1/icu-units/[icuUnitId]'>) {
  const { icuUnitId } = await context.params;
  return updateIcuUnitHandler(req, icuUnitId);
}
