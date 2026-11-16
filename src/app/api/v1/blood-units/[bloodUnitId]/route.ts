import { NextRequest } from 'next/server';
import { legacyBloodWorkflowHandler } from '@/modules/blood-workflow/blood-workflow.controller';

type RouteContext = { params: Promise<{ bloodUnitId: string }> };

export async function GET(req: NextRequest, context: RouteContext) {
  const { bloodUnitId } = await context.params;
  return legacyBloodWorkflowHandler(req, 'units', bloodUnitId);
}