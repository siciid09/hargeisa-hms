import { NextRequest } from 'next/server';
import { resolveCriticalFindingHandler } from '@/modules/imaging-workflow/imaging-workflow.controller';

export async function POST(req: NextRequest, context: { params: Promise<{ imagingReportId: string }> }) {
  return resolveCriticalFindingHandler(req, (await context.params).imagingReportId);
}
