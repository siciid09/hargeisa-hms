import { NextRequest } from 'next/server';
import { ventilatorRecordsHandler } from '@/modules/icu-workflow/icu-workflow.controller';

export async function GET(req: NextRequest, context: RouteContext<'/api/v1/ventilator-assignments/[assignmentId]/records/[recordType]'>) {
  const { assignmentId, recordType } = await context.params;
  return ventilatorRecordsHandler(req, assignmentId, recordType);
}

export async function POST(req: NextRequest, context: RouteContext<'/api/v1/ventilator-assignments/[assignmentId]/records/[recordType]'>) {
  const { assignmentId, recordType } = await context.params;
  return ventilatorRecordsHandler(req, assignmentId, recordType);
}
