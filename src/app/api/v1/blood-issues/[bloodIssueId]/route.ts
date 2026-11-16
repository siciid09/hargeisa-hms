import { NextRequest } from 'next/server';
import { legacyBloodWorkflowHandler } from '@/modules/blood-workflow/blood-workflow.controller';

type RouteContext = { params: Promise<{ bloodIssueId: string }> };

export async function GET(req: NextRequest, context: RouteContext) {
  const { bloodIssueId } = await context.params;
  return legacyBloodWorkflowHandler(req, 'issues', bloodIssueId);
}