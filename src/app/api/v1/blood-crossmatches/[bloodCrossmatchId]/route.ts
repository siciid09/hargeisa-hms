import { NextRequest } from 'next/server';
import { legacyBloodWorkflowHandler } from '@/modules/blood-workflow/blood-workflow.controller';

type RouteContext = { params: Promise<{ bloodCrossmatchId: string }> };

export async function GET(req: NextRequest, context: RouteContext) {
  const { bloodCrossmatchId } = await context.params;
  return legacyBloodWorkflowHandler(req, 'crossmatches', bloodCrossmatchId);
}