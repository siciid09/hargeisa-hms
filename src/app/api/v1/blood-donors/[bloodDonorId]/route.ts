import { NextRequest } from 'next/server';
import { legacyBloodWorkflowHandler } from '@/modules/blood-workflow/blood-workflow.controller';

type RouteContext = { params: Promise<{ bloodDonorId: string }> };

export async function GET(req: NextRequest, context: RouteContext) {
  const { bloodDonorId } = await context.params;
  return legacyBloodWorkflowHandler(req, 'donors', bloodDonorId);
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  const { bloodDonorId } = await context.params;
  return legacyBloodWorkflowHandler(req, 'donors', bloodDonorId);
}
