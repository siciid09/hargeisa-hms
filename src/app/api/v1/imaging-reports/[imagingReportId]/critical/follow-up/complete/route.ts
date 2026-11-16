import { NextRequest } from 'next/server';
import { completeCriticalFollowUpHandler } from '@/modules/imaging-workflow/imaging-workflow.controller';

export async function POST(req: NextRequest, context: { params: Promise<{ imagingReportId: string }> }) {
  return completeCriticalFollowUpHandler(req, (await context.params).imagingReportId);
}
