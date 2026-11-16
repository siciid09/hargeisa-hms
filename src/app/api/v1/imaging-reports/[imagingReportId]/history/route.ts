import { NextRequest } from 'next/server';
import { imagingReportHistoryHandler } from '@/modules/imaging-workflow/imaging-workflow.controller';

type Context = { params: Promise<{ imagingReportId: string }> };
export async function GET(req: NextRequest, context: Context) {
  return imagingReportHistoryHandler(req, (await context.params).imagingReportId);
}
