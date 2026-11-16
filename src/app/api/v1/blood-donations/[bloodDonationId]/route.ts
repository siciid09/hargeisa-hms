import { NextRequest } from 'next/server';
import { legacyBloodWorkflowHandler } from '@/modules/blood-workflow/blood-workflow.controller';

type RouteContext = { params: Promise<{ bloodDonationId: string }> };

export async function GET(req: NextRequest, context: RouteContext) {
  const { bloodDonationId } = await context.params;
  return legacyBloodWorkflowHandler(req, 'donations', bloodDonationId);
}