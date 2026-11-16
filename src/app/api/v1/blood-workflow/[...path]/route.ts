import { NextRequest } from 'next/server';
import { bloodWorkflowHandler } from '@/modules/blood-workflow/blood-workflow.controller';

type RouteContext = { params: Promise<{ path: string[] }> };

export async function GET(req: NextRequest, context: RouteContext) {
  return bloodWorkflowHandler(req, context);
}

export async function POST(req: NextRequest, context: RouteContext) {
  return bloodWorkflowHandler(req, context);
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  return bloodWorkflowHandler(req, context);
}
