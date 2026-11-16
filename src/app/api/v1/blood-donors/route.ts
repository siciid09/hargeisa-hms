import { NextRequest } from 'next/server';
import { legacyBloodWorkflowHandler } from '@/modules/blood-workflow/blood-workflow.controller';

export function GET(req: NextRequest) {
  return legacyBloodWorkflowHandler(req, 'donors');
}

export function POST(req: NextRequest) {
  return legacyBloodWorkflowHandler(req, 'donors');
}