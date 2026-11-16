import { NextRequest } from 'next/server';
import { assignCriticalFollowUpHandler } from '@/modules/imaging-workflow/imaging-workflow.controller';

export async function POST(req: NextRequest, context: { params: Promise<{ imagingReportId: string }> }) {
  return assignCriticalFollowUpHandler(req, (await context.params).imagingReportId);
}
