import { NextRequest } from 'next/server';
import { acknowledgeCriticalFindingHandler } from '@/modules/imaging-workflow/imaging-workflow.controller';

type Context = { params: Promise<{ imagingReportId: string }> };
export async function POST(req: NextRequest, context: Context) {
  return acknowledgeCriticalFindingHandler(req, (await context.params).imagingReportId);
}
